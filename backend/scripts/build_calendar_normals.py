"""작기 캘린더용 전국 대표 평년(1991-2020) 기온 곡선 생성 스크립트.

기본 소스: **기상청 지상관측(ASOS) 일자료** (공공데이터포털 data.go.kr
AsosDalyInfoService, 인증키 필요). 전국 농업 대표 8개 ASOS 관측소의 실측
일 최고·최저기온(maxTa/minTa)을 1991-01-01~2020-12-31 구간으로 수집한 뒤,

  1) 지점별로 달력일(월·일, 윤년 기준 366일 배열) 기준 30년 평균 → 지점 곡선
     - 윤일(doy 60 = 2/29)은 윤년 8개 연도만 평균 ("윤년만 평균" 방식)
     - 결측(빈 문자열)은 해당 지점·달력일 평균에서 제외, 유효 연수 집계
  2) 8개 지점 곡선을 동일 가중 평균 → 전국 단일 366행 곡선

을 만들어 backend/calendar_engine/data/normals_national.csv 와
normals_meta.json 을 쓴다. 출처·산출법 상세는 같은 폴더 PROVENANCE.md 참조.

폴백 소스(재현·대조용): Open-Meteo ERA5 아카이브 API (무인증). 교체 이전
곡선을 재생성하거나 새 곡선과 대조할 때 사용한다. `--source era5` 로 선택.

재실행(기본 = 기상청 ASOS):
    python backend/scripts/build_calendar_normals.py
    python backend/scripts/build_calendar_normals.py --source era5   # 폴백
    python backend/scripts/build_calendar_normals.py --probe         # 단일 지점·연도 검증

보안: 인증키(DATA_GO_KR_API_KEY)는 backend/.env 에서 런타임에만 읽으며
코드·로그·캐시 어디에도 기록하지 않는다(예외 메시지도 마스킹). 프로덕션
런타임은 이 스크립트를 호출하지 않는다 — 곡선은 빌드 타임 산출물이다.
"""

import argparse
import csv
import json
import os
import sys
import time
from datetime import date
from pathlib import Path
from urllib.parse import quote_plus

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.api.external_http import get_with_retries  # noqa: E402

OUT_DIR = Path(__file__).resolve().parent.parent / "calendar_engine" / "data"
CACHE_DIR = Path("/tmp/kma_asos_cache")


class QuotaExceeded(RuntimeError):
    """ASOS 일자료 API 일일 요청 쿼터 초과 — 재시도 금지, 즉시 중단(BRIEF D1)."""

START_YEAR, END_YEAR = 1991, 2020
START_DATE = f"{START_YEAR}-01-01"
END_DATE = f"{END_YEAR}-12-31"

# 윤년 달력(366일) 기준 doy: 1/1=1 … 2/28=59, 2/29=60, 3/1=61 … 12/31=366
_LEAP_ANCHOR = date(2000, 1, 1).toordinal()


def leap_doy(d: date) -> int:
    return date(2000, d.month, d.day).toordinal() - _LEAP_ANCHOR + 1


# ─────────────────────────────────────────────────────────────────────────────
# 기상청 ASOS (기본 소스)
# ─────────────────────────────────────────────────────────────────────────────
KMA_API = "https://apis.data.go.kr/1360000/AsosDalyInfoService/getWthrDataList"

# 인계 지정 9좌표의 최근접 ASOS 관측소(D2). 나주(35.02/126.71)는 자체 ASOS 관측소가
# 없고 최근접이 광주(156)와 중복되므로 **나주→광주 병합, 8개 유일 관측소 동일 가중**
# 방식(D2-a)을 채택했다. 근거·대안은 PROVENANCE.md 참조.
# (name, stnId) — name 은 KMA stnNm 기대값(첫 응답으로 검증해 오매핑 방지)
KMA_STATIONS = [
    ("수원", "119"),
    ("청주", "131"),
    ("대전", "133"),
    ("전주", "146"),
    ("광주", "156"),  # 나주 병합
    ("대구", "143"),
    ("진주", "192"),
    ("춘천", "101"),
]


def _read_api_key() -> str:
    """settings 를 끌어오지 않고 backend/.env 에서 직접 읽는다(빌드 타임 전용).

    반환값(키)은 절대 출력·기록하지 않는다.
    """
    key = os.getenv("DATA_GO_KR_API_KEY", "").strip()
    if not key:
        env_path = Path(__file__).resolve().parent.parent / ".env"
        if env_path.exists():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATA_GO_KR_API_KEY="):
                    key = line.split("=", 1)[1].strip()
                    break
    if not key:
        raise SystemExit("DATA_GO_KR_API_KEY 가 설정되지 않았습니다 (backend/.env).")
    return key


def _redact(text: str, secret: str) -> str:
    """예외·로그 문자열에서 인증키(원문/URL 인코딩)를 마스킹한다."""
    if not text:
        return text
    if secret and secret in text:
        text = text.replace(secret, "***")
    enc = quote_plus(secret) if secret else ""
    if enc and enc in text:
        text = text.replace(enc, "***")
    return text


