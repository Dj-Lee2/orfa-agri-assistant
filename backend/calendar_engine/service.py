"""작기 캘린더 API 응답 조립 — docs/03 §6 스키마 구현.

엔진(engine.py)의 DOY 산출값을 받아 ISO 날짜·basis 태깅·meta 를 얹는다.
원칙(docs/03 §4): 모든 날짜에 "이 값이 무엇을 따라 움직이는가"(basis)를 붙인다.

- basis 판별(§6-3): gdd_hyperparams → "gdd", 단 값 0이고 산출 DOY가 요청
  start_doy 와 같으면 "input". doy_hyperparams → "offset", 단 참조(ref)가
  GDD 계산 마일스톤(출수·수확 등)이면 그 날짜는 기온을 따라 움직이므로 "gdd"
  (벼 수비 = 출수 −25일 이 유일 사례군. §2-1 화면·meta.counts 예시와 일치).
- 경고(warnings)는 응답에 절대 싣지 않는다 (HANDOFF §3 — 오작동 확인됨).
- 날짜 변환: date(시작연도,1,1) + (doy−1)일. 엔진 달력이 매년 366일 고정이라
  평년이 아닌 해에는 ±1일 어긋날 수 있다(HANDOFF H4 승인된 근사).
"""

import json
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

from backend.config import settings

from . import rice_dvr
from . import this_year as ty
from .engine import (
    CropModelByKey,
    CropModelsByCategory,
    WeatherData,
    get_default_crop_params,
    is_hyperparam_equal,
    load_weather_csv,
)

DATA_DIR = Path(__file__).parent / "data"
NORMALS_CSV = DATA_DIR / "normals_national.csv"
# 2단계 지점별 산출물(build_calendar_normals.py --source stations)
STATIONS_CSV = DATA_DIR / "normals_stations.csv"
STATIONS_META = DATA_DIR / "normals_stations_meta.json"
REGION_MAP = DATA_DIR / "region_station_map.json"

# ── 기온 자료 창(2026-10-04) ────────────────────────────────────────────────
# wmo30   = 1991–2020 고정 평년(위 DATA_DIR 바로 아래, 08-12·08-29 산출)
# recent15 = 최근 15년 이동 평년(DATA_DIR/recent15, build_calendar_recent_normals.py 가
#            매년 1월 재생성). 파일 이름은 같고 폴더만 다르다. 기본 창은 settings.calendar_normals,
#            요청마다 `normals=` 파라미터로 바꿔 두 창을 비교할 수 있다.
NORMALS_WINDOWS: dict[str, Path] = {
    "wmo30": DATA_DIR,
    "recent15": DATA_DIR / "recent15",
}
DEFAULT_WINDOW_FALLBACK = "wmo30"


def _window_dir(window: str) -> Path:
    return NORMALS_WINDOWS[window]


def window_available(window: str) -> bool:
    d = NORMALS_WINDOWS.get(window)
    return bool(d) and (d / "normals_national.csv").exists() and (d / "normals_meta.json").exists()


def default_window() -> str:
    """설정된 창. 산출물이 없으면 wmo30 으로(조용히 바뀌지 않게 meta.weather.window_fallback 에 표시)."""
    want = configured_window()
    if want in NORMALS_WINDOWS and window_available(want):
        return want
    return DEFAULT_WINDOW_FALLBACK


def resolve_window(requested: str | None) -> str:
    """요청 파라미터 → 창 이름. 모르는 값·산출물 없는 창은 ValueError(라우터가 400)."""
    if requested is None or not requested.strip():
        return default_window()
    name = requested.strip()
    if name not in NORMALS_WINDOWS:
        raise ValueError("기온 자료 창은 recent15 또는 wmo30 중 하나여야 합니다.")
    if not window_available(name):
        raise ValueError(f"기온 자료 창 {name} 의 산출물이 없습니다.")
    return name

# ── 계산 로직 판(2026-10-04 3단계) ──────────────────────────────────────────
# v1 = 팜두레 원본(평균법 m2·벼 m3 버그 수식, parameters.yaml, 골든 테스트 대상)
# v2 = 단일 사인법 + 벼 dvr(온도×일장 반응), parameters_v2.yaml. 기본은 settings.calendar_logic.
LOGIC_VERSIONS = ("v1", "v2")


def configured_logic() -> str:
    want = (getattr(settings, "calendar_logic", "") or "").strip() or "v2"
    return want if want in LOGIC_VERSIONS else "v2"


