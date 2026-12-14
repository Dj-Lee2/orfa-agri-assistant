"""기간 기상 그래프 — 고른 지점의 일별 기온(평균·최고·최저)·강수량을 기간으로 돌려준다.

연구자가 '특정 기간의 강수량과 기온'을 그래프·표로 받는 용도. 두 자료를 쓴다.
- 농진청 농업기상 기본 관측(V3, 시군구 안 관측지점) — 농장과 가깝다. 지난 7일 관측과 같은 API.
- 기상청 종관기상관측(ASOS) 일자료 — 논문에서 흔히 인용하는 공식 관측소(약 100곳).
- 전국 평균 — 기상청이 '전국 평균'을 낼 때 쓰는 ASOS 62개 지점(1990년 이후, 제주 4곳 제외)의 일값 산술평균.

지난 자료는 바뀌지 않으므로 지점·기간별로 하루 동안 캐시한다. 빈 값은 0으로 채우지 않고 None(결측)으로 둔다.
단, 기상청 ASOS 일강수량은 '비가 오지 않은 날'을 빈칸으로 주므로 기온이 관측된 날의 빈 강수량은 0으로 읽는다.
"""
from __future__ import annotations

import json
import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

from backend.api.cache import TTLCache
from backend.api.external_http import get_with_retries
from backend.api import weather_normals
from backend.api import weather_outlook

logger = logging.getLogger(__name__)

ASOS_DAILY_URL = "https://apis.data.go.kr/1360000/AsosDalyInfoService/getWthrDataList"
ASOS_STATIONS = Path(__file__).resolve().parent.parent / "calendar_engine" / "data" / "kma_asos_stations.json"

MAX_DAYS = 366 * 3  # 한 번에 3년까지(요청은 1년씩 나눈다)
CHUNK_DAYS = 366
EARLIEST = {"agri": date(2011, 1, 1), "asos": date(1973, 1, 1), "national": date(1990, 1, 1)}
SOURCE_LABEL = {
    "agri": "농촌진흥청 농업기상 기본 관측(일자료)",
    "asos": "기상청 종관기상관측(ASOS) 일자료",
    "national": "기상청 종관기상관측(ASOS) 일자료 · 전국 62개 지점 평균",
}

# 기상청 '전국 평균' 산출 지점 62곳(1990년 이후, 제주도 4곳은 제주 지역 평균에만 씀).
# 출처: 기상자료개방포털 기후통계분석 '전국/지역별 통계 산출 지점 정보'(공공데이터포털 15145061 설명과 같음).
NATIONAL_STATIONS = (
    "108", "112", "119", "201", "202", "203",  # 서울·경기
    "90", "105", "216",  # 강원 영동
    "95", "100", "101", "114", "211", "212",  # 강원 영서
    "127", "131", "135", "221", "226",  # 충북
    "129", "133", "232", "235", "236", "238",  # 충남
    "130", "136", "138", "143", "271", "272", "273", "277", "278", "279", "281",  # 경북
    "152", "155", "159", "162", "192", "284", "285", "288", "289", "294", "295",  # 경남
    "140", "146", "243", "244", "245", "247", "248",  # 전북
    "156", "165", "168", "170", "260", "261", "262",  # 전남
)
NATIONAL_ID = "62"
NATIONAL_NAME = "전국 평균(기상청 62개 지점)"
NATIONAL_WORKERS = 10
# 몇 지점이 끝내 응답하지 않아도 나머지로 평균을 내되, 이보다 적으면 실패로 본다
NATIONAL_MIN_STATIONS = 58

period_cache = TTLCache(ttl_seconds=86400, max_entries=512)


class PeriodError(ValueError):
    """사용자에게 그대로 보여 줄 수 있는 입력 오류."""


@lru_cache(maxsize=1)
def _asos_stations() -> dict[str, dict]:
    stations = json.loads(ASOS_STATIONS.read_text(encoding="utf-8")).get("stations", {})
    return {k: v for k, v in stations.items() if not v.get("end_date")}


@lru_cache(maxsize=1)
def _agri_stations() -> dict[str, dict]:
    out: dict[str, dict] = {}
    for key, entry in weather_outlook._regions().items():
        for st in entry.get("agri") or []:
            out.setdefault(st["code"], {"code": st["code"], "name": st["name"], "region": key.replace("|", " ")})
    return out


