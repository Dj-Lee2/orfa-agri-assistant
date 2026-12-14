"""
기상청 기상특보 조회서비스 (WthrWrnInfoService)
- getPwnStatus : 특보현황조회 — 현재 발효 중인 특보(t6)와 발표시각(tmFc)을 반환
- 전국(stnId=108) 현황 1회 호출을 10분 캐시하고, 지역 필터는 요청마다 파싱 결과에 적용
- 원천 장애·키 미설정 시 5xx 대신 status="unavailable" 안전 응답 (프론트는 배너 숨김)
"""
import os
import re

from backend.api.cache import weather_warning_cache
from backend.api.external_http import get_with_retries

BASE_URL = "https://apis.data.go.kr/1360000/WthrWrnInfoService"
NATIONAL_STN_ID = "108"  # 전국(기상청 본청) 특보 현황
SOURCE_LABEL = "기상청 기상특보 조회서비스(WthrWrnInfoService)"

# 격자표(weather_grid.json) 시도명 → 특보 통보문(t6) 시도 표기.
# 통보문은 광역시를 축약("광주, 대구, 부산(…)")하고 특별자치도를 옛 이름으로 쓴다.
SIDO_TO_WARNING_NAME = {
    "서울특별시": "서울",
    "부산광역시": "부산",
    "대구광역시": "대구",
    "인천광역시": "인천",
    "광주광역시": "광주",
    "대전광역시": "대전",
    "울산광역시": "울산",
    "세종특별자치시": "세종",
    "경기도": "경기도",
    "충청북도": "충청북도",
    "충청남도": "충청남도",
    "전라남도": "전라남도",
    "경상북도": "경상북도",
    "경상남도": "경상남도",
    "제주특별자치도": "제주도",
    "강원특별자치도": "강원도",
    "전북특별자치도": "전북자치도",
}

_LEVELS = ("경보", "주의보")
_BROAD_ZONE_MARKERS = ("북부", "중부", "남부", "동부", "서부", "산지", "내륙", "동해안", "서해안", "남해안")
_WARNING_ZONE_PREFIX = {
    "경기도": "경기", "강원도": "강원", "충청북도": "충북", "충청남도": "충남",
    "전북자치도": "전북", "전라남도": "전남", "경상북도": "경북", "경상남도": "경남",
    "제주도": "제주",
}


def _get_api_key() -> str:
    """settings 우선, 실패 시 환경변수 fallback (weather.py와 동일 규칙)."""
    try:
        from backend.config import settings
        if settings.data_go_kr_api_key:
            return settings.data_go_kr_api_key
    except Exception:
        pass
    return os.getenv("DATA_GO_KR_API_KEY", "")


def _split_top_level(text: str) -> list[str]:
    """괄호 깊이를 존중하며 최상위 쉼표로 분리.

    예: "강원도(동해평지, 삼척평지), 광주" → ["강원도(동해평지, 삼척평지)", "광주"]
    """
    parts: list[str] = []
    depth = 0
    buf: list[str] = []
    for ch in text:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        if ch == "," and depth == 0:
            part = "".join(buf).strip()
            if part:
                parts.append(part)
            buf = []
            continue
        buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def _strip_nested_parens(token: str) -> str:
    """토큰 내 중첩 괄호 제거: "완도(여서도 제외)" → "완도"."""
    return re.sub(r"\([^()]*\)", "", token).strip()


def _parse_region_entry(entry: str) -> dict:
    """"강원도(동해평지, …)" / "광주" → {name, included[], excluded[]}.

    detail이 없으면 시도 전역 발효. detail 토큰 중 "…제외"는 제외구역,
    나머지는 포함구역이다. "완도(여서도 제외)"처럼 토큰 내부 괄호는
    하위 구역 예외이므로 벗겨내고 포함으로 취급한다.
    """
    m = re.match(r"^(.*?)\((.*)\)$", entry.strip())
    if not m:
        return {"name": entry.strip(), "included": [], "excluded": []}

    name = m.group(1).strip()
    included: list[str] = []
    excluded: list[str] = []
    for token in _split_top_level(m.group(2)):
        stripped = _strip_nested_parens(token)
        if not stripped:
            continue
        if stripped.endswith("제외"):
            excluded.append(stripped.removesuffix("제외").strip())
        else:
            included.append(stripped)
    return {"name": name, "included": included, "excluded": excluded}