def resolve_logic(requested: str | None) -> str:
    if requested is None or not requested.strip():
        return configured_logic()
    name = requested.strip()
    if name not in LOGIC_VERSIONS:
        raise ValueError("logic 은 v1 또는 v2 중 하나여야 합니다.")
    return name


# region 미지정/킬스위치 시 문구(전국 곡선 사용). 지역이 조용히 폴백되는 게 아니라
# "반영 안 함"을 사용자가 알 수 있게 한다.
REGION_DISABLED_REASON = "지역 반영이 꺼져 있어 전국 대표 평년 곡선으로 계산합니다."

# 검증 미통과 작물 배너 (docs/03 §4-1(d) 3작물 + 실기상 교체 후 실측으로 확인된
# 벼 2품종 — 근거: calendar_engine/data/PROVENANCE.md 새니티 체크)
# 문구는 2026-08-13 오너 지시로 간결화 (docs/03 원문과 다름 — 핵심 경고만 유지)
VERIFICATION_BANNERS = {
    "sweetPotato": "계산 결과가 표준 재배력과 3~6주 차이 납니다. 수확 시기를 그대로 쓰지 마십시오.",
    "sesame": "계산 결과가 표준 재배력과 3~6주 차이 납니다. 수확 시기를 그대로 쓰지 마십시오.",
    "autumnCabbage": "계산 결과가 표준 재배력과 3~6주 차이 납니다. 수확 시기를 그대로 쓰지 마십시오.",
    "earlyMatureRice": "계산된 수확이 표준 재배력보다 2~3주 늦습니다. 수확 시기를 그대로 쓰지 마십시오.",
    "middleLateMatureRice": "계산된 수확이 표준 재배력보다 3~4주 늦습니다. 수확 시기를 그대로 쓰지 마십시오.",
}

HIDDEN_COMMON = [
    {
        "code": "warnings",
        "text": "저온·고온 경고와 벼 안전출수 판정은 오작동이 확인되어 호출하지 않았습니다. 경고가 없다는 것은 안전하다는 뜻이 아닙니다.",
    },
    {
        "code": "yield_pest",
        "text": "수량·병해충은 엔진에 강수·일사·일장·토양·수분·양분 변수가 없어 계산하지 않습니다.",
    },
    {
        "code": "start_validation",
        "text": "심는 날이 실제 재배에 성립하는 날짜인지는 검사하지 않습니다. 1월의 고추 정식처럼 성립하지 않는 날짜를 넣어도 일정이 그대로 계산됩니다.",
    },
]

HIDDEN_IRRIGATION = {
    "code": "irrigation_cycle",
    "text": "등숙기 간단관개 주기 값이 파라미터에 있으나 농학적 근거를 확인하지 못해 표시하지 않았습니다.",
}


@lru_cache(maxsize=4)
def _weather(window: str = "wmo30"):
    return load_weather_csv(_window_dir(window) / "normals_national.csv")


@lru_cache(maxsize=4)
def _raw_meta(window: str = "wmo30") -> dict:
    return json.loads((_window_dir(window) / "normals_meta.json").read_text(encoding="utf-8"))


def configured_window() -> str:
    return (settings.calendar_normals or "").strip() or "recent15"


def weather_meta(window: str | None = None) -> dict:
    window = window or default_window()
    raw = _raw_meta(window)
    meta = {
        "status": raw["status"],
        "label": raw["label"],
        "period": raw["period"],
        "source": raw["source"],
        "station": raw.get("station"),
        "resolution": raw["resolution"],
        "window": window,
        "built_at": raw.get("built_at"),
    }
    if default_window() != configured_window():
        # 설정된 창의 산출물이 없어 wmo30 으로 내려온 상태 — 조용히 넘어가지 않게 표시
        meta["window_fallback"] = True
    return meta