def _kma_fetch_year(stn_id: str, year: int, api_key: str) -> list[dict]:
    """한 지점·한 연도의 ASOS 일자료 item 리스트. /tmp 캐시 우선(멱등 재실행).

    캐시에는 item 데이터만 저장한다(키·URL 미포함).
    """
    cache_fp = CACHE_DIR / f"asos_{stn_id}_{year}.json"
    if cache_fp.exists():
        try:
            cached = json.loads(cache_fp.read_text(encoding="utf-8"))
            if cached.get("nodata"):
                return []  # 지점·연도 무자료 확정 마커(재요청 금지 — 재실행 멱등·쿼터 절약)
            items = cached.get("items")
            if items:
                return items
        except (json.JSONDecodeError, OSError):
            pass  # 손상 캐시는 무시하고 재수집

    params = {
        "serviceKey": api_key,  # 디코딩된 원문 키 — requests 가 값으로 1회 인코딩
        "dataType": "JSON",
        "dataCd": "ASOS",
        "dateCd": "DAY",
        "startDt": f"{year}0101",
        "endDt": f"{year}1231",
        "stnIds": stn_id,
        "numOfRows": "400",  # 1년 ≤366행 → 1페이지
        "pageNo": "1",
    }

    for attempt in range(3):
        try:
            resp = get_with_retries(
                KMA_API, params=params, timeout=30, attempts=2, backoff_seconds=1.0
            )
            resp.raise_for_status()
            text = getattr(resp, "text", "") or ""
            if text.lstrip().startswith("<"):
                # data.go.kr OpenAPI 오류는 200 + XML(cmmMsgHeader)로 오는 경우가 있다
                raise RuntimeError("XML 오류 응답(인증키·서비스 상태 확인 필요)")
            payload = resp.json()
            header = payload["response"]["header"]
            code = str(header.get("resultCode"))
            msg = str(header.get("resultMsg") or "")
            if code == "22" or "LIMITED_NUMBER_OF_SERVICE_REQUESTS" in msg.upper():
                # 쿼터 초과 — 재시도 금지, 즉시 전파(BRIEF D1: 만나면 즉시 중단·BLOCKED)
                raise QuotaExceeded("ASOS 일자료 API 일일 요청 쿼터 초과")
            if code == "03" or "NODATA" in msg.upper():
                # 해당 지점·연도 자료 없음(미존재 지점·미개소 연도) — 오류가 아니라 빈 결과.
                # 재시도하지 않는다(확정적 응답). 커버리지 필터가 이 결측을 반영한다.
                # 무자료 마커를 캐시해 재실행 시 재요청을 막는다(쿼터 절약).
                CACHE_DIR.mkdir(parents=True, exist_ok=True)
                cache_fp.write_text(
                    json.dumps(
                        {"stnId": stn_id, "year": year, "nodata": True, "items": []},
                        ensure_ascii=False,
                    ),
                    encoding="utf-8",
                )
                return []
            if code not in ("00", "0"):
                raise RuntimeError(
                    f"resultCode={code} {msg}"
                )
            body = payload["response"]["body"]
            node = (body.get("items") or {}).get("item", [])
            if isinstance(node, dict):
                node = [node]
            total = int(body.get("totalCount") or len(node))
            if total > len(node):
                raise RuntimeError(
                    f"페이지 절단: totalCount={total} > 수신 {len(node)}행"
                )
            if node:
                CACHE_DIR.mkdir(parents=True, exist_ok=True)
                cache_fp.write_text(
                    json.dumps(
                        {"stnId": stn_id, "year": year, "items": node},
                        ensure_ascii=False,
                    ),
                    encoding="utf-8",
                )
            return node
        except QuotaExceeded:
            raise  # 쿼터 초과는 재시도·마스킹 없이 즉시 위로 던진다
        except Exception as exc:  # noqa: BLE001 - 마지막 시도 후 재raise
            msg = _redact(str(exc), api_key)
            if attempt == 2:
                raise RuntimeError(f"{stn_id}/{year} 수집 실패: {msg}") from None
            wait = 1.0 * (attempt + 1)
            print(f"  {stn_id}/{year}: 요청 실패({msg}) — {wait:.1f}s 후 재시도")
            time.sleep(wait)
    return []