def _km(a: dict, b: dict) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def stations_for(sido: str, sigungu: str) -> dict:
    """시군구에 맞는 지점 후보 — 농업기상(시군구 안) + 기상청 ASOS(가장 가까운 곳부터 3곳) + 전국 평균 + ASOS 전체 목록."""
    entry = weather_outlook.region_entry(sido, sigungu) or {}
    agri = [{"source": "agri", "id": s["code"], "name": s["name"]} for s in entry.get("agri") or []]
    asos_all = _asos_stations()
    nearest = weather_normals._region_index().get((weather_normals._compact(sido), weather_normals._compact(sigungu)))
    near: list[dict] = []
    if nearest and str(nearest["stn_id"]) in asos_all:
        base = asos_all[str(nearest["stn_id"])]
        ranked = sorted(asos_all.values(), key=lambda s: _km(base, s))[:3]
        # 첫 곳은 시군구에 배정된 가장 가까운 관측소, 나머지는 그 관측소에서 가까운 순
        near = [{"source": "asos", "id": s["stn_id"], "name": s["name"]} for s in ranked]
    return {
        "agri": agri,
        "asos": near,
        "national": [{"source": "national", "id": NATIONAL_ID, "name": NATIONAL_NAME}],
        "asos_all": sorted(({"source": "asos", "id": s["stn_id"], "name": s["name"]} for s in asos_all.values()), key=lambda s: s["name"]),
    }


def _parse(value: str, name: str) -> date:
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise PeriodError(f"{name} 날짜 형식이 올바르지 않습니다(예: 2025-03-01).") from None


def validate(source: str, station: str, start: str, end: str, today: date | None = None) -> tuple[date, date, dict]:
    if source not in SOURCE_LABEL:
        raise PeriodError("자료 종류를 다시 골라 주세요.")
    if source == "national":
        meta = {"name": NATIONAL_NAME} if station == NATIONAL_ID else None
    else:
        meta = (_agri_stations() if source == "agri" else _asos_stations()).get(station)
    if not meta:
        raise PeriodError("관측 지점을 다시 골라 주세요.")
    begin, finish = _parse(start, "시작"), _parse(end, "끝")
    yesterday = (today or date.today()) - timedelta(days=1)
    if finish > yesterday:
        finish = yesterday
    if begin > finish:
        raise PeriodError("시작 날짜가 끝 날짜보다 늦습니다. 관측 자료는 어제까지 있습니다.")
    if begin < EARLIEST[source]:
        what = "전국 평균(62개 지점)은" if source == "national" else "이 자료는"
        raise PeriodError(f"{what} {EARLIEST[source].year}년부터 조회할 수 있습니다.")
    if (finish - begin).days + 1 > MAX_DAYS:
        raise PeriodError("한 번에 3년까지 조회할 수 있습니다.")
    return begin, finish, meta


def _num(value) -> float | None:
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _chunks(begin: date, finish: date):
    cur = begin
    while cur <= finish:
        stop = min(finish, cur + timedelta(days=CHUNK_DAYS - 1))
        yield cur, stop
        cur = stop + timedelta(days=1)


def _gather(one, begin: date, finish: date) -> list[dict]:
    """1년씩 나눈 요청을 함께 보낸다(3년이면 3건). 하나라도 실패하면 예외 — 일부만 그리지 않는다."""
    parts = list(_chunks(begin, finish))
    with ThreadPoolExecutor(max_workers=min(3, len(parts))) as pool:
        results = list(pool.map(lambda ab: one(*ab), parts))
    return [row for rows in results for row in rows]


def parse_asos(payload: dict) -> list[dict]:
    header = (payload.get("response") or {}).get("header") or {}
    code = str(header.get("resultCode") or "")
    if code == "03":  # NO_DATA
        return []
    if code != "00":
        raise RuntimeError(f"ASOS resultCode {code}")
    items = (((payload.get("response") or {}).get("body") or {}).get("items") or {}).get("item") or []
    if isinstance(items, dict):
        items = [items]
    days = []
    for it in items:
        tavg, tmax, tmin = _num(it.get("avgTa")), _num(it.get("maxTa")), _num(it.get("minTa"))
        rain = _num(it.get("sumRn"))
        if rain is None and (tavg is not None or tmax is not None):
            rain = 0.0  # ASOS는 무강수일을 빈칸으로 준다
        days.append({"date": str(it.get("tm") or "")[:10], "tavg": tavg, "tmax": tmax, "tmin": tmin, "rain": rain})
    return [d for d in days if d["date"]]


