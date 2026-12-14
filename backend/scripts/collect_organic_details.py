"""유기농업자재 공시 상세 수집기 — 국립농산물품질관리원 '공시현황 조회' → 스냅샷 `organic-details`.

왜: 공시 카탈로그(`organic-materials`, MAFRA Grid API)는 자재마다 요약 13열(번호·계열·이름·업체·기간·가격)
뿐이다. 농관원 누리집 공시현황 조회에는 같은 공시의 주성분 함량, 작물별 사용 방법 표(시험작물·적용
병해충·사용시기·사용량·처리방법), 효능·효과, 주의사항, 연락처·제조장 주소가 있다(2026-11-09 확인).
농관원 상세의 키(regtId `RGT…`)는 Grid API의 PBLNTF_ID와 같다.

하는 일(하루 1회, 컨테이너 안):
  1. 목록(공시 상태) 한 번 — 공시번호 ↔ regtId (`countRow` 크게 한 쪽)
  2. 엑셀 내보내기 두 번 — 공시 상태 전 항목 18열, '기타'(취소 등) 상태 공시번호 목록
  3. 상세 — 새로 생겼거나 엑셀 내용이 바뀐 공시, 그리고 오래된 것 일부만(첫 실행만 전부 ≈ 2,000건,
     요청 사이 `--delay`초). 나머지는 지난 스냅샷 값을 그대로 쓴다.

개인정보: 사업자등록번호·사업장 주소는 받지 않는다(저장하지 않음). 화면에 쓰는 것은 공시사업자 이름·연락처·
제조장 주소까지(2026-11 결정).

실행(컨테이너 안):
  python backend/scripts/collect_organic_details.py              # $ORFA_SNAPSHOT_DIR/latest/organic-details.json
  python backend/scripts/collect_organic_details.py --dry-run    # 목록·엑셀만, 상세 0건·저장 없음
  python backend/scripts/collect_organic_details.py --max-details 20
종료 코드: 실패 1(기존 스냅샷 유지). 마지막 줄 `SUMMARY ok|fail …`.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

BASE_URL = "https://www.naqs.go.kr"
ENTRY_PATH = "/hp/contents/contentsTab.do?menuId=MN50068"
LIST_PATH = "/hp/contents/orfList.do"
DETAIL_PATH = "/hp/contents/orfListDtl.do"
SNAPSHOT_KIND = "organic-details"
SOURCE_LABEL = "국립농산물품질관리원 유기농업자재 공시현황 조회"
USER_AGENT = "Mozilla/5.0 (compatible; ORFA organic-details collector)"
KST = timezone(timedelta(hours=9))
STATUS_ACTIVE = "1"   # 공시
STATUS_OTHER = "3"    # 기타(취소·반납 등)
MIN_ACTIVE = 1500     # 2026-11-09 실측 2,029 — 이 밑이면 부분 응답으로 보고 기존 스냅샷 유지
REFRESH_DAYS = 30     # 엑셀 내용이 그대로여도 이 날수가 지난 상세는 조금씩 다시 받는다
REFRESH_PER_RUN = 80

DISCLOSURE_KEY_RE = re.compile(r"공시-\d+-\d+-\d+")
AGENCY_BY_DIGIT = {"1": "농업기술실용화재단", "2": "강원대학교 산학협력단", "3": "국립순천대학교 산학협력단"}

# 엑셀 18열 중 저장하는 것 — 사업자번호는 버린다(사업장 주소는 엑셀에 없음).
EXCEL_FIELDS = {
    "공시번호": "disclosure_no",
    "상표명(자재명)": "brand_material",
    "자재구분": "kind_label",
    "사업자": "producer",
    "유효기간": "period",
    "공시기관": "agency",
    "주의사항": "precautions",
    "등재일자": "registered_at",
    "가격": "price",
    "기타사항": "note",
    "농약/비료등록여부": "registration",
    "연락처(사업장)": "contact",
    "효능효과 표시여부": "effect_shown",
    "효능효과 표시구분": "effect_kind",
    "효능효과 세부내용": "effect_detail",
    "제조장주소": "factory_address",
}


class CollectError(RuntimeError):
    pass


# ---------- 파싱(순수 함수 — 테스트 대상) ----------

def _text(fragment: str) -> str:
    """HTML 조각 → 글자. <br>·줄바꿈은 줄로, 나머지 공백은 하나로."""
    s = re.sub(r"<br\s*/?>", "\n", fragment, flags=re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s).replace("\xa0", " ")
    lines = [re.sub(r"[ \t\r\f\v]+", " ", line).strip() for line in s.split("\n")]
    return "\n".join(line for line in lines if line)


def disclosure_key(value: str) -> str:
    """'공시-3-3-466(공시-1-3-260)' → '공시-3-3-466'(괄호 안 옛 번호는 버린다)."""
    m = DISCLOSURE_KEY_RE.search(value or "")
    return m.group(0) if m else (value or "").strip()


def parse_form_fields(page: str, form_id: str = "orfListVO") -> dict[str, str]:
    start = page.find(f'id="{form_id}"')
    if start < 0:
        raise CollectError(f"검색 양식({form_id})을 찾지 못함 — 화면 구조가 바뀌었을 수 있음")
    form = page[start: page.find("</form>", start)]
    fields: dict[str, str] = {}
    for tag in re.findall(r"<input[^>]*>", form):
        name = re.search(r'name="([^"]+)"', tag)
        if not name or name.group(1) in fields:
            continue
        if 'type="radio"' in tag and "checked" not in tag:
            continue
        value = re.search(r'value="([^"]*)"', tag)
        fields[name.group(1)] = value.group(1) if value else ""
    return fields


def parse_list_ids(page: str) -> dict[str, str]:
    """목록 화면 → {공시번호 키: regtId}."""
    out: dict[str, str] = {}
    for regt_id, label in re.findall(r"goView\('(RGT\d+)'\)\"?>\s*<span[^>]*>(.*?)</span>", page, flags=re.S):
        out.setdefault(disclosure_key(_text(label)), regt_id)
    return out


def parse_excel_rows(page: str) -> list[dict[str, str]]:
    """엑셀 내보내기(HTML 표) → 행 목록(헤더 이름 → 값). 머리줄은 '번호'로 시작하는 표."""
    best: list[dict[str, str]] = []
    for table in re.findall(r"<table[^>]*>(.*?)</table>", page, flags=re.S):
        headers = [_text(h) for h in re.findall(r"<th[^>]*>(.*?)</th>", table, flags=re.S)]
        if "공시번호" not in headers or "공시기관" not in headers:
            continue
        rows = []
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", table, flags=re.S):
            cells = [_text(td) for td in re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S)]
            if len(cells) == len(headers) and cells[headers.index("공시번호")].startswith("공시"):
                rows.append(dict(zip(headers, cells)))
        if len(rows) > len(best):
            best = rows
    return best


def _dot_date(value: str) -> str:
    digits = re.sub(r"\D", "", value or "")
    return digits[:8] if len(digits) >= 8 else ""


def parse_period(value: str) -> tuple[str, str]:
    parts = re.findall(r"\d{4}\D?\d{2}\D?\d{2}", value or "")
    return (_dot_date(parts[0]) if parts else "", _dot_date(parts[1]) if len(parts) > 1 else "")


def parse_ingredients(text: str) -> list[dict[str, str]]:
    """'미생물(Bacillus …) 22.86\\n제오라이트 20' → [{name, percent}]. 함량 없는 줄은 이름만."""
    out = []
    for line in (text or "").split("\n"):
        line = line.strip()
        if not line:
            continue
        m = re.match(r"^(.*?)[\s:]+(\d+(?:\.\d+)?)\s*%?$", line)
        if m and m.group(1).strip():
            out.append({"name": m.group(1).strip(), "percent": m.group(2)})
        else:
            out.append({"name": line, "percent": ""})
    return out


def parse_detail(page: str) -> dict[str, Any]:
    """상세 화면 → 정보 표의 칸 몇 개 + 사용방법 표. 사업자등록번호·사업장 주소는 버린다."""
    info: dict[str, str] = {}
    caption = page.find("유기농업자재 공시정보 테이블")
    if caption < 0:
        raise CollectError("상세 정보 표를 찾지 못함")
    table = page[caption: page.find("</table>", caption)]
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", table, flags=re.S):
        cells = re.findall(r"<(th|td)[^>]*>(.*?)</\1>", tr, flags=re.S)
        for i in range(len(cells) - 1):
            if cells[i][0] == "th" and cells[i + 1][0] == "td":
                info[_text(cells[i][1])] = _text(cells[i + 1][1]) if "표시구분" not in cells[i][1] else cells[i + 1][1]
    display = ""
    raw_display = info.get("표시구분", "")
    m = re.search(r'checked[^>]*/>\s*<label[^>]*>(.*?)</label>', raw_display, flags=re.S)
    if m:
        display = _text(m.group(1))
    usage: list[dict[str, str]] = []
    ucap = page.find("사용방법 테이블")
    if ucap >= 0:
        utable = page[ucap: page.find("</table>", ucap)]
        headers = [_text(h) for h in re.findall(r"<th[^>]*>(.*?)</th>", utable, flags=re.S)]
        names = {"시험작물": "crops", "적용병해충": "pests", "사용시기(횟수)": "timing", "사용량": "amount", "처리방법": "method", "비고": "note"}
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", utable.split("</thead>", 1)[-1], flags=re.S):
            cells = [_text(td) for td in re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S)]
            if len(cells) != len(headers) or not any(cells):
                continue
            row = {names.get(h, h): ("" if v == "-" else v) for h, v in zip(headers, cells)}
            usage.append({k: row.get(k, "") for k in ("crops", "pests", "timing", "amount", "method", "note")})
    return {
        "brand_name": info.get("상표명", ""),
        "material_name": info.get("자재명", ""),
        "ingredients_text": info.get("주성분(원료)포함", ""),
        "insurance": info.get("책임보험 가입여부", ""),
        "factory_address": info.get("제조장 주소", ""),
        "contact": info.get("연락처", ""),
        "display": display,
        "usage": usage,
    }


def row_signature(row: dict[str, str]) -> str:
    return hashlib.sha256("\x1f".join(f"{k}={row.get(k, '')}" for k in sorted(row)).encode("utf-8")).hexdigest()[:16]


def build_item(row: dict[str, str], regt_id: str, detail: dict[str, Any] | None, detail_at: str) -> dict[str, Any]:
    base = {EXCEL_FIELDS[k]: v for k, v in row.items() if k in EXCEL_FIELDS}
    key = disclosure_key(base.get("disclosure_no", ""))
    valid_from, valid_to = parse_period(base.pop("period", ""))
    brand_material = base.pop("brand_material", "")
    m = re.match(r"^(.*)\((.*)\)$", brand_material)
    brand, material = (m.group(1).strip(), m.group(2).strip()) if m else (brand_material, "")
    item: dict[str, Any] = {
        "key": key,
        "regt_id": regt_id,
        **base,
        "registered_at": _dot_date(base.get("registered_at", "")),
        "valid_from": valid_from,
        "valid_to": valid_to,
        "brand_name": brand,
        "material_name": material,
        "signature": row_signature(row),
    }
    if not item.get("agency"):
        digit = key.split("-")[1] if key.count("-") >= 3 else ""
        item["agency"] = AGENCY_BY_DIGIT.get(digit, "")
    if detail:
        item.update({
            "brand_name": detail.get("brand_name") or brand,
            "material_name": detail.get("material_name") or material,
            "ingredients": parse_ingredients(detail.get("ingredients_text", "")),
            "insurance": detail.get("insurance", ""),
            "factory_address": detail.get("factory_address") or item.get("factory_address", ""),
            "contact": detail.get("contact") or item.get("contact", ""),
            "display": detail.get("display", ""),
            "usage": detail.get("usage", []),
            "detail_at": detail_at,
        })
    return item


def pick_detail_targets(items: list[dict[str, Any]], previous: dict[str, dict[str, Any]], today: str,
                        max_details: int, refresh_days: int = REFRESH_DAYS, refresh_per_run: int = REFRESH_PER_RUN) -> list[str]:
    """상세를 새로 받을 공시 키. 새것·바뀐 것 먼저(등재일 최신순), 그다음 오래된 것 몇 개."""
    fresh, stale = [], []
    cutoff = (datetime.strptime(today, "%Y%m%d") - timedelta(days=refresh_days)).strftime("%Y%m%d")
    for item in sorted(items, key=lambda x: x.get("registered_at", ""), reverse=True):
        prev = previous.get(item["key"])
        if not prev or "usage" not in prev or prev.get("signature") != item["signature"] or prev.get("regt_id") != item["regt_id"]:
            fresh.append(item["key"])
        elif (prev.get("detail_at") or "") < cutoff:
            stale.append((prev.get("detail_at") or "", item["key"]))
    stale.sort()
    targets = fresh + [key for _at, key in stale[:refresh_per_run]]
    return targets[:max_details]


# ---------- 네트워크 ----------

class NaqsClient:
    def __init__(self, delay: float, timeout: float = 60) -> None:
        import requests

        self.session = requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        self.delay = delay
        self.timeout = timeout
        self.requests = 0
        self.fields: dict[str, str] = {}

    def _pause(self) -> None:
        if self.requests:
            time.sleep(self.delay)
        self.requests += 1

    def _post(self, path: str, extra: dict[str, str], retries: int = 3) -> str:
        data = {**self.fields, **extra}
        last: Exception | None = None
        for attempt in range(retries):
            self._pause()
            try:
                r = self.session.post(BASE_URL + path, data=data, timeout=self.timeout)
                r.raise_for_status()
                r.encoding = "utf-8"
                return r.text
            except Exception as e:  # noqa: BLE001
                last = e
                time.sleep(3 * (attempt + 1))
        raise CollectError(f"요청 실패 {path}: {type(last).__name__}")

    def open(self) -> None:
        self._pause()
        r = self.session.get(BASE_URL + ENTRY_PATH, timeout=self.timeout)
        r.raise_for_status()
        r.encoding = "utf-8"
        self.fields = parse_form_fields(r.text)

    def list_ids(self) -> dict[str, str]:
        return parse_list_ids(self._post(LIST_PATH, {"status": STATUS_ACTIVE, "countRow": "3000", "pageSize": "3000", "curPage": "1", "excelList": "N"}))

    def excel(self, status: str) -> list[dict[str, str]]:
        return parse_excel_rows(self._post(LIST_PATH, {"status": status, "excelList": "Y"}))

    def detail(self, regt_id: str) -> dict[str, Any]:
        return parse_detail(self._post(DETAIL_PATH, {"regtId": regt_id}))


# ---------- 실행 ----------

def load_previous() -> dict[str, dict[str, Any]]:
    from backend.api import price_store

    loaded = price_store.load_snapshot(SNAPSHOT_KIND)
    if not loaded:
        return {}
    return {item["key"]: item for item in loaded[0].get("items", []) if isinstance(item, dict) and item.get("key")}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="목록·엑셀만 받고 저장하지 않음")
    parser.add_argument("--max-details", type=int, default=2500, help="이번에 받을 상세 최대 건수")
    parser.add_argument("--delay", type=float, default=1.0, help="요청 사이 쉬는 초")
    args = parser.parse_args(argv)
    started = time.monotonic()
    now = datetime.now(KST)
    today = now.strftime("%Y%m%d")
    client = NaqsClient(delay=args.delay)
    try:
        client.open()
        ids = client.list_ids()
        rows = client.excel(STATUS_ACTIVE)
        other = client.excel(STATUS_OTHER)
    except Exception as e:  # noqa: BLE001
        print(f"목록 수집 실패: {e}")
        print("SUMMARY fail reason=list")
        return 1
    if len(rows) < MIN_ACTIVE:
        print(f"공시 {len(rows)}건 — 하한 {MIN_ACTIVE} 미만이라 기존 스냅샷을 유지합니다.")
        print("SUMMARY fail reason=too_few")
        return 1

    previous = load_previous()
    items = []
    for row in rows:
        key = disclosure_key(row.get("공시번호", ""))
        prev = previous.get(key)
        regt_id = str(ids.get(key) or (prev or {}).get("regt_id") or "")
        item = build_item(row, regt_id, None, "")
        if prev and prev.get("signature") == item["signature"] and "usage" in prev:
            item = build_item(row, regt_id, {
                "brand_name": prev.get("brand_name"), "material_name": prev.get("material_name"),
                "ingredients_text": "\n".join(f"{x['name']} {x['percent']}".strip() for x in prev.get("ingredients", [])),
                "insurance": prev.get("insurance", ""), "factory_address": prev.get("factory_address", ""),
                "contact": prev.get("contact", ""), "display": prev.get("display", ""), "usage": prev.get("usage", []),
            }, prev.get("detail_at", ""))
        items.append(item)
    by_key = {item["key"]: item for item in items}
    targets = [] if args.dry_run else [k for k in pick_detail_targets(items, previous, today, args.max_details) if by_key[k]["regt_id"]]

    fetched = failed = 0
    for key in targets:
        item = by_key[key]
        row = next(r for r in rows if disclosure_key(r.get("공시번호", "")) == key)
        try:
            detail = client.detail(item["regt_id"])
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"상세 실패 {key}: {e}")
            if failed >= 20 and failed > fetched:
                print("상세 실패가 많아 중단합니다(받은 것까지는 저장).")
                break
            continue
        by_key[key] = build_item(row, item["regt_id"], detail, today)
        fetched += 1
        if fetched % 200 == 0:
            print(f"상세 {fetched}/{len(targets)} …", flush=True)

    items = [by_key[k] for k in (disclosure_key(r.get("공시번호", "")) for r in rows)]
    withdrawn = sorted({disclosure_key(r.get("공시번호", "")) for r in other} - set(by_key))
    with_detail = sum(1 for item in items if "usage" in item)
    payload = {
        "data_date": now.strftime("%Y-%m-%d"),
        "source": SOURCE_LABEL,
        "collected_at": now.isoformat(timespec="seconds"),
        "counts": {"active": len(items), "with_detail": with_detail, "withdrawn": len(withdrawn)},
        "withdrawn": withdrawn,
        "items": items,
    }
    summary = (f"active={len(items)} with_detail={with_detail} fetched={fetched} failed={failed} "
               f"withdrawn={len(withdrawn)} requests={client.requests} ({time.monotonic() - started:.0f}s)")
    if args.dry_run:
        print(f"SUMMARY ok mode=dry-run {summary} would_fetch={len(pick_detail_targets(items, previous, today, args.max_details))}")
        return 0
    try:
        from backend.api import price_store

        price_store.save_snapshot(SNAPSHOT_KIND, payload)
    except Exception as e:  # noqa: BLE001
        print(f"스냅샷 저장 실패: {type(e).__name__}: {e}")
        print("SUMMARY fail reason=save")
        return 1
    print(f"SUMMARY ok data_date={payload['data_date']} {summary}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