def _kma_collect(api_key: str) -> dict:
    """8지점 곡선 + 커버리지 + 관측소명 검증. 결과 dict 반환."""
    station_curves: list[dict[int, tuple[float, float]]] = []
    resolved_names: dict[str, str] = {}
    low_coverage: list[tuple] = []  # (name, stn_id, doy, valid_years) — 25 미만(비윤일)
    cell_counts: list[int] = []  # 비윤일 지점×달력일 유효 연수 전체
    leap_coverage: dict[str, int] = {}  # stn_id -> doy60 유효 연수

    for name, stn_id in KMA_STATIONS:
        print(f"수집: {name}({stn_id}) {START_YEAR}-{END_YEAR}")
        acc: dict[int, list] = {}  # doy -> [tmax합, tmin합, n]
        first_name = None
        missing_days = 0
        for year in range(START_YEAR, END_YEAR + 1):
            items = _kma_fetch_year(stn_id, year, api_key)
            for it in items:
                tm = (it.get("tm") or "").strip()
                if not tm:
                    continue
                if first_name is None:
                    nm = (it.get("stnNm") or "").strip()
                    if nm:
                        first_name = nm
                maxta = (it.get("maxTa") or "").strip()
                minta = (it.get("minTa") or "").strip()
                if not maxta or not minta:
                    missing_days += 1
                    continue
                try:
                    tmax = float(maxta)
                    tmin = float(minta)
                except ValueError:
                    missing_days += 1
                    continue
                y, m, d = (int(x) for x in tm.split("-"))
                doy = leap_doy(date(y, m, d))
                slot = acc.setdefault(doy, [0.0, 0.0, 0])
                slot[0] += tmax
                slot[1] += tmin
                slot[2] += 1
            if year < END_YEAR:
                time.sleep(0.15)

        # 오매핑 방지: 첫 응답 stnNm 이 기대 관측소명과 다르면 중단
        resolved_names[stn_id] = first_name or ""
        if first_name and first_name != name:
            raise RuntimeError(
                f"오매핑 의심: stnId {stn_id} 의 관측소명이 '{first_name}' "
                f"(기대 '{name}')"
            )

        empty_doys = [d for d in range(1, 367) if acc.get(d, [0, 0, 0])[2] == 0]
        if empty_doys:
            raise RuntimeError(
                f"{name}({stn_id}): 유효표본 0인 달력일 {len(empty_doys)}개 "
                f"(예: {empty_doys[:5]})"
            )

        curve = {d: (s[0] / s[2], s[1] / s[2]) for d, s in acc.items()}
        station_curves.append(curve)
        for d in range(1, 367):
            n = acc[d][2]
            if d == 60:
                leap_coverage[stn_id] = n
            else:
                cell_counts.append(n)
                if n < 25:
                    low_coverage.append((name, stn_id, d, n))
        print(
            f"  {name}: {sum(v[2] for v in acc.values())}일 유효, "
            f"결측 {missing_days}건, doy60(2/29) 표본 {acc[60][2]}개(윤년만)"
        )

    return {
        "station_curves": station_curves,
        "resolved_names": resolved_names,
        "low_coverage": low_coverage,
        "cell_counts": cell_counts,
        "leap_coverage": leap_coverage,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Open-Meteo ERA5 (폴백·재현용 — 교체 이전 경로 보존)
# ─────────────────────────────────────────────────────────────────────────────
ERA5_API = "https://archive-api.open-meteo.com/v1/archive"
ERA5_MODEL = "era5_seamless"  # ERA5(0.25°) + ERA5-Land(0.1°) 결합 재분석
ERA5_STATIONS = [
    ("수원", 37.27, 126.99),
    ("청주", 36.64, 127.44),
    ("대전", 36.37, 127.37),
    ("전주", 35.82, 127.15),
    ("광주", 35.17, 126.89),
    ("나주", 35.02, 126.71),
    ("대구", 35.88, 128.62),
    ("진주", 35.16, 128.04),
    ("춘천", 37.90, 127.74),
]


def _era5_fetch_station(name: str, lat: float, lon: float) -> dict[int, tuple[float, float]]:
    """ERA5 폴백: 지점 1개 30년 일자료 → 달력일별 (tmax평균, tmin평균)."""
    params = {
        "latitude": lat,
        "longitude": lon,
        "start_date": START_DATE,
        "end_date": END_DATE,
        "daily": "temperature_2m_max,temperature_2m_min",
        "timezone": "Asia/Seoul",
        "models": ERA5_MODEL,
    }
    payload = None
    for attempt in range(4):
        try:
            resp = get_with_retries(
                ERA5_API, params=params, timeout=120, attempts=2, backoff_seconds=2.0
            )
            resp.raise_for_status()
            payload = resp.json()
            break
        except Exception as exc:  # noqa: BLE001
            if attempt == 3:
                raise
            wait = 5 * (attempt + 1)
            print(f"  {name}: 요청 실패({exc}) — {wait}s 후 재시도")
            time.sleep(wait)

    daily = payload["daily"]
    dates, tmaxs, tmins = daily["time"], daily["temperature_2m_max"], daily["temperature_2m_min"]
    if not (len(dates) == len(tmaxs) == len(tmins)):
        raise ValueError(f"{name}: 응답 길이 불일치")

    acc: dict[int, list] = {}
    missing = 0
    for ds, tmax, tmin in zip(dates, tmaxs, tmins):
        if tmax is None or tmin is None:
            missing += 1
            continue
        y, m, d = (int(x) for x in ds.split("-"))
        doy = leap_doy(date(y, m, d))
        slot = acc.setdefault(doy, [0.0, 0.0, 0])
        slot[0] += tmax
        slot[1] += tmin
        slot[2] += 1
    if missing:
        print(f"  {name}: 결측 {missing}건 제외")
    if set(acc.keys()) != set(range(1, 367)):
        raise ValueError(f"{name}: 366개 달력일이 채워지지 않음 ({len(acc)}개)")
    print(f"  {name}: doy60(2/29) 표본 {acc[60][2]}개(윤년만)")
    return {d: (s[0] / s[2], s[1] / s[2]) for d, s in acc.items()}


def _era5_collect() -> dict:
    curves = []
    for name, lat, lon in ERA5_STATIONS:
        print(f"수집: {name} ({lat}, {lon})")
        curves.append(_era5_fetch_station(name, lat, lon))
        time.sleep(1)
    return {"station_curves": curves}


# ─────────────────────────────────────────────────────────────────────────────
# 곡선 합성 · 대조 · 출력
# ─────────────────────────────────────────────────────────────────────────────
def _blend(station_curves: list[dict]) -> dict[int, tuple[float, float]]:
    """지점 곡선 동일 가중 평균 → 366행 전국 곡선."""
    n = len(station_curves)
    return {
        doy: (
            sum(c[doy][0] for c in station_curves) / n,
            sum(c[doy][1] for c in station_curves) / n,
        )
        for doy in range(1, 367)
    }


def _read_curve_csv(path: Path) -> dict[int, tuple[float, float]]:
    out = {}
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            out[int(row["doy"])] = (float(row["tmax"]), float(row["tmin"]))
    return out


def _annual_mean(curve: dict[int, tuple[float, float]]) -> float:
    return sum((tx + tn) / 2 for tx, tn in curve.values()) / len(curve)


def _compare(new: dict, prev: dict) -> dict:
    """새 곡선 vs 이전(ERA5) 곡선: 연평균·MAD·최대편차(일평균기온 기준)."""
    diffs = []
    for doy in range(1, 367):
        nm = (new[doy][0] + new[doy][1]) / 2
        pm = (prev[doy][0] + prev[doy][1]) / 2
        diffs.append((doy, nm - pm))
    abs_diffs = [abs(x) for _, x in diffs]
    max_doy, max_signed = max(diffs, key=lambda t: abs(t[1]))
    tmax_mad = sum(abs(new[d][0] - prev[d][0]) for d in range(1, 367)) / 366
    tmin_mad = sum(abs(new[d][1] - prev[d][1]) for d in range(1, 367)) / 366
    return {
        "new_annual_mean": round(_annual_mean(new), 2),
        "prev_annual_mean": round(_annual_mean(prev), 2),
        "annual_mean_delta": round(_annual_mean(new) - _annual_mean(prev), 2),
        "meantemp_mad": round(sum(abs_diffs) / 366, 2),
        "tmax_mad": round(tmax_mad, 2),
        "tmin_mad": round(tmin_mad, 2),
        "max_abs_dev": round(abs(max_signed), 2),
        "max_abs_dev_signed": round(max_signed, 2),
        "max_abs_dev_doy": max_doy,
    }


def _write_outputs(curve: dict, meta: dict) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    csv_path = OUT_DIR / "normals_national.csv"
    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["doy", "year", "tmax", "tmin"])
        for doy in range(1, 367):
            tmax, tmin = curve[doy]
            # year=0: 합성 평년 곡선이므로 실제 연도가 아님 (엔진 스키마 호환용)
            writer.writerow([doy, 0, f"{tmax:.2f}", f"{tmin:.2f}"])
    meta_path = OUT_DIR / "normals_meta.json"
    meta_path.write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return csv_path