def _asos_chunk(station: str, a: date, b: date) -> list[dict]:
    resp = get_with_retries(
        ASOS_DAILY_URL,
        params={
            "serviceKey": weather_outlook._api_key(), "dataType": "JSON", "numOfRows": "999", "pageNo": "1",
            "dataCd": "ASOS", "dateCd": "DAY", "startDt": a.strftime("%Y%m%d"), "endDt": b.strftime("%Y%m%d"), "stnIds": station,
        },
        timeout=20,
    )
    resp.raise_for_status()
    return parse_asos(resp.json())


def _fetch_asos(station: str, begin: date, finish: date) -> list[dict]:
    return _gather(lambda a, b: _asos_chunk(station, a, b), begin, finish)


def _mean(values: list[float], need: int) -> float | None:
    return round(sum(values) / len(values), 1) if len(values) >= need else None


def _fetch_national(begin: date, finish: date) -> tuple[list[dict], int]:
    """62개 지점 × 1년 묶음을 함께 받아 날마다 산술평균한다. 지점·묶음별로 하루 동안 기억한다(작년 비교·다시 조회가 빠르게).

    한 지점이 끝내 실패하면 그 지점만 빼고 평균을 낸다(쓴 지점 수를 돌려준다). 날마다 값이 있는 지점이
    쓴 지점의 절반이 안 되면 그날은 결측으로 둔다.
    """
    parts = list(_chunks(begin, finish))
    jobs = [(s, a, b) for s in NATIONAL_STATIONS for a, b in parts]

    def one(job: tuple[str, date, date]) -> list[dict] | None:
        key = ("asos-chunk", job[0], job[1].isoformat(), job[2].isoformat())
        rows = period_cache.get(key)
        if rows is None:
            try:
                rows = _asos_chunk(*job)
            except Exception as exc:  # 지점 하나의 실패는 평균에서 빼고 진행
                logger.warning("전국 평균 지점 %s 조회 실패: %s", job[0], type(exc).__name__)
                return None
            period_cache.set(key, rows)
        return rows

    with ThreadPoolExecutor(max_workers=NATIONAL_WORKERS) as pool:
        results = list(pool.map(one, jobs))
    by_station: dict[str, list[dict] | None] = {}
    for (station, _a, _b), rows in zip(jobs, results):
        if rows is None or by_station.get(station, []) is None:
            by_station[station] = None
        else:
            by_station[station] = by_station.get(station, []) + rows
    good = {s: rows for s, rows in by_station.items() if rows is not None}
    if len(good) < NATIONAL_MIN_STATIONS:
        raise RuntimeError(f"전국 평균 지점 {len(good)}/{len(NATIONAL_STATIONS)}곳만 응답")
    need = (len(good) + 1) // 2
    per_day: dict[str, dict[str, list[float]]] = {}
    for rows in good.values():
        for d in rows:
            slot = per_day.setdefault(d["date"], {"tavg": [], "tmax": [], "tmin": [], "rain": []})
            for k in slot:
                if d.get(k) is not None:
                    slot[k].append(d[k])
    days = []
    for iso, slot in sorted(per_day.items()):
        day = {"date": iso, **{k: _mean(v, need) for k, v in slot.items()}}
        # 비 온 지점 비율(0.1mm 이상) — 기간 합이 기상청 '전국 강수일수'(지점별 강수일수의 평균)와 같다
        day["wet"] = round(sum(1 for r in slot["rain"] if r >= 0.1) / len(slot["rain"]), 4) if day["rain"] is not None else None
        days.append(day)
    return days, len(good)


def _fetch_agri(station: str, begin: date, finish: date) -> list[dict]:
    def one(a: date, b: date) -> list[dict]:
        resp = get_with_retries(
            f"{weather_outlook.AGRI_BASE_URL}/getWeatherTermDayList3",
            params={
                "serviceKey": weather_outlook._api_key(), "Page_No": "1", "Page_Size": "400",
                "begin_Date": a.isoformat(), "end_Date": b.isoformat(), "obsr_Spot_Cd": station,
            },
            timeout=20,
        )
        resp.raise_for_status()
        return [
            {"date": d["date"], "tavg": d.get("temp"), "tmax": d.get("tmax"), "tmin": d.get("tmin"), "rain": d.get("rain")}
            for d in weather_outlook.parse_agri_days(resp.text)
        ]

    return _gather(one, begin, finish)


