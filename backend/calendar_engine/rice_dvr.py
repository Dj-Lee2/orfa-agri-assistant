"""벼 출수·수확 — 온도×일장 반응 누적(DVR) 모형. 팜두레 m3 적산온도(버그 수식) 대체.

근거
- 이현석 등 2019, 한작지 64(4) 「농가재배 주요 벼 품종들의 출수에 영향을 미치는 온도 반응과 한계일장」
  (농진청 PJ01248802). 인공기상실 3년 시험으로 18품종의 **한계일장**과 **화아분화 값**(출수 전 32일)을 구했다.
  하루 반응 = 온도요인 × 일장요인, 온도요인 = (T−10)/(29.2−10)(0~1 자름), 일장요인 = (한계일장−L)/(한계일장−12)
  (0~1 자름). 파종부터 누적해 화아분화 값에 닿는 날이 화아분화, 그 32일 뒤가 출수(논문 Table 6·8·9).
- 수확: 출수 후 일평균기온 누적 1,100~1,200℃(농사로 「벼 기계이앙재배」 벼베기 시기 — 중부 조생 50·중생 53·
  중만생 57일 전후). 기준온도 0(일평균 단순 합).
- 일장: 태양 중심이 지평선 아래 2.5°까지를 낮으로 셈. 2026-10 보정(최근 15년 평년, 품종해설서 2024 보통기 출수기
  중앙값 조생 7/30·중생 8/11·중만생 8/16 + 하이아미·대보·오대 개별값 7사례)에서 평균오차 0.0일·절대오차 3.7일
  (0.833°=일출·일몰 기준은 −8일, 시민박명 6°는 +29일). 팜두레 m3 수식은 같은 사례에서 출수가 약 2주 이르다.

쓰는 법: 심는 날(이앙) + 지점 위도 + 366일 기온 곡선(평년 또는 올해 모드 합성) + 품종(없으면 생태형 평균).
파종 = 이앙 −25일(parameters.yaml 과 같은 값)부터 누적한다. 품종 모수는 `rice_cultivars.json`(논문 Table 6, 32일 열).
"""

from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

T_BASE = 10.0  # 벼 생육 최저온도(논문)
T_CEIL = 29.2  # 18품종 한계온도 — 출수까지 일수가 최소가 되는 평균기온(논문 Fig.1 회귀)
L_OPT = 12.0  # 출수가 가장 빠른 일장(시간, 논문의 optimum photoperiod)
FBD_TO_HEADING_DAYS = 32  # 화아분화 → 출수(논문 결론 3)
HEADING_SPAN_BEFORE, HEADING_SPAN_AFTER = 3, 4  # 출수기 창: 출수(50%) −3 ~ +4일(출수 시작~완료 약 7일)
HARVEST_GDD = (1100.0, 1200.0)  # 출수 후 적산온도(농사로)
SOW_OFFSET_DAYS = 25  # 파종 = 이앙 −25일 (parameters.yaml rice doy_hyperparams 와 동일)
DAYLENGTH_SUN_ANGLE_DEG = 2.5  # 일장 정의: 태양 중심 고도 −2.5°까지 낮
DEFAULT_LATITUDE = 36.4  # 지점 위도를 모를 때(전국 곡선): 전국 대표 8지점 평균

_CULTIVARS_PATH = Path(__file__).parent / "rice_cultivars.json"

ECOTYPE_BY_KEY = {
    "earlyMatureRice": "early",
    "middleMatureRice": "mid",
    "middleLateMatureRice": "midlate",
}
RICE_KEYS = tuple(ECOTYPE_BY_KEY)


@lru_cache(maxsize=1)
def cultivar_table() -> dict:
    return json.loads(_CULTIVARS_PATH.read_text(encoding="utf-8"))


def _hm_to_hours(text: str) -> float:
    h, m = text.split(":")
    return int(h) + int(m) / 60


def cultivars_for(crop_key: str) -> list[dict]:
    """드롭다운용 — 생태형에 속한 품종(이름·한계일장·화아분화 값·해설서 출수기)."""
    eco = ECOTYPE_BY_KEY.get(crop_key)
    if eco is None:
        return []
    return [dict(c) for c in cultivar_table()["cultivars"] if c["ecotype"] == eco]