# ── 2단계: 지점별 곡선 · 지역→지점 해석 ───────────────────────────────────────
@lru_cache(maxsize=4)
def _station_curves(window: str = "wmo30") -> dict:
    """normals_stations.csv → {stn_id: WeatherData}. 지점별 366행 평년 곡선."""
    rows: dict[str, list] = {}
    with open(_window_dir(window) / "normals_stations.csv", "r", encoding="utf-8-sig", newline="") as f:
        header = f.readline().strip().split(",")
        col = {n: i for i, n in enumerate(header)}
        for line in f:
            line = line.strip()
            if not line:
                continue
            p = line.split(",")
            sid = p[col["stn_id"]]
            r = rows.setdefault(sid, [[], [], [], []])
            r[0].append(int(p[col["doy"]]))
            r[1].append(0)  # year=0 — 합성 평년(엔진 스키마 호환, 전국 곡선과 동일)
            r[2].append(float(p[col["tmax"]]))
            r[3].append(float(p[col["tmin"]]))
    lats = _station_latitudes(window)
    return {sid: WeatherData(r[0], r[1], r[2], r[3], latitude=lats.get(sid)) for sid, r in rows.items()}


@lru_cache(maxsize=4)
def _station_latitudes(window: str = "wmo30") -> dict[str, float]:
    """지점 위도(벼 dvr 일장용) — normals_stations_meta.json adopted[].lat, 없으면 공식 지점표."""
    out: dict[str, float] = {}
    try:
        for a in stations_meta(window).get("adopted", []):
            if a.get("lat") is not None:
                out[str(a["stn_id"])] = float(a["lat"])
    except (OSError, ValueError, KeyError):
        pass
    if not out:
        try:
            official = json.loads((DATA_DIR / "kma_asos_stations.json").read_text(encoding="utf-8"))["stations"]
            out = {sid: float(v["lat"]) for sid, v in official.items() if v.get("lat") is not None}
        except (OSError, ValueError, KeyError):
            pass
    return out


def _station_weather(stn_id: str, window: str = "wmo30") -> WeatherData:
    return _station_curves(window)[stn_id]