def _fill(days: list[dict], begin: date, finish: date) -> list[dict]:
    """기간의 모든 날을 한 줄씩 — 자료가 없는 날은 값 없이(결측) 둔다."""
    by_date = {d["date"]: d for d in days}
    out = []
    cur = begin
    while cur <= finish:
        iso = cur.isoformat()
        d = by_date.get(iso) or {}
        row = {"date": iso, **{k: d.get(k) for k in ("tavg", "tmax", "tmin", "rain")}}
        if "wet" in d:
            row["wet"] = d["wet"]
        out.append(row)
        cur += timedelta(days=1)
    return out


NATIONAL_EXTRA_NORMALS = Path(__file__).resolve().parent / "data" / "national_extra_normals.csv"
TAVG_NORMALS = Path(__file__).resolve().parent / "data" / "period_tavg_normals.csv"


@lru_cache(maxsize=1)
def _tavg_normals() -> dict[str, dict[int, float]]:
    """지점별 평년 평균기온(1991–2020 일평균기온의 달력일별 평균) — scripts/build_period_tavg_normals.py로 만든다.

    (평년 최고+최저)/2는 24시간 평균보다 0.3~0.5℃ 높아 '평년보다'를 작게 만든다 — 평균 비교는 이 값으로 한다.
    """
    out: dict[str, dict[int, float]] = {}
    try:
        lines = TAVG_NORMALS.read_text(encoding="utf-8").splitlines()[1:]
    except OSError:
        return out
    for line in lines:
        if line.strip():
            stn, doy, tavg = line.split(",")
            out.setdefault(stn, {})[int(doy)] = float(tavg)
    return out


def _normal_values(tables: list[dict[int, tuple[float, float]]], means: list[dict[int, float]], days: list[dict]) -> dict[str, list]:
    """날짜 → [평년 최고, 평년 최저, 평년 평균(없으면 None)] — 지점이 여럿이면 지점 평균."""
    values: dict[str, list] = {}
    for d in days:
        doy = weather_normals.leap_doy(date.fromisoformat(d["date"]))
        pairs = [t[doy] for t in tables if doy in t]
        if not pairs:
            continue
        avg = [m[doy] for m in means if doy in m]
        values[d["date"]] = [
            round(sum(p[0] for p in pairs) / len(pairs), 1),
            round(sum(p[1] for p in pairs) / len(pairs), 1),
            round(sum(avg) / len(avg), 1) if avg and len(avg) == len(means) and means else None,
        ]
    return values


@lru_cache(maxsize=1)
def _national_extra_normals() -> dict[str, dict[int, tuple[float, float]]]:
    """캘린더 평년 표에 없는 전국 지점(대관령·추풍령)의 1991–2020 평년 — scripts/build_national_extra_normals.py로 만든다."""
    out: dict[str, dict[int, tuple[float, float]]] = {}
    try:
        lines = NATIONAL_EXTRA_NORMALS.read_text(encoding="utf-8").splitlines()[1:]
    except OSError:
        return out
    for line in lines:
        if line.strip():
            stn, doy, tmax, tmin = line.split(",")
            out.setdefault(stn, {})[int(doy)] = (float(tmax), float(tmin))
    return out


# 평년 기간 — wmo = 기상청 공식 1991–2020(기본), recent30 = 최근 30년 1996–2025(scripts/build_period_normals.py)
NORMALS_WINDOWS = {"wmo": "1991-2020", "recent30": "1996-2025"}
RECENT30_NORMALS = Path(__file__).resolve().parent / "data" / "period_normals_1996_2025.csv"


@lru_cache(maxsize=1)
def _recent30_normals() -> tuple[dict[str, dict[int, tuple[float, float]]], dict[str, dict[int, float]]]:
    maxmin: dict[str, dict[int, tuple[float, float]]] = {}
    means: dict[str, dict[int, float]] = {}
    try:
        lines = RECENT30_NORMALS.read_text(encoding="utf-8").splitlines()[1:]
    except OSError:
        return maxmin, means
    for line in lines:
        if line.strip():
            stn, doy, tmax, tmin, tavg = line.split(",")
            maxmin.setdefault(stn, {})[int(doy)] = (float(tmax), float(tmin))
            means.setdefault(stn, {})[int(doy)] = float(tavg)
    return maxmin, means