def _parse_title(title: str) -> tuple[str, str]:
    """"폭염경보" → ("폭염", "경보"). 알 수 없는 표기는 (원문, "")."""
    for level in _LEVELS:
        if title.endswith(level):
            return title.removesuffix(level).strip(), level
    return title.strip(), ""


def parse_warning_status_text(t6: str) -> list[dict]:
    """getPwnStatus t6(특보발효현황) 텍스트 → 구조화된 특보 목록.

    형식: "o 폭염경보 : 강원도(동해평지, …), 광주\r\no 폭염주의보 : …"
    "o 없음"이면 빈 목록.
    """
    warnings: list[dict] = []
    for raw_line in (t6 or "").replace("\r\n", "\n").split("\n"):
        line = raw_line.strip()
        if not line.startswith("o "):
            continue
        body = line[2:].strip()
        # 기상청이 '없음'을 '없 음'으로 보내기도 한다(2026-11 실측) — 빈칸을 빼고 본다.
        if not body or body.replace(" ", "") == "없음":
            continue
        if " : " in body:
            title, regions_text = body.split(" : ", 1)
        elif ":" in body:
            title, regions_text = body.split(":", 1)
        else:
            title, regions_text = body, ""
        title = title.strip()
        regions_text = regions_text.strip()
        kind, level = _parse_title(title)
        warnings.append({
            "title": title,
            "kind": kind,
            "level": level,
            "regions_text": regions_text,
            "regions": [_parse_region_entry(e) for e in _split_top_level(regions_text)],
        })
    return warnings


def _sigungu_stem(sigungu: str) -> str:
    """행정 시군구명 → 특보구역 대조용 어간. "나주시" → "나주", "해운대구" → "해운대"."""
    s = (sigungu or "").strip().replace(" ", "")
    if len(s) > 1 and s.endswith(("시", "군", "구")):
        return s[:-1]
    return s


def _is_broad_warning_zone(token: str, warning_sido: str) -> bool:
    prefix = _WARNING_ZONE_PREFIX.get(warning_sido, warning_sido)
    compact = (token or "").replace(" ", "")
    return bool(prefix and compact.startswith(prefix) and any(marker in compact for marker in _BROAD_ZONE_MARKERS))


def match_warning_region(warning: dict, sido: str, sigungu: str = "") -> dict:
    """특보 1건이 사용자의 시도/시군구에 걸리는지 판정.

    - 시도 전역 발효(detail 없음) → 시도 일치만으로 매칭
    - 제외구역만 나열("부산(부산동부 제외)") → 어간이 제외 목록에 없으면 매칭
    - 포함구역 나열 → 특보구역 토큰("나주동남부")이 시군구 어간("나주")으로
      시작할 때 매칭. 시군구 미지정이면 시도 등장만으로 매칭(범위=sido)
    """
    warning_sido = SIDO_TO_WARNING_NAME.get(sido, sido)
    if not warning_sido:
        return {"matched": False, "scope": "", "matched_regions": []}

    for entry in warning.get("regions", []):
        if entry.get("name") != warning_sido:
            continue
        included = entry.get("included", [])
        excluded = entry.get("excluded", [])
        stem = _sigungu_stem(sigungu)

        if not included and not excluded:
            return {"matched": True, "scope": "sido_all", "matched_regions": []}
        if not stem:
            return {"matched": True, "scope": "sido", "matched_regions": []}
        if not included:
            # 제외구역만 명시된 시도 전역 발효
            if any(exc.startswith(stem) for exc in excluded):
                return {"matched": False, "scope": "excluded", "matched_regions": []}
            return {"matched": True, "scope": "sido_except", "matched_regions": []}
        unresolved = [token for token in included if _is_broad_warning_zone(token, warning_sido)]
        if unresolved:
            return {
                "matched": False,
                "uncertain": True,
                "scope": "subregion_unresolved",
                "matched_regions": unresolved,
            }
        hits = [token for token in included if token.startswith(stem)]
        if hits:
            return {"matched": True, "scope": "sigungu", "matched_regions": hits}
        return {"matched": False, "scope": "", "matched_regions": []}
    return {"matched": False, "scope": "", "matched_regions": []}