@lru_cache(maxsize=4)
def _region_map(window: str = "wmo30") -> dict:
    return json.loads((_window_dir(window) / "region_station_map.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=4)
def stations_meta(window: str = "wmo30") -> dict:
    return json.loads((_window_dir(window) / "normals_stations_meta.json").read_text(encoding="utf-8"))


def region_feature_enabled(window: str | None = None) -> bool:
    """킬스위치 + 산출물 존재. 하나라도 아니면 지역 반영 불가(전국 곡선 유지)."""
    d = _window_dir(window or default_window())
    return (
        bool(settings.calendar_region_enabled)
        and (d / "normals_stations.csv").exists()
        and (d / "region_station_map.json").exists()
    )


def _normalize_region_code(code: str) -> str:
    """읍면동·리 코드로 와도 시군구 단위로 올려 해석한다(BRIEF D2)."""
    code = (code or "").strip()
    if not (code.isdigit() and len(code) == 10):
        raise ValueError("지역 코드 형식이 올바르지 않습니다. 시군구를 다시 선택해 주세요.")
    if code[5:10] == "00000":  # 이미 시군구-레벨
        return code
    return code[:5] + "00000"


def resolve_region(code: str, window: str | None = None) -> dict:
    """법정동코드 → 배정 지점 정보. 알 수 없으면 ValueError(라우터가 400으로 변환).

    창(window)마다 채택 지점이 달라 배정표도 창별로 읽는다(recent15 는 신설 지점이 더 많다).
    """
    rmap = _region_map(window or default_window())
    norm = _normalize_region_code(code)
    entry = rmap.get(norm)
    if entry is None:
        # 다구 시 bare 코드 등 정규화가 빗나간 경우 시-프리픽스(code[:4])로 재시도
        cand = [k for k in rmap if k[:4] == norm[:4]]
        if cand:
            entry = rmap[cand[0]]
    if entry is None:
        raise ValueError("알 수 없는 지역입니다. 시군구를 다시 선택해 주세요.")
    return {
        "code": code.strip(),
        "stn_id": entry["stn_id"],
        "station_name": entry["station_name"],
        "distance_km": entry["distance_km"],
        "sido": entry["sido"],
        "sigungu": entry["sigungu"],
        # 시군구 격자(기상청 nx,ny) — 올해 모드 예보 조회용. 응답 meta.region 에는 싣지 않는다.
        "nx": entry.get("nx"),
        "ny": entry.get("ny"),
    }


def station_weather_meta(station_name: str, stn_id: str, distance_km, window: str | None = None) -> dict:
    window = window or default_window()
    smeta = stations_meta(window)
    period = str(smeta.get("period") or "1991-2020")
    years = int(smeta.get("years") or 30)
    if window == "wmo30":
        label = f"{station_name} 관측소 30년 평년(1991–2020)"
        source = "기상청 지상관측(ASOS) 지점 30년 평년"
    else:
        a, b = period.split("-")
        label = f"{station_name} 관측소 최근 {years}년 평년({a}–{b})"
        source = f"기상청 지상관측(ASOS) 지점 최근 {years}년 평년"
    meta = {
        "status": "normals_station",
        "label": label,
        "period": period,
        "source": source,
        "station": {"stn_id": stn_id, "name": station_name, "distance_km": distance_km},
        "resolution": "기상청 관측소 지점",
        "window": window,
        "built_at": smeta.get("built_at"),
    }
    if default_window() != configured_window():
        meta["window_fallback"] = True
    return meta


def _start_label(model_cls, params) -> str:
    for param in params["gdd_hyperparams"]:
        if not isinstance(param["value"], list) and param["value"] == 0:
            return param["name"]
    return "심는 날"


@lru_cache(maxsize=2)
def list_crops(logic: str = "v1") -> tuple:
    """드롭다운 순서(원본 CropModelsByCategory) 그대로의 17작물 목록. v2 벼는 품종 목록을 함께 준다."""
    crops = []
    for category, groups in CropModelsByCategory.items():
        for group_name, models in groups.items():
            for model_cls in models:
                params = get_default_crop_params(model_cls.key, logic)
                item = {
                    "key": model_cls.key,
                    "name": model_cls.name,
                    "category": category,
                    "group": group_name,
                    "start_label": _start_label(model_cls, params),
                    "color": model_cls.color,
                }
                if logic == "v2" and model_cls.key in rice_dvr.RICE_KEYS:
                    item["cultivars"] = [
                        {
                            "name": c["name"],
                            "critical_daylength": c["critical_daylength"],
                            "standard_heading": c.get("standard_heading"),
                        }
                        for c in rice_dvr.cultivars_for(model_cls.key)
                    ]
                crops.append(item)
    return tuple(json.dumps(c, ensure_ascii=False) for c in crops)


def list_crops_payload(logic: str | None = None) -> list[dict]:
    return [json.loads(c) for c in list_crops(logic or configured_logic())]


def _first_priority_info(model) -> tuple[dict, dict]:
    """first_priority 마일스톤별 basis('input'|'gdd'|'offset')와 한글명."""
    fp_basis: dict[str, str] = {}
    fp_names: dict[str, str] = {}
    for fp in model.first_priority_hyperparams:
        fp_names[fp["type"]] = fp.get("name", fp["type"])
        if fp["method"] == "GDD":
            match = next(
                p for p in model.gdd_hyperparams if is_hyperparam_equal(p, fp)
            )
            is_input = not isinstance(match["value"], list) and match["value"] == 0
            fp_basis[fp["type"]] = "input" if is_input else "gdd"
        else:  # DOY — 참조 사슬을 따라 전파
            match = next(
                p
                for p in model.doy_hyperparams
                if not isinstance(p, list) and is_hyperparam_equal(p, fp)
            )
            fp_basis[fp["type"]] = (
                "gdd"
                if any(fp_basis.get(r) == "gdd" for r in match["ref"])
                else "offset"
            )
    return fp_basis, fp_names


def _gdd_param_basis(model, param, computed_doy) -> str:
    if not isinstance(param["value"], list) and param["value"] == 0:
        doy = computed_doy if not isinstance(computed_doy, list) else computed_doy[0]
        if doy == model.start_doy:
            return "input"
    return "gdd"


def _gdd_detail(param, basis, model=None) -> str:
    if basis == "input":
        return "내가 정한 날"
    if model is not None and getattr(model, "gdd_method", None) == "dvr":
        if param.get("type") == "heading":
            return "온도×일장 반응 누적이 품종 화아분화 값에 닿은 날 + 32일"
        if param.get("type") == "harvest":
            return "출수 후 일평균기온 누적 1,100~1,200℃"
    value = param["value"]
    if isinstance(value, list):
        return f"적산온도 {value[0]}~{value[1]}℃ 도달"
    return f"적산온도 {value}℃ 도달"


def _doy_detail(param, fp_names) -> str:
    """원본 profiler 표기 그대로: '이앙 25일 전', '출수 시작 25일 전 ~ …'."""
    refs = param["ref"]
    vals = param["value"]
    idxs = param.get("index", [None] * len(refs))
    parts = []
    for ref, idx, val in zip(refs, idxs, vals):
        prefix = fp_names.get(ref, ref)
        suffix = " 시작" if idx == 0 else (" 종료" if idx == 1 else "")
        if val == 0:
            parts.append(f"{prefix}")
        else:
            postfix = "전" if val < 0 else "후"
            parts.append(f"{prefix}{suffix} {abs(val)}일 {postfix}")
    return " ~ ".join(parts)


def compute_schedule(
    crop_key: str,
    start_doy: int,
    stn_id: str | None = None,
    window: str | None = None,
    logic: str | None = None,
    cultivar: str | None = None,
) -> dict:
    return _compute_schedule_cached(
        crop_key, start_doy, stn_id, window or default_window(), logic or configured_logic(), cultivar or None
    )


@lru_cache(maxsize=4096)
def _compute_schedule_cached(crop_key: str, start_doy: int, stn_id, window: str, logic: str, cultivar) -> dict:
    """DOY 수준 산출 묶음(평년 곡선). 날짜 문자열은 연도 의존이라 여기서 만들지 않는다.

    stn_id 가 있으면 그 지점 곡선, 없으면 전국 곡선을 쓴다(region 미지정 하위호환).
    캐시 키 = (crop, start, 지점, 기온 창, 로직 판, 벼 품종).
    """
    return compute_schedule_with_weather(
        crop_key,
        start_doy,
        _station_weather(stn_id, window) if stn_id else _weather(window),
        logic=logic,
        cultivar=cultivar,
    )


def compute_schedule_with_weather(
    crop_key: str,
    start_doy: int,
    weather: WeatherData,
    logic: str | None = None,
    cultivar: str | None = None,
) -> dict:
    """임의의 366행 기온(WeatherData)으로 DOY 산출 묶음을 만든다 — 평년 경로와 올해 모드가 공유.

    캐시하지 않는다(올해 모드 곡선은 날마다·지역마다 다르다). logic v1 = 원본 파라미터·수식,
    v2 = parameters_v2(사인법·벼 dvr). cultivar 는 v2 벼에서만 쓴다(없으면 생태형 평균).
    """
    logic = logic or configured_logic()
    model_cls = CropModelByKey[crop_key]
    params = get_default_crop_params(crop_key, logic)
    model = model_cls()
    model.set_parameters(params)
    cultivar_info = None
    if logic == "v2" and crop_key in rice_dvr.RICE_KEYS:
        cultivar_info = rice_dvr.resolve_cultivar(crop_key, cultivar)
        model.set_cultivar(cultivar_info)
    model.set_weather_data(weather)
    model.set_start_doy(start_doy)

    fp_basis, fp_names = _first_priority_info(model)
    ref = model.calculate_first_priority_params()

    schedules = []
    for param in model.gdd_hyperparams:
        if "schedules" not in param["expose_to"]:
            continue
        event = model.calculate_gdd_hyperparam(param)
        basis = _gdd_param_basis(model, param, event["doy"])
        schedules.append(
            {
                "type": event["type"],
                "name": event["name"],
                "ranged": event["ranged"],
                "doy": event["doy"],
                "text": event["text"],
                "basis": basis,
                "basis_detail": _gdd_detail(param, basis, model),
            }
        )
    for param in model.parse_params(model.doy_hyperparams):
        if "schedules" not in param["expose_to"]:
            continue
        event = model.calculate_doy_hyperparam(param, ref)
        basis = (
            "gdd"
            if any(fp_basis.get(r) == "gdd" for r in param["ref"])
            else "offset"
        )
        schedules.append(
            {
                "type": event["type"],
                "name": event["name"],
                "ranged": event["ranged"],
                "doy": event["doy"],
                "text": event["text"],
                "basis": basis,
                "basis_detail": _doy_detail(param, fp_names),
            }
        )

    # 생육단계: growth_range + events 전용 항목(schedules 에도 나가는 항목 제외
    # — §2-1 화면 정의. 마늘처럼 events 전용 항목이 없는 작물은 프론트가 섹션 비노출)
    events = [
        {
            "type": "growth_range",
            "name": "재배기간",
            "ranged": True,
            "doy": [model.start_doy, model.end_doy],
            "basis": "gdd",
            "basis_detail": "",
            "text": "",
        }
    ]
    for param in model.gdd_hyperparams:
        expose = param["expose_to"]
        if "events" not in expose or "schedules" in expose:
            continue
        event = model.calculate_gdd_hyperparam(param)
        basis = _gdd_param_basis(model, param, event["doy"])
        events.append(
            {
                "type": event["type"],
                "name": event["name"],
                "ranged": event["ranged"],
                "doy": event["doy"],
                "text": event["text"],
                "basis": basis,
                "basis_detail": _gdd_detail(param, basis, model),
            }
        )
    for param in model.parse_params(model.doy_hyperparams):
        expose = param["expose_to"]
        if "events" not in expose or "schedules" in expose:
            continue
        event = model.calculate_doy_hyperparam(param, ref)
        basis = (
            "gdd"
            if any(fp_basis.get(r) == "gdd" for r in param["ref"])
            else "offset"
        )
        events.append(
            {
                "type": event["type"],
                "name": event["name"],
                "ranged": event["ranged"],
                "doy": event["doy"],
                "text": event["text"],
                "basis": basis,
                "basis_detail": _doy_detail(param, fp_names),
            }
        )

    # 벼 물관리 단계 (9단계 요약 — 간단관개 교대 패턴은 §6-4에 따라 미노출)
    water_stages = []
    if hasattr(model, "doy_hyperparams"):
        stage_no = 0
        for param in model.doy_hyperparams:
            if isinstance(param, list) or "water_level" not in param.get(
                "expose_to", []
            ):
                continue
            stage_no += 1
            doys = model.calculate_doy_hyperparam(param, ref)["doy"]
            basis = (
                "gdd"
                if any(fp_basis.get(r) == "gdd" for r in param["ref"])
                else "offset"
            )
            water_stages.append(
                {
                    "stage": stage_no,
                    "name": param["name"],
                    "doy": doys,
                    "depth_cm": param["water_level"][0],
                    "basis": basis,
                    "basis_detail": _doy_detail(param, fp_names),
                }
            )

    counts = {
        "total": len(schedules),
        "gdd": sum(1 for s in schedules if s["basis"] == "gdd"),
        "offset": sum(1 for s in schedules if s["basis"] == "offset"),
        "input": sum(1 for s in schedules if s["basis"] == "input"),
    }

    season_end_doy = model.end_doy
    for s in schedules:
        end = s["doy"][1] if isinstance(s["doy"], list) else s["doy"]
        season_end_doy = max(season_end_doy, end)

    growth_rule_ref = model.growth_gdd_rule.get("ref")
    growth_param = next(
        (
            p
            for p in model.gdd_hyperparams
            if p["type"].split("_")[0] == str(growth_rule_ref).split("_")[0]
        ),
        None,
    )

    notices = []
    if len(schedules) == 2:
        names = "·".join(s["name"] for s in schedules)
        notices.append(
            {
                "code": "sparse_schedules",
                "text": f"계산되는 작업은 2건({names})입니다. 추비·관리 일정은 포함되지 않습니다.",
            }
        )
    if water_stages:
        flat_names = {"배동받이때(유수형성기)", "출수기", "등숙기"}
        flat = [w for w in water_stages if w["name"] in flat_names]
        if len(flat) == 3 and len({w["depth_cm"] for w in flat}) == 1:
            depth = flat[0]["depth_cm"]
            notices.append(
                {
                    "code": "water_level_equal_depth",
                    "text": f"배동받이때·출수기·등숙기는 파라미터상 수심이 모두 {depth:g}cm로 같습니다. 단계 이름만 다릅니다.",
                }
            )

    hidden = [dict(h) for h in HIDDEN_COMMON]
    if water_stages:
        hidden.insert(2, dict(HIDDEN_IRRIGATION))

    return {
        "crop_key": crop_key,
        "crop_name": model.name,
        "crop_color": model.attribute.get("color"),
        "start_label": _start_label(model_cls, params),
        "start_doy": model.start_doy,
        "end_doy": model.end_doy,
        "season_end_doy": season_end_doy,
        "counts": counts,
        "engine": {
            "base_temperature": model.base_temperature,
            # dvr(벼 v2)는 적산온도 목표가 아니라 반응 누적이라 growth_gdd 를 비운다(원본 참고값 노출 방지)
            "growth_gdd": (growth_param["value"] if growth_param else None) if model.gdd_method != "dvr" else None,
            "gdd_method": model.gdd_method,
            "upper_limit": model.max_dev_temperature,
            "logic": logic,
        },
        "cultivar": (
            {
                "name": cultivar_info["name"],
                "ecotype": cultivar_info["ecotype"],
                "critical_daylength": cultivar_info["critical_daylength"],
                "fbd_value": cultivar_info["fbd_value"],
                "fbd_source": cultivar_info["fbd_source"],
                "standard_heading": cultivar_info.get("standard_heading"),
            }
            if cultivar_info
            else None
        ),
        "schedules": schedules,
        "events": events,
        "water_stages": water_stages,
        "notices": notices,
        "hidden": hidden,
    }


def _doy_to_date(start_year: int, doy) -> tuple[str, int]:
    d = date(start_year, 1, 1) + timedelta(days=int(doy) - 1)
    return d.isoformat(), d.year - start_year


def this_year_bundle(
    crop_key: str,
    start_date: date,
    stn_id: str | None,
    region: dict | None,
    window: str,
    today: date | None = None,
    logic: str | None = None,
    cultivar: str | None = None,
) -> tuple[dict, ty.Segments, dict]:
    """올해 모드: 평년 곡선 위에 실측(어제까지)·예보(열흘)를 덮어 엔진을 돌린다.

    반환 (bundle, segments, this_year_meta). 실측·예보 자료가 하나도 없어도 엔진은 평년으로
    돌고 meta 에 '없음·이유'가 남는다(조용한 폴백 금지 — 화면이 그대로 보여 준다).
    """
    today = today or date.today()
    base_weather = _station_weather(stn_id, window) if stn_id else _weather(window)
    base = ty.curve_from_weather(base_weather)
    obs_dir = ty.obs_dir_from_settings(settings)
    window_end = start_date + timedelta(days=ty.SEASON_WINDOW_DAYS)
    obs_end = min(today - timedelta(days=1), window_end)
    observed: dict = {}
    obs_reason = None
    if stn_id:
        observed = ty.observed_for(obs_dir, [stn_id], start_date, obs_end) if obs_end >= start_date else {}
    else:
        national_ids = [s["stn_id"] for s in _raw_meta(window).get("stations", [])]
        observed = (
            ty.observed_for(obs_dir, national_ids, start_date, obs_end)
            if national_ids and obs_end >= start_date
            else {}
        )
    if not observed and obs_end >= start_date and not (obs_dir / "index.json").exists():
        obs_reason = "실측 자료가 아직 수집되지 않았습니다"
    forecast: dict = {}
    fc_detail: dict = {"reason": "지역을 고르면 예보를 이어 붙입니다"}
    if region is not None:
        forecast, fc_detail = ty.forecast_for(region, today)
    weather, seg = ty.build_composite(base, start_date, today, observed, forecast, obs_reason)
    seg.forecast_detail = fc_detail
    weather.latitude = base_weather.latitude  # 합성 곡선도 지점 위도를 잇는다(벼 dvr 일장)
    bundle = compute_schedule_with_weather(
        crop_key, start_date.timetuple().tm_yday, weather, logic=logic, cultivar=cultivar
    )
    index = ty.observed_index(obs_dir)
    meta = {
        "enabled": True,
        **seg.payload(),
        "observed_updated_at": (index or {}).get("updated_at"),
    }
    return bundle, seg, meta


def this_year_status() -> dict:
    """올해 모드 자료 현황(/crops 용): 실측 저장소 index.json 의 수집 시각·지점 수."""
    obs_dir = ty.obs_dir_from_settings(settings)
    index = ty.observed_index(obs_dir)
    if not index:
        return {"enabled": True, "observed_available": False}
    through = index.get("through") or {}
    return {
        "enabled": True,
        "observed_available": bool(through),
        "observed_updated_at": index.get("updated_at"),
        "observed_station_count": len(through),
        "observed_latest": max(through.values()) if through else None,
    }


def build_schedule_response(
    crop_key: str,
    start_date: date,
    stn_id: str | None = None,
    region: dict | None = None,
    window: str | None = None,
    this_year: bool = False,
    today: date | None = None,
    logic: str | None = None,
    cultivar: str | None = None,
) -> dict:
    """스키마 §6-2 응답 전체 조립. 라우터 가드(§6-5)는 start_doy 비교로 수행.

    region 미지정 → 전국 곡선(status=normals_national, 하위호환).
    region 지정 → 해당 지점 곡선(status=normals_station) + meta.weather.station·meta.region.
    window → 기온 자료 창(recent15|wmo30). None 이면 설정 기본값.
    this_year → 올해 모드(실측+예보+평년). meta.this_year 와 ● 항목의 source 가 붙는다.
    """
    window = window or default_window()
    start_doy = start_date.timetuple().tm_yday
    segments: ty.Segments | None = None
    this_year_meta: dict | None = None
    logic = logic or configured_logic()
    if this_year:
        bundle, segments, this_year_meta = this_year_bundle(
            crop_key, start_date, stn_id, region, window, today, logic=logic, cultivar=cultivar
        )
    else:
        bundle = compute_schedule(crop_key, start_doy, stn_id, window, logic, cultivar)
    year = start_date.year

    def render_item(item: dict) -> dict:
        doy = item["doy"]
        if isinstance(doy, list):
            date_str, year_offset = _doy_to_date(year, doy[0])
            date_end, _ = _doy_to_date(year, doy[1])
        else:
            date_str, year_offset = _doy_to_date(year, doy)
            date_end = None
        out = {
            "type": item["type"],
            "name": item["name"],
            "ranged": item["ranged"],
            "doy_raw": doy if isinstance(doy, list) else [doy],
            "date": date_str,
            "date_end": date_end,
            "year_offset": year_offset,
            "basis": item["basis"],
            "basis_detail": item["basis_detail"],
            "text": item["text"],
        }
        if segments is not None and item["basis"] == "gdd":
            # ● 항목: 그 날짜(범위면 끝 날짜)까지 쌓인 기온이 어느 구간까지 실측·예보였나
            end_iso = date_end or date_str
            out["source"] = segments.classify(date.fromisoformat(end_iso))
        return out

    season_end_date, _ = _doy_to_date(year, bundle["season_end_doy"])

    water_level = []
    for stage in bundle["water_stages"]:
        d0, year_offset = _doy_to_date(year, stage["doy"][0])
        d1, _ = _doy_to_date(year, stage["doy"][1])
        row = {
            "stage": stage["stage"],
            "name": stage["name"],
            "date": d0,
            "date_end": d1,
            "year_offset": year_offset,
            "depth_cm": stage["depth_cm"],
            "basis": stage["basis"],
            "basis_detail": stage["basis_detail"],
        }
        if segments is not None and stage["basis"] == "gdd":
            row["source"] = segments.classify(date.fromisoformat(d1))
        water_level.append(row)

    if region is not None:
        weather = station_weather_meta(
            region["station_name"], region["stn_id"], region["distance_km"], window
        )
        region_meta = {
            "enabled": True,
            "applied": True,
            "code": region["code"],
            "sido": region["sido"],
            "sigungu": region["sigungu"],
            "station_name": region["station_name"],
            "distance_km": region["distance_km"],
        }
    else:
        weather = weather_meta(window)
        if region_feature_enabled(window):
            region_meta = {"enabled": True, "applied": False}
        else:
            region_meta = {"enabled": False, "applied": False, "reason": REGION_DISABLED_REASON}

    meta = {
        "crop_key": bundle["crop_key"],
        "crop_name": bundle["crop_name"],
        "crop_color": bundle["crop_color"],
        "start_date": start_date.isoformat(),
        "start_label": bundle["start_label"],
        "season_end_date": season_end_date,
        "counts": bundle["counts"],
        "weather": weather,
        "region": region_meta,
        "engine": bundle["engine"],
        "logic": logic,
    }
    if bundle.get("cultivar"):
        meta["cultivar"] = bundle["cultivar"]
    # 검증 미통과 배너는 v1(원본 수식·파라미터)에서 실측된 편차다. v2 는 벼 dvr·사인법 재보정으로
    # 수식이 달라졌으므로 벼 2품종 배너는 걷고, 고구마·참깨·가을배추(목표값 자체의 문제)는 유지한다.
    if crop_key in VERIFICATION_BANNERS and not (logic == "v2" and crop_key in rice_dvr.RICE_KEYS):
        meta["verification"] = {
            "status": "gap_confirmed",
            "text": VERIFICATION_BANNERS[crop_key],
        }
    if this_year_meta is not None:
        meta["this_year"] = this_year_meta

    return {
        "meta": meta,
        "schedules": [render_item(s) for s in bundle["schedules"]],
        "events": [render_item(e) for e in bundle["events"]],
        "water_level": water_level,
        "hidden": bundle["hidden"],
        "notices": bundle["notices"],
    }