def resolve_cultivar(crop_key: str, name: str | None) -> dict:
    """품종 모수. name 이 없거나 모르면 생태형 평균(ecotype_defaults). 모르는 이름은 ValueError."""
    eco = ECOTYPE_BY_KEY[crop_key]
    table = cultivar_table()
    if name:
        for c in table["cultivars"]:
            if c["name"] == name.strip() and c["ecotype"] == eco:
                return {
                    "name": c["name"],
                    "ecotype": eco,
                    "critical_daylength_h": _hm_to_hours(c["critical_daylength"]),
                    "critical_daylength": c["critical_daylength"],
                    "fbd_value": c["fbd_value"] if c.get("fbd_value") is not None else table["ecotype_defaults"][eco]["fbd_value"],
                    "fbd_source": "cultivar" if c.get("fbd_value") is not None else "ecotype_mean",
                    "standard_heading": c.get("standard_heading"),
                }
        raise ValueError("이 생태형에 없는 품종입니다. 품종을 다시 골라 주세요.")
    d = table["ecotype_defaults"][eco]
    return {
        "name": None,
        "ecotype": eco,
        "critical_daylength_h": _hm_to_hours(d["critical_daylength"]),
        "critical_daylength": d["critical_daylength"],
        "fbd_value": d["fbd_value"],
        "fbd_source": "ecotype_mean",
        "standard_heading": None,
    }


def daylength_hours(lat_deg: float, doy: int, sun_angle_deg: float = DAYLENGTH_SUN_ANGLE_DEG) -> float:
    """달력일(윤년 기준 1..366)·위도 → 일장(시간). 태양 중심이 −sun_angle 까지를 낮으로 센다."""
    lat = math.radians(lat_deg)
    decl = math.radians(23.44) * math.sin(2 * math.pi * (284 + doy) / 365)
    cos_h = (math.sin(math.radians(-sun_angle_deg)) - math.sin(lat) * math.sin(decl)) / (
        math.cos(lat) * math.cos(decl)
    )
    cos_h = max(-1.0, min(1.0, cos_h))
    return 2 * math.degrees(math.acos(cos_h)) / 15


def daily_response(tmean: float, daylength_h: float, critical_daylength_h: float) -> float:
    """하루 출수 반응 = 온도요인 × 일장요인 (둘 다 0~1)."""
    tf = (tmean - T_BASE) / (T_CEIL - T_BASE)
    tf = max(0.0, min(1.0, tf))
    pf = (critical_daylength_h - daylength_h) / (critical_daylength_h - L_OPT)
    pf = max(0.0, min(1.0, pf))
    return tf * pf


def _cal_doy(doy: int) -> int:
    """엔진 달력(1..1098, 366일 반복) → 곡선 인덱스(1..366)."""
    return ((doy - 1) % 366) + 1


def compute_rice_dvr(
    transplant_doy: int,
    tmax_by_doy: dict[int, float],
    tmin_by_doy: dict[int, float],
    latitude: float,
    critical_daylength_h: float,
    fbd_value: float,
    max_days: int = 400,
) -> dict:
    """이앙 doy → 파종·화아분화·출수·수확 doy(엔진 달력, 해 넘기면 366+).

    tmax/tmin 은 달력일(1..366) → 값. 반환 doy 는 모두 int. 400일 안에 닿지 못하면 None.
    """
    sow = transplant_doy - SOW_OFFSET_DAYS
    acc = 0.0
    fbd_doy = None
    d = sow
    for _ in range(max_days):
        c = _cal_doy(d)
        tmean = (tmax_by_doy[c] + tmin_by_doy[c]) / 2
        acc += daily_response(tmean, daylength_hours(latitude, c), critical_daylength_h)
        if acc >= fbd_value:
            fbd_doy = d
            break
        d += 1
    if fbd_doy is None:
        return {"sow": sow, "transplant": transplant_doy, "fbd": None, "heading": None, "harvest": None}
    heading = fbd_doy + FBD_TO_HEADING_DAYS
    # 수확: 출수일 다음 날부터 일평균 누적 1100 → 시작, 1200 → 끝
    acc_t = 0.0
    h_start = h_end = None
    d = heading + 1
    for _ in range(max_days):
        c = _cal_doy(d)
        acc_t += (tmax_by_doy[c] + tmin_by_doy[c]) / 2
        if h_start is None and acc_t >= HARVEST_GDD[0]:
            h_start = d
        if acc_t >= HARVEST_GDD[1]:
            h_end = d
            break
        d += 1
    return {
        "sow": sow,
        "transplant": transplant_doy,
        "fbd": fbd_doy,
        "heading": heading,
        "heading_range": [heading - HEADING_SPAN_BEFORE, heading + HEADING_SPAN_AFTER],
        "harvest": [h_start, h_end] if h_start is not None and h_end is not None else None,
        "response_total": round(acc, 2),
    }