def _window_tables(window: str) -> tuple[dict[str, dict[int, tuple[float, float]]], dict[str, dict[int, float]], str]:
    """평년 기간별 (지점 → 일 최고·최저, 지점 → 일 평균, 기간 이름)."""
    if window == "recent30":
        maxmin, means = _recent30_normals()
        return maxmin, means, NORMALS_WINDOWS["recent30"]
    return {**_national_extra_normals(), **weather_normals._station_normals()}, _tavg_normals(), weather_normals._period()


def _national_normals(days: list[dict], window: str = "wmo") -> dict | None:
    """전국 평균의 평년 — 62개 지점의 일 최고·최저·평균 평년의 평균(1991–2020은 캘린더 평년 표 60곳 + 보충 2곳)."""
    normals, all_means, period = _window_tables(window)
    tables = [normals[s] for s in NATIONAL_STATIONS if s in normals]
    if not tables:
        return None
    means = [all_means[s] for s in NATIONAL_STATIONS if s in normals and s in all_means]
    # 평년 평균은 최고·최저와 같은 지점이 다 있을 때만(일부 지점만의 평균이면 비교가 어긋난다)
    values = _normal_values(tables, means if len(means) == len(tables) else [], days)
    if not values:
        return None
    return {"station": f"전국 {len(tables)}개 지점 평균", "stn_id": "national", "station_count": len(tables), "period": period, "window": window, "values": values}


def _normals(source: str, station: str, meta: dict, sido: str, sigungu: str, days: list[dict], window: str = "wmo") -> dict | None:
    """평년 일 최고·최저·평균 — ASOS면 그 지점, 농업기상이면 시군구에 배정된 가까운 기상청 관측소. window로 평년 기간을 고른다."""
    if source == "national":
        return _national_normals(days, window)
    normals, means, period = _window_tables(window)
    if source == "asos":
        table = normals.get(station)
        info = {"station": meta["name"], "stn_id": station}
    else:
        entry = weather_normals._region_index().get((weather_normals._compact(sido), weather_normals._compact(sigungu)))
        table = normals.get(str(entry["stn_id"])) if entry else None
        info = {"station": entry["station_name"], "stn_id": str(entry["stn_id"])} if entry else {}
    if not table:
        return None
    mean = means.get(info["stn_id"])
    values = _normal_values([table], [mean] if mean else [], days)
    return {**info, "period": period, "window": window, "values": values} if values else None


def get_period(source: str, station: str, start: str, end: str, sido: str = "", sigungu: str = "", today: date | None = None, normals: str = "wmo") -> dict:
    begin, finish, meta = validate(source, station, start, end, today)
    if normals not in NORMALS_WINDOWS:
        raise PeriodError("평년 기간을 다시 골라 주세요.")
    if not weather_outlook._api_key():
        raise RuntimeError("DATA_GO_KR_API_KEY 없음")
    station_info = {"source": source, "id": station, "name": meta["name"]}
    if source == "national":
        # 지점·묶음별 캐시만 쓴다 — 평균은 매번 다시 내도 빠르다(일부 지점 실패가 하루 동안 굳지 않게)
        raw, used = _fetch_national(begin, finish)
        station_info["station_count"] = used
    else:
        key = (source, station, begin.isoformat(), finish.isoformat())
        raw = period_cache.get(key)
        if raw is None:
            raw = (_fetch_agri if source == "agri" else _fetch_asos)(station, begin, finish)
            period_cache.set(key, raw)
    days = _fill(raw, begin, finish)
    missing = {k: sum(1 for d in days if d[k] is None) for k in ("tavg", "tmax", "tmin", "rain")}
    if source == "asos":
        station_info.update({"lat": meta.get("lat"), "lon": meta.get("lon"), "height_m": meta.get("height_m")})
    return {
        "status": "ok",
        "source_label": SOURCE_LABEL[source],
        "station": station_info,
        "start": begin.isoformat(),
        "end": finish.isoformat(),
        "days": days,
        "missing": missing,
        "normals": _normals(source, station, meta, sido, sigungu, days, normals),
        # 고를 수 있는 평년 기간(자료 파일이 있는 것만) — 화면은 둘 이상일 때만 고르기 칸을 보인다
        "normals_windows": [w for w in NORMALS_WINDOWS if w == "wmo" or _recent30_normals()[0]],
    }