def _build_kma() -> int:
    api_key = _read_api_key()
    prev_curve = None
    prev_csv = OUT_DIR / "normals_national.csv"
    if prev_csv.exists():
        prev_curve = _read_curve_csv(prev_csv)  # 교체 전(ERA5) 곡선 — 대조용

    result = _kma_collect(api_key)
    curve = _blend(result["station_curves"])

    annual = _annual_mean(curve)
    print(f"\n새 곡선 연평균기온: {annual:.2f}℃")
    if not (11.5 <= annual <= 14.5):
        print(
            f"BLOCKED: 연평균 {annual:.2f}℃ 가 허용 범위(11.5~14.5℃) 밖 — "
            "CSV·meta 를 덮어쓰지 않고 중단합니다."
        )
        return 2

    comparison = _compare(curve, prev_curve) if prev_curve else None
    if comparison:
        print("ERA5 대비 대조:", json.dumps(comparison, ensure_ascii=False))

    cell_counts = result["cell_counts"]
    low = result["low_coverage"]
    coverage = {
        "unit": "지점×달력일 유효 연수(비윤일 365일 기준)",
        "min": min(cell_counts),
        "avg": round(sum(cell_counts) / len(cell_counts), 2),
        "max": max(cell_counts),
        "cells_below_25": len(low),
        "leap_doy60_valid_years_by_station": result["leap_coverage"],
    }
    if low:
        print(f"유효 연수 25 미만 셀 {len(low)}개 (예: {low[:5]})")

    n = len(KMA_STATIONS)
    meta = {
        "status": "normals_national",
        "label": "전국 대표 평년(1991–2020) 단일 곡선",
        "period": "1991-2020",
        "source": f"기상청 지상(ASOS) 관측 기반 전국 {n}지점 평균 평년(1991–2020)",
        "source_detail": (
            "공공데이터포털 기상청 종관기상관측(ASOS) 일자료 API"
            "(AsosDalyInfoService), 전국 농업 대표 8개 관측소"
            "(수원119·청주131·대전133·전주146·광주156·대구143·진주192·춘천101)의 "
            "실측 일 최고·최저기온(maxTa/minTa)을 달력일별 30년 평균 후 8지점 동일 "
            "가중 평균. 나주는 자체 ASOS 관측소가 없어 최근접 중복 지점인 광주로 "
            "병합했다. 결측(빈 값)은 해당 지점·달력일 평균에서 제외. 윤일(2/29)은 "
            "윤년 8개년만 평균."
        ),
        "station": None,
        "resolution": "전국 단일",
        "built_at": date.today().isoformat(),
        "stations": [
            {"name": nm, "stn_id": sid, "resolved_name": result["resolved_names"].get(sid)}
            for nm, sid in KMA_STATIONS
        ],
        "coverage": coverage,
    }
    if comparison:
        meta["comparison_vs_era5"] = comparison

    csv_path = _write_outputs(curve, meta)
    print(f"완료: {csv_path} (366행) + normals_meta.json")
    return 0