def _format_tm(tm: object) -> str:
    """202607231830 → "2026-07-23 18:30"."""
    s = str(tm or "")
    if len(s) != 12 or not s.isdigit():
        return ""
    return f"{s[0:4]}-{s[4:6]}-{s[6:8]} {s[8:10]}:{s[10:12]}"


def _unavailable(message: str = "특보 정보를 확인할 수 없습니다") -> dict:
    return {
        "status": "unavailable",
        "source": SOURCE_LABEL,
        "message": message,
        "announced_at": "",
        "warnings": [],
    }


def fetch_national_warning_status() -> dict:
    """전국 특보현황(getPwnStatus, stnId=108)을 조회해 파싱·캐시(10분).

    반환: {"status": "ok", "announced_at": str, "warnings": [...]} 또는 unavailable.
    실패 시 예외를 밖으로 내지 않는다 — 특보는 부가 정보라 본 화면을 막으면 안 된다.
    """
    cache_key = f"pwn_status:{NATIONAL_STN_ID}"
    cached = weather_warning_cache.get(cache_key)
    if cached:
        return cached

    api_key = _get_api_key()
    if not api_key or "여기에" in api_key:
        return _unavailable("기상특보 API 키가 설정되지 않았습니다")

    try:
        resp = get_with_retries(
            f"{BASE_URL}/getPwnStatus",
            params={
                "serviceKey": api_key,
                "dataType": "JSON",
                "pageNo": "1",
                "numOfRows": "10",
                "stnId": NATIONAL_STN_ID,
            },
            timeout=10,
        )
        resp.raise_for_status()
        payload = resp.json()
        header = payload.get("response", {}).get("header", {})
        if header.get("resultCode") not in ("00", "03"):  # 03 = NO_DATA
            return _unavailable()
        body = payload.get("response", {}).get("body", {})
        items = (body.get("items") or {}).get("item") or []
    except Exception:
        return _unavailable()

    if not items:
        result = {"status": "ok", "announced_at": "", "warnings": []}
        weather_warning_cache.set(cache_key, result)
        return result

    item = items[0]
    result = {
        "status": "ok",
        "announced_at": _format_tm(item.get("tmFc")),
        "warnings": parse_warning_status_text(str(item.get("t6") or "")),
    }
    weather_warning_cache.set(cache_key, result)
    return result


def get_weather_warnings(sido: str = "", sigungu: str = "") -> dict:
    """전국 특보 요약 + 요청 지역 매칭 결과.

    응답의 warnings[*].matched 가 True인 항목이 해당 지역 발효 특보.
    지역 미지정 시 전국 요약만 반환(matched는 모두 False).
    """
    national = fetch_national_warning_status()
    if national.get("status") != "ok":
        return {**_unavailable(str(national.get("message") or "특보 정보를 확인할 수 없습니다")),
                "region": {"sido": sido, "sigungu": sigungu, "has_match": False}}

    warnings = []
    has_match = False
    has_unknown = False
    for warning in national.get("warnings", []):
        match = (
            match_warning_region(warning, sido, sigungu)
            if sido else {"matched": False, "scope": "", "matched_regions": []}
        )
        has_match = has_match or match["matched"]
        has_unknown = has_unknown or bool(match.get("uncertain"))
        warnings.append({
            "title": warning["title"],
            "kind": warning["kind"],
            "level": warning["level"],
            "regions_text": warning["regions_text"],
            "matched": match["matched"],
            "matched_scope": match["scope"],
            "matched_regions": match["matched_regions"],
            "applicability": "matched" if match["matched"] else ("unknown" if match.get("uncertain") else "not_matched"),
        })

    return {
        "status": "ok",
        "source": SOURCE_LABEL,
        "announced_at": national.get("announced_at", ""),
        "warnings": warnings,
        "region": {
            "sido": sido,
            "sigungu": sigungu,
            "has_match": has_match,
            "has_unknown": has_unknown,
        },
    }