def _build_era5() -> int:
    result = _era5_collect()
    curve = _blend(result["station_curves"])
    annual = _annual_mean(curve)
    print(f"\nERA5 곡선 연평균기온: {annual:.2f}℃")
    meta = {
        "status": "normals_national",
        "label": "전국 대표 평년(1991–2020) 단일 곡선",
        "period": "1991-2020",
        "source": "ERA5 재분석 기반 전국 9지점 평균 평년(1991–2020)",
        "source_detail": (
            "Open-Meteo ERA5 아카이브 API(era5_seamless: ERA5+ERA5-Land 재분석), "
            "수원·청주·대전·전주·광주·나주·대구·진주·춘천 9지점 일 최고·최저기온을 "
            "달력일별 30년 평균 후 9지점 동일 가중 평균. 윤일(2/29)은 윤년 8개년만 평균."
        ),
        "station": None,
        "resolution": "전국 단일",
        "built_at": date.today().isoformat(),
        "stations": [
            {"name": n, "latitude": la, "longitude": lo} for n, la, lo in ERA5_STATIONS
        ],
    }
    csv_path = _write_outputs(curve, meta)
    print(f"완료(ERA5 폴백): {csv_path} (366행) + normals_meta.json")
    return 0


def _probe() -> int:
    """단일 지점·연도(수원 119 / 1991) 수집 검증 — CSV·meta 미기록.

    오너 20:26 실측(수원 1991-01-01 avgTa 1.4·minTa -3.3·maxTa 3.1)과 대조한다.
    """
    api_key = _read_api_key()
    items = _kma_fetch_year("119", 1991, api_key)
    print(f"수신 item 수: {len(items)}")
    if items:
        first = items[0]
        print(f"stnNm: {first.get('stnNm')}  stnId: {first.get('stnId')}")
        row = next((it for it in items if (it.get("tm") or "").strip() == "1991-01-01"), items[0])
        print(
            f"1991-01-01 → tm={row.get('tm')} avgTa={row.get('avgTa')} "
            f"minTa={row.get('minTa')} maxTa={row.get('maxTa')}"
        )
        empty_max = sum(1 for it in items if not (it.get("maxTa") or "").strip())
        empty_min = sum(1 for it in items if not (it.get("minTa") or "").strip())
        print(f"결측 maxTa {empty_max}건 · minTa {empty_min}건 / {len(items)}일")
    return 0


# ─────────────────────────────────────────────────────────────────────────────
# 지점별(station) 모드 — 시군구 지점 평년 (BRIEF D1·D2). 전국 단일 모드와 별개.
#   산출물: normals_stations.csv / normals_stations_meta.json / region_station_map.json
#   전국 곡선(normals_national.csv)은 건드리지 않는다(region 미지정 시 계속 사용).
# ─────────────────────────────────────────────────────────────────────────────
import math  # noqa: E402

GRID_PATH = Path(__file__).resolve().parent.parent / "api" / "data" / "weather_grid.json"
LEGAL_CODE_PATH = Path(__file__).resolve().parent.parent / "api" / "data" / "법정동코드.txt"

# stnNm 탐색 범위(하드코딩 목록 금지 — BRIEF D1). ASOS 지점번호 관용 범위.
PROBE_LO, PROBE_HI = 90, 300

# 채택 기준(BRIEF D1): 1991–2020 유효 연수가 달력일 전부에서 ≥25년.
# 윤일(doy 60=2/29)은 물리적으로 윤년 8개년만 존재하므로(PROVENANCE 선례) 별도 기준.
NON_LEAP_MIN_YEARS = 25
LEAP_MIN_YEARS = 6

GRID_KM_PER_CELL = 5.0  # 기상청 격자 1칸 ≈ 5km (BRIEF D2)

# 지점 곡선 위생 게이트(BRIEF §3-3): 채택 지점 연평균기온 허용 밴드.
# 상한은 BRIEF 초안 16℃ → 18℃로 정정(오너 판정 2026-08-17, ADDENDUM-2 §E). 사유:
# 16℃ 밴드는 내륙 표본만 보고 잡은 값이라 아열대 제주(제주184 16.35℃·서귀포189
# 17.15℃, KMA 공표 평년 16.2/16.9℃와 일치)를 담지 못했다. 게이트가 좁았던 것 —
# 공표 평년 대조까지 끝난 값을 버리는 건 본말전도다. 18℃여도 진짜 이상(>18·<8)은
# 계속 차단된다. 상세 근거·편차 분포는 PROVENANCE.md 참조.
HYGIENE_ANNUAL_LO = 8.0
HYGIENE_ANNUAL_HI = 18.0

# stnNm 이 곧 시도명인 광역/특별/특별자치시 — 시군구가 아니라 시도 격자로 해석한다.
# (예: "광주"(156)=광주광역시, 경기 광주시가 아님 — 모호성 차단)
METRO_SIDO = {
    "서울": "서울특별시",
    "인천": "인천광역시",
    "대전": "대전광역시",
    "대구": "대구광역시",
    "광주": "광주광역시",
    "부산": "부산광역시",
    "울산": "울산광역시",
    "세종": "세종특별자치시",
}


def _load_grid() -> tuple[dict, dict, list]:
    """weather_grid.json → (by_code, sido_nxny, sigungu_grid)."""
    grid = json.loads(GRID_PATH.read_text(encoding="utf-8"))
    by_code = grid["by_code"]
    sido_nxny: dict[str, tuple[int, int]] = {}
    sigungu_grid: list[tuple[str, str, int, int]] = []  # (sido, sigungu, nx, ny)
    for code, v in by_code.items():
        nx, ny = v.get("nx"), v.get("ny")
        if nx is None or ny is None:
            continue
        if v.get("sigungu") and not v.get("dong"):
            sigungu_grid.append((v["sido"], v["sigungu"], nx, ny))
        elif not v.get("sigungu") and not v.get("dong"):
            sido_nxny[v["sido"]] = (nx, ny)
    return by_code, sido_nxny, sigungu_grid


def _load_legal_sigungu() -> list[tuple[str, str, str]]:
    """법정동코드.txt 시군구-레벨 → (code, sido_name, sigungu_display). 프론트가
    보낼 수 있는 모든 시군구 코드의 권위 목록(address API 와 동일 규칙)."""
    out = []
    with open(LEGAL_CODE_PATH, encoding="utf-8") as f:
        next(f)
        for line in f:
            p = line.rstrip("\n").split("\t")
            if len(p) < 3 or p[2] != "존재":
                continue
            code, name = p[0], p[1]
            if code[2:5] != "000" and code[5:8] == "000" and code[8:10] == "00":
                tokens = name.split()
                # display = 시도 제거 전체(예: "수원시 장안구","정읍시") — 프론트 시군구
                # 리스트박스 라벨(full_address 에서 시도 제거)과 동일하게 맞춘다.
                display = " ".join(tokens[1:]) if len(tokens) >= 2 else name
                out.append((code, tokens[0], display))
    return out


def _station_grid_location(stn_nm: str, sido_nxny: dict, sigungu_grid: list):
    """stnNm ↔ 격자 매칭(BRIEF D2). 반환 (nx, ny, label, match_type) 또는 None(제외)."""
    stn = stn_nm.replace(" ", "")
    # 1) 광역/특별/특별자치시: stnNm 이 곧 시도명
    if stn in METRO_SIDO:
        label = METRO_SIDO[stn]
        if label in sido_nxny:
            nx, ny = sido_nxny[label]
            return nx, ny, label, "sido"
    # 2) 시군구 어간 매칭(접미사 시/군/구, 다구 시는 시-접두 매칭 후 평균)
    hits = []  # (sido, sigungu, nx, ny)
    for sido, sg, nx, ny in sigungu_grid:
        if sg == stn or sg.startswith(stn + "시") or sg.startswith(stn + "군") or sg.startswith(stn + "구"):
            hits.append((sido, sg, nx, ny))
    if hits:
        sidos = {h[0] for h in hits}
        if len(sidos) > 1:
            return None  # 서로 다른 시도에 동명 시군구 → 모호, 제외(BRIEF 정직성)
        nx = sum(h[2] for h in hits) / len(hits)
        ny = sum(h[3] for h in hits) / len(hits)
        return nx, ny, f"{hits[0][0]} {stn}", "sigungu"
    return None  # 어느 시군구·시도에도 매칭 안 됨(대관령·흑산도·고산류) → 제외


def _sigungu_nxny(code: str, by_code: dict):
    """시군구 코드 → (nx, ny). grid 정확 코드 우선, 없으면 자식/시프리픽스 평균(폴백 사다리)."""
    v = by_code.get(code)
    if v and v.get("nx") is not None:
        return float(v["nx"]), float(v["ny"])
    for width in (5, 4, 2):  # 시군구(구/동 자식) → 시(다구 bare·신구) → 시도 최후
        pref = code[:width]
        kids = [
            (vv["nx"], vv["ny"])
            for kk, vv in by_code.items()
            if kk[:width] == pref and vv.get("nx") is not None
        ]
        if kids:
            return sum(k[0] for k in kids) / len(kids), sum(k[1] for k in kids) / len(kids)
    return None


def _collect_station_curve(stn_id: str, api_key: str) -> dict:
    """한 지점 1991–2020 수집 → 곡선·커버리지·이름. 채택 여부는 호출측이 판정."""
    acc: dict[int, list] = {}  # doy -> [tmax합, tmin합, n]
    first_name = None
    missing_days = 0
    for year in range(START_YEAR, END_YEAR + 1):
        cache_fp = CACHE_DIR / f"asos_{stn_id}_{year}.json"
        was_cached = cache_fp.exists()
        items = _kma_fetch_year(stn_id, year, api_key)
        if not was_cached:
            time.sleep(0.35)  # 실제 요청 간에만 간격(BRIEF D1). 캐시 히트는 즉시.
        for it in items:
            tm = (it.get("tm") or "").strip()
            if not tm:
                continue
            if first_name is None:
                nm = (it.get("stnNm") or "").strip()
                if nm:
                    first_name = nm
            maxta = (it.get("maxTa") or "").strip()
            minta = (it.get("minTa") or "").strip()
            if not maxta or not minta:
                missing_days += 1
                continue
            try:
                tmax, tmin = float(maxta), float(minta)
            except ValueError:
                missing_days += 1
                continue
            y, m, d = (int(x) for x in tm.split("-"))
            doy = leap_doy(date(y, m, d))
            slot = acc.setdefault(doy, [0.0, 0.0, 0])
            slot[0] += tmax
            slot[1] += tmin
            slot[2] += 1
    non_leap_counts = [acc.get(d, [0, 0, 0])[2] for d in range(1, 367) if d != 60]
    leap_count = acc.get(60, [0, 0, 0])[2]
    filled = all(acc.get(d, [0, 0, 0])[2] > 0 for d in range(1, 367))
    curve = None
    annual = None
    if filled:
        curve = {d: (acc[d][0] / acc[d][2], acc[d][1] / acc[d][2]) for d in range(1, 367)}
        annual = sum((tx + tn) / 2 for tx, tn in curve.values()) / 366
    return {
        "stn_id": stn_id,
        "name": first_name or "",
        "curve": curve,
        "annual_mean": annual,
        "min_non_leap_years": min(non_leap_counts) if non_leap_counts else 0,
        "avg_non_leap_years": round(sum(non_leap_counts) / len(non_leap_counts), 2)
        if non_leap_counts
        else 0,
        "leap_years": leap_count,
        "missing_days": missing_days,
        "has_any": bool(acc),
    }


def _build_stations() -> int:
    api_key = _read_api_key()
    by_code, sido_nxny, sigungu_grid = _load_grid()
    legal_sigungu = _load_legal_sigungu()

    adopted = []  # {stn_id,name,nx,ny,grid_label,annual_mean,coverage...,curve}
    excluded = []  # {stn_id,name,reason,detail}

    print(f"지점 탐색 {PROBE_LO}~{PROBE_HI} (프로브 연도 {START_YEAR})")
    survivors = []
    for stn in range(PROBE_LO, PROBE_HI + 1):
        stn_id = str(stn)
        cache_fp = CACHE_DIR / f"asos_{stn_id}_{START_YEAR}.json"
        was_cached = cache_fp.exists()
        items = _kma_fetch_year(stn_id, START_YEAR, api_key)
        if not was_cached:
            time.sleep(0.35)
        valid = sum(
            1
            for it in items
            if (it.get("maxTa") or "").strip() and (it.get("minTa") or "").strip()
        )
        if valid >= 300:  # 1991 연중 대부분 관측 → 노후(≥25년 후보) 지점
            nm = next(
                ((it.get("stnNm") or "").strip() for it in items if (it.get("stnNm") or "").strip()),
                "",
            )
            survivors.append((stn_id, nm))
    print(f"  {START_YEAR} 생존(≥300일) 후보 {len(survivors)}개")

    for stn_id, probe_name in survivors:
        info = _collect_station_curve(stn_id, api_key)
        name = info["name"] or probe_name
        if info["curve"] is None:
            excluded.append(
                {"stn_id": stn_id, "name": name, "reason": "empty_calendar_day",
                 "detail": "일부 달력일 유효표본 0"}
            )
            print(f"  제외 {name}({stn_id}): 달력일 결손")
            continue
        if info["min_non_leap_years"] < NON_LEAP_MIN_YEARS or info["leap_years"] < LEAP_MIN_YEARS:
            excluded.append(
                {"stn_id": stn_id, "name": name, "reason": "coverage_below_25",
                 "detail": f"min_non_leap={info['min_non_leap_years']}, leap={info['leap_years']}"}
            )
            print(f"  제외 {name}({stn_id}): 커버리지 min={info['min_non_leap_years']} leap={info['leap_years']}")
            continue
        loc = _station_grid_location(name, sido_nxny, sigungu_grid)
        if loc is None:
            excluded.append(
                {"stn_id": stn_id, "name": name, "reason": "no_grid_match",
                 "detail": "시군구·시도 이름 매칭 실패(산지·도서·모호)"}
            )
            print(f"  제외 {name}({stn_id}): 격자 매칭 실패")
            continue
        nx, ny, label, mtype = loc
        adopted.append(
            {
                "stn_id": stn_id,
                "name": name,
                "nx": round(nx, 3),
                "ny": round(ny, 3),
                "grid_label": label,
                "match_type": mtype,
                "annual_mean": round(info["annual_mean"], 2),
                "min_non_leap_years": info["min_non_leap_years"],
                "avg_non_leap_years": info["avg_non_leap_years"],
                "leap_years": info["leap_years"],
                "curve": info["curve"],
            }
        )
        print(f"  채택 {name}({stn_id}) → {label} nx{nx:.1f},ny{ny:.1f} 연평균 {info['annual_mean']:.2f}℃")

    if not adopted:
        print("BLOCKED: 채택 지점 0개 — 산출물 미기록")
        return 2

    # 위생 게이트(BRIEF §3-3): 연평균이 허용 밴드 밖인 지점이 있으면 중단·미기록.
    # 밴드 정의·정정 사유는 HYGIENE_ANNUAL_LO/HI 상수 주석과 PROVENANCE.md 참조.
    out_of_range = [
        a for a in adopted
        if not (HYGIENE_ANNUAL_LO <= a["annual_mean"] <= HYGIENE_ANNUAL_HI)
    ]
    if out_of_range:
        for a in out_of_range:
            print(
                f"BLOCKED: {a['name']}({a['stn_id']}) 연평균 {a['annual_mean']}℃ 가 "
                f"{HYGIENE_ANNUAL_LO:.0f}~{HYGIENE_ANNUAL_HI:.0f}℃ 밖"
            )
        print("BLOCKED: 지점 곡선 위생 실패 — 산출물 미기록")
        return 3

    # 시군구 → 최근접 채택 지점 배정(격자 유클리드)
    region_map = {}
    for code, sido_name, sg_name in legal_sigungu:
        loc = _sigungu_nxny(code, by_code)
        if loc is None:
            continue
        rx, ry = loc
        best = min(adopted, key=lambda a: (a["nx"] - rx) ** 2 + (a["ny"] - ry) ** 2)
        dist_cells = math.hypot(best["nx"] - rx, best["ny"] - ry)
        region_map[code] = {
            "stn_id": best["stn_id"],
            "station_name": best["name"],
            "distance_km": round(dist_cells * GRID_KM_PER_CELL, 1),
            "sido": sido_name,
            "sigungu": sg_name,
            "nx": round(rx, 1),
            "ny": round(ry, 1),
        }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # normals_stations.csv (stn_id,doy,tmax,tmin) — 지점 곡선
    csv_path = OUT_DIR / "normals_stations.csv"
    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["stn_id", "doy", "tmax", "tmin"])
        for a in sorted(adopted, key=lambda x: int(x["stn_id"])):
            for doy in range(1, 367):
                tmax, tmin = a["curve"][doy]
                w.writerow([a["stn_id"], doy, f"{tmax:.2f}", f"{tmin:.2f}"])

    annuals = [a["annual_mean"] for a in adopted]
    national_mean = None
    nat_csv = OUT_DIR / "normals_national.csv"
    if nat_csv.exists():
        national_mean = round(_annual_mean(_read_curve_csv(nat_csv)), 2)
    meta = {
        "status": "normals_station",
        "period": f"{START_YEAR}-{END_YEAR}",
        "source": "기상청 지상관측(ASOS) 일자료 — 지점별 30년 평년",
        "source_detail": (
            "공공데이터포털 기상청 종관기상관측(ASOS) 일자료 API(AsosDalyInfoService). "
            f"지점번호 {PROBE_LO}~{PROBE_HI} 탐색 후 1991–2020 유효연수가 비윤일 365일 "
            f"전부에서 ≥{NON_LEAP_MIN_YEARS}년(윤일 2/29 ≥{LEAP_MIN_YEARS}/8년)인 지점만 채택. "
            "각 지점 위치는 stnNm↔weather_grid 시군구/시도 이름 매칭으로 격자(nx,ny) 부여. "
            "이름이 어느 시군구·시도에도 매칭되지 않는 지점(산지·도서)은 제외. 전 시군구는 "
            "격자 유클리드 최근접 채택 지점에 배정(1칸≈5km)."
        ),
        "built_at": date.today().isoformat(),
        "criteria": {
            "non_leap_min_years": NON_LEAP_MIN_YEARS,
            "leap_min_years": LEAP_MIN_YEARS,
            "km_per_grid_cell": GRID_KM_PER_CELL,
            "hygiene_annual_low": HYGIENE_ANNUAL_LO,
            "hygiene_annual_high": HYGIENE_ANNUAL_HI,
            "hygiene_note": (
                "연평균기온 위생 밴드. 상한은 16→18℃로 정정(오너 판정 2026-08-17, "
                "ADDENDUM-2 §E) — 아열대 제주(제주184·서귀포189, KMA 공표 평년과 일치)를 "
                "담기 위함. 근거·편차 분포는 PROVENANCE.md."
            ),
        },
        "adopted_count": len(adopted),
        "excluded_count": len(excluded),
        "annual_mean": {
            "min": round(min(annuals), 2),
            "avg": round(sum(annuals) / len(annuals), 2),
            "max": round(max(annuals), 2),
            "national_curve": national_mean,
        },
        "adopted": [
            {k: v for k, v in a.items() if k != "curve"} for a in adopted
        ],
        "excluded": excluded,
        "region_count": len(region_map),
    }
    (OUT_DIR / "normals_stations_meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (OUT_DIR / "region_station_map.json").write_text(
        json.dumps(region_map, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        f"\n완료: 채택 {len(adopted)}지점 · 제외 {len(excluded)} · 시군구 {len(region_map)}개 배정"
        f"\n  연평균 {meta['annual_mean']['min']}~{meta['annual_mean']['max']}℃ (평균 {meta['annual_mean']['avg']}, 전국곡선 {national_mean})"
        f"\n  {csv_path.name} + normals_stations_meta.json + region_station_map.json"
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="작기 캘린더 평년 기온 곡선 생성")
    parser.add_argument(
        "--source",
        choices=["kma", "era5", "stations"],
        default="kma",
        help="kma=기상청 ASOS 전국(기본) / era5=Open-Meteo 재분석(폴백) / stations=지점별(2단계)",
    )
    parser.add_argument(
        "--probe",
        action="store_true",
        help="수원/1991 단일 수집으로 API 검증만 하고 종료(파일 미기록)",
    )
    args = parser.parse_args()
    try:
        if args.probe:
            return _probe()
        if args.source == "era5":
            return _build_era5()
        if args.source == "stations":
            return _build_stations()
        return _build_kma()
    except QuotaExceeded as exc:
        # BRIEF D1: 쿼터 초과 시 즉시 중단·산출물 미기록. 캐시가 남으므로 익일 재개.
        print(f"BLOCKED(QUOTA): {exc} — 산출물을 기록하지 않고 중단합니다(캐시 보존, 재실행 시 이어서).")
        return 9


if __name__ == "__main__":
    sys.exit(main())
