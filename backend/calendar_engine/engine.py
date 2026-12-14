"""Farmdure GDD 생물계절 엔진 — 순수 파이썬 이식본.

원본: farmdurecore(2023-07-18, polars 0.18.0) crops/base.py + crops/* + utils.
이식 원칙(인계서 HANDOFF.md D1): 계산 로직을 **버그까지 그대로** 재현한다.
- m3 GDD 수식의 tmax 이중 사용(HANDOFF B3)은 고치지 않는다.
  파라미터(parameters.yaml)가 이 수식에 맞춰 튜닝돼 있고, 수식·파라미터 수정은
  연구팀 승인 사항이다.
- 벼 안전출수 판정의 행 순서 의존(H5), 월동작물 경고의 doy 366 절단(H1),
  경고 임계값 문제(H2)도 그대로 둔다. 경고(warnings)는 엔진 내부에서만 계산하며
  API 응답에는 싣지 않는다.
- 허용된 수정 2건(인계서 0단계 체크리스트): 벼 water_level 항목에 'name' 키 추가,
  sorted_ret 루프 밖 초기화(노출 항목 0건 시 UnboundLocalError 방지).

검증: tests/test_calendar_engine_golden.py 가 원본 polars 엔진 산출값
(tests/fixtures/farmdure/golden_baseline.json, sample.csv 기상)과 17작물
schedules/warnings/events 완전 일치를 강제한다.

2026-10 확장(원본 경로는 그대로, 새 파라미터 판 parameters_v2.yaml 에서만 쓴다):
- gdd_method "sine": 단일 사인법(Allen 1976, 수평 절단) — 일 최고·최저로 하루 적산을 추정. 평균법(m2)은
  저온기에 과소(Roltsch et al. 1999). 목표값은 build_calendar_params_v2.py 가 재보정한다.
- gdd_method "dvr"(벼): 적산온도 대신 온도×일장 반응 누적(rice_dvr.py, 이현석 등 2019)으로 출수를,
  출수 후 적산온도 1,100~1,200℃로 수확을 잡는다. RiceModel 이 처리한다.
- WeatherData.latitude: 일장 계산용 지점 위도(없으면 rice_dvr.DEFAULT_LATITUDE).
"""

from collections import OrderedDict
from functools import lru_cache
from pathlib import Path

import yaml

DOY_MINIMA = 1
DOY_MAXIMA = 366 * 2

_PARAMETERS_PATH = Path(__file__).parent / "parameters.yaml"
_PARAMETERS_V2_PATH = Path(__file__).parent / "parameters_v2.yaml"


@lru_cache(maxsize=1)
def _load_all_crop_params() -> dict:
    # 원본 helper.get_default_crop_params 는 호출마다 재파싱(실행시간의 66%)했다.
    # 프로세스 1회 파싱으로 대체(HANDOFF 0단계). 값은 어디서도 수정하지 않는다.
    with open(_PARAMETERS_PATH, "r", encoding="utf-8") as f:
        return yaml.load(f, Loader=yaml.FullLoader)


@lru_cache(maxsize=1)
def _load_all_crop_params_v2() -> dict:
    """2026-10 파라미터 판: 사인법 재보정 목표값 + 벼 dvr. build_calendar_params_v2.py 가 만든다."""
    with open(_PARAMETERS_V2_PATH, "r", encoding="utf-8") as f:
        return yaml.load(f, Loader=yaml.FullLoader)


def get_default_crop_params(crop_key: str, version: str = "v1") -> dict:
    """작물 파라미터. version "v1" = 원본(팜두레, 골든 테스트 대상), "v2" = 2026-10 판."""
    if version == "v2":
        return _load_all_crop_params_v2()[crop_key]
    return _load_all_crop_params()[crop_key]


def is_hyperparam_equal(hyperparam1, hyperparam2):
    type1 = hyperparam1["type"]
    type2 = hyperparam2["type"]
    name1 = hyperparam1.get("name", "")
    name2 = hyperparam2.get("name", "")
    return type1 == type2 and name1 == name2


class WeatherData:
    """일별 기상 자료 — 원본의 LazyFrame 대체.

    rows: (doy, year, tmax, tmin) 튜플을 **파일 등장 순서 그대로** 보존한다.
    벼 안전출수 판정(H5)이 행 순서에 의존하므로 순서 보존이 회귀 재현의 전제다.
    """

    __slots__ = ("doys", "years", "tmaxs", "tmins", "n_unique_years", "latitude")

    def __init__(self, doys, years, tmaxs, tmins, latitude=None):
        self.doys = doys
        self.years = years
        self.tmaxs = tmaxs
        self.tmins = tmins
        self.n_unique_years = len(set(years))
        self.latitude = latitude  # 지점 위도(도). 벼 dvr 일장 계산용. None 이면 전국 대표값.


def load_weather_csv(csv_path) -> WeatherData:
    """원본 utils/weather.get_weather_lf + verify_weather_lf 대응.

    sample.csv 에는 UTF-8 BOM 이 있다 → utf-8-sig 필수(HANDOFF §4 주의).
    """
    doys, years, tmaxs, tmins = [], [], [], []
    with open(csv_path, "r", encoding="utf-8-sig", newline="") as f:
        header = f.readline().strip().split(",")
        col = {name: i for i, name in enumerate(header)}
        if "tmax" not in col or "tmin" not in col:
            raise ValueError("Incomplete weather data given: tmax or tmin is missing")
        for line in f:
            line = line.strip()
            if not line:
                continue
            parts = line.split(",")
            try:
                doys.append(int(parts[col["doy"]]))
                years.append(int(parts[col["year"]]))
                tmaxs.append(float(parts[col["tmax"]]))
                tmins.append(float(parts[col["tmin"]]))
            except (ValueError, IndexError):
                raise ValueError(
                    "Incomplete weather data given: missing value in tmax or tmin"
                ) from None
    if not doys:
        raise ValueError("Incomplete weather data given: missing value in tmax or tmin")
    return WeatherData(doys, years, tmaxs, tmins)


def single_sine_degree_day(tmin: float, tmax: float, t_b: float, t_u: float) -> float:
    """단일 사인법 하루 적산(Allen 1976; UC IPM·USPEST 표준). 상한은 수평 절단.

    하루 기온을 최저·최고 사이 사인 곡선으로 보고 기준온도 t_b 위, 상한 t_u 아래 면적을 적분한다.
    tmax ≤ t_b 면 0, tmin ≥ t_u 면 t_u − t_b.
    """
    import math

    if tmax <= t_b:
        return 0.0
    if tmin >= t_u:
        return t_u - t_b
    m = (tmax + tmin) / 2
    w = (tmax - tmin) / 2

    def above(t: float) -> float:  # 사인 곡선이 t 위에 쌓는 일평균 초과량
        if tmin >= t:
            return m - t
        if tmax <= t or w <= 0:
            return 0.0
        th = math.asin(max(-1.0, min(1.0, (t - m) / w)))
        return ((m - t) * (math.pi / 2 - th) + w * math.cos(th)) / math.pi

    return above(t_b) - above(t_u)


class EngineRangeError(ValueError):
    """이 심는 날·기온으로는 마일스톤에 닿지 못한다(벼 dvr 전용). 라우터가 400 으로 바꾼다."""


class BaseCropModel:
    base_temperature = 0
    develop_range = [33, 43]  # 원본의 미참조 상수 — 형태 보존
    allow_multiple_cropping = False
    max_dev_temperature = 99

    def __init__(self, id: str = None):
        self.id = id
        self.weather = None
        self.min_start_doy = 0
        self.max_start_doy = 366
        # gdd_weather 컬럼 배열(366×3 이어붙임). doy i+1 ↔ 인덱스 i.
        self._gdd_cols = None

    def set_parameters(self, parameters):
        self.base_temperature = 0
        self.max_dev_temperature = 99
        self.gdd_hyperparams = []
        self.doy_hyperparams = []
        self.first_priority_hyperparams = []
        self.warning_hyperparams = []

        for k, v in parameters.items():
            if hasattr(self, k) and isinstance(getattr(self, k), list):
                inherited_v = getattr(self, k)
                setattr(self, k, inherited_v + v)
            else:
                setattr(self, k, v)

    def set_weather_data(self, weather: WeatherData):
        self.weather = weather
        self._gdd_cols = self._build_gdd_weather()

    def _build_gdd_weather(self):
        """원본 get_gdd_weather_df 재현.

        groupby('doy') 평균(그룹 내 합산은 파일 등장 순서) → GDD 수식 →
        366일 곡선을 3회 이어붙여 doy 1~1098 배열 생성.
        """
        if self.weather is None:
            raise ValueError("weather data not prepared.")

        w = self.weather
        # doy별 (합, 개수) — 파일 순서대로 누적해 polars groupby-mean 과 동일한 순서로 합산
        sums_max: dict[int, float] = {}
        sums_min: dict[int, float] = {}
        counts: dict[int, int] = {}
        for doy, tmax, tmin in zip(w.doys, w.tmaxs, w.tmins):
            if doy in counts:
                sums_max[doy] += tmax
                sums_min[doy] += tmin
                counts[doy] += 1
            else:
                sums_max[doy] = tmax
                sums_min[doy] = tmin
                counts[doy] = 1

        doy_keys = sorted(counts)
        mean_tmax = {d: sums_max[d] / counts[d] for d in doy_keys}
        mean_tmin = {d: sums_min[d] / counts[d] for d in doy_keys}

        gdd_method = self.gdd_method
        t_b = self.base_temperature

        tmins, tmaxs, tavgs, devs = [], [], [], []
        has_tavg = gdd_method in ("m1", "m2")

        if gdd_method == "m1":
            for d in doy_keys:
                tmax = mean_tmax[d]
                tmin = mean_tmin[d]
                tavg = (tmax + tmin) / 2
                dev = tavg - t_b
                if dev < 0:
                    dev = 0
                tmins.append(tmin)
                tmaxs.append(tmax)
                tavgs.append(tavg)
                devs.append(dev)

        elif gdd_method == "m2":
            t_u = self.max_dev_temperature
            for d in doy_keys:
                tmax = mean_tmax[d]
                tmin = mean_tmin[d]
                tavg = (tmax + tmin) / 2
                clipped = tavg
                if clipped < t_b:
                    clipped = t_b
                if clipped > t_u:
                    clipped = t_u
                tmins.append(tmin)
                tmaxs.append(tmax)
                tavgs.append(tavg)
                devs.append(clipped - t_b)

        elif gdd_method == "m3":
            # 원본 그대로: t_m 과 t_n 이 둘 다 tmax 파생(HANDOFF B3, 수정 금지)
            t_u = self.max_dev_temperature
            for d in doy_keys:
                tmax = mean_tmax[d]
                tmin = mean_tmin[d]
                tavg = (tmax + tmin) / 2
                t_m = tmax if tmax < t_u else t_u
                t_n = t_m if t_m > t_b else t_b
                if tavg < t_b:
                    pre = t_b
                elif tavg > t_u:
                    pre = t_u
                else:
                    pre = (t_m + t_n) / 2
                tmins.append(tmin)
                tmaxs.append(tmax)
                devs.append(pre - t_b)
            # 원본 m3 select 는 tavg 컬럼을 버린다

        elif gdd_method in ("sine", "dvr"):
            # sine: 단일 사인법(수평 절단). dvr(벼)은 출수·수확을 rice_dvr 로 잡지만 경고 계산 등이
            # 같은 컬럼 구조를 쓰므로 사인법 적산을 함께 채운다.
            t_u = self.max_dev_temperature
            for d in doy_keys:
                tmax = mean_tmax[d]
                tmin = mean_tmin[d]
                tmins.append(tmin)
                tmaxs.append(tmax)
                devs.append(single_sine_degree_day(tmin, tmax, t_b, t_u))

        else:
            raise NotImplementedError("Unknown GDD method", gdd_method)

        cols = {
            "doy": [d + 366 * rep for rep in range(3) for d in doy_keys],
            "tmin": tmins * 3,
            "tmax": tmaxs * 3,
            "tavg_dev": devs * 3,
        }
        if has_tavg:
            cols["tavg"] = tavgs * 3
        return cols

    def set_start_doy(self, start_doy=None):
        if start_doy is None:
            start_doy = self.start_doy

        end_doy = self.get_event_end_doy(start_doy, self.growth_gdd)
        if end_doy < 366 * 2:
            self.start_doy = start_doy
            self.end_doy = end_doy
        else:
            end_doy = 366 * 2
            self.end_doy = end_doy
            start_doy = self.get_event_start_doy(end_doy, self.growth_gdd)
            self.start_doy = max(start_doy, 1)

    def get_event_end_doy(self, event_base_doy, gdd):
        if self.weather is None:
            raise ValueError("weather data not prepared.")
        if gdd == 0:
            return event_base_doy

        devs = self._gdd_cols["tavg_dev"]
        doys = self._gdd_cols["doy"]
        n = len(devs)
        cursor_idx = min(event_base_doy - 1, n - 1)
        cursor_idx = max(cursor_idx, 0)

        acc = 0.0
        for i in range(cursor_idx, n):
            acc += devs[i]
            if acc > gdd:
                return doys[i] + 1
        return DOY_MAXIMA

    def get_event_start_doy(self, event_base_doy, gdd):
        if self.weather is None:
            raise ValueError("weather data not prepared.")
        if gdd == 0:
            return event_base_doy

        devs = self._gdd_cols["tavg_dev"]
        doys = self._gdd_cols["doy"]
        # 원본: slice(0, event_base_doy-1) 후 reverse cumsum > gdd 인 첫 행의 doy
        m = min(event_base_doy - 1, len(devs))
        if m <= 0:
            return DOY_MINIMA
        acc = 0.0
        for j in range(m):
            acc += devs[m - 1 - j]
            if acc > gdd:
                return event_base_doy - doys[j]
        return DOY_MINIMA

    def calculate_first_priority_params(self):
        ret = {}
        for param in self.first_priority_hyperparams:
            if param["method"] == "GDD":
                matching_param = next(
                    p for p in self.gdd_hyperparams if is_hyperparam_equal(p, param)
                )
                event = self.calculate_gdd_hyperparam(matching_param)
                ret.update({event["type"]: event["doy"]})
            elif param["method"] == "DOY":
                matching_param = next(
                    p
                    for p in self.doy_hyperparams
                    if not isinstance(p, list) and is_hyperparam_equal(p, param)
                )
                event = self.calculate_doy_hyperparam(matching_param, ret)
                ret.update({event["type"]: event["doy"]})
            else:
                raise NotImplementedError("not implemented")
        return ret

    def calculate_gdd_hyperparam(self, param):
        start_doy = self.start_doy

        if param.get("ranged") is True:
            period = param.get("period")
            if isinstance(param["value"], list):
                event_doys = [
                    self.get_event_end_doy(start_doy, val) for val in param["value"]
                ]
                if period is not None:
                    event_doys[1] = (
                        event_doys[0] + period
                        if event_doys[1] - event_doys[0] > period
                        else event_doys[1]
                    )
            else:
                event_doy = self.get_event_end_doy(start_doy, param["value"])
                event_doys = [event_doy, event_doy + param["period"]]

            event_doys = [max(event_doys[0], 0), min(event_doys[1], 366 * 2)]
            ranged = True
        else:
            event_doys = self.get_event_end_doy(start_doy, param["value"])
            ranged = False

        return {
            "type": param.get("type"),
            "name": param.get("name", ""),
            "doy": event_doys,
            "ranged": ranged,
            "text": param.get("text", ""),
        }

    def calculate_doy_hyperparam(self, param, ref_data):
        event_doys = []

        n_refs = len(param["ref"])
        for ref, index, val in zip(
            param["ref"],
            param.get("index", [None] * n_refs),
            param["value"],
        ):
            _ref_data = ref_data.get(ref)
            if _ref_data is None:
                raise ValueError("Failed to get preceding calculation results")

            if isinstance(_ref_data, list):
                if index is None:
                    index = 0 if val < 0 else 1
                ret_doy = _ref_data[index] + val
            else:
                ret_doy = _ref_data + val

            event_doys.append(ret_doy)

        if len(event_doys) == 1:
            event_doys = event_doys[0]
            ranged = False
        else:
            ranged = True

        return {
            "type": param.get("type"),
            "name": param.get("name", ""),
            "doy": event_doys,
            "ranged": ranged,
            "text": param.get("text", ""),
        }

    # ---- 경고 3종 (엔진 내부 재현용 — API 응답에는 싣지 않는다) ----

    def get_extreme_temperature_warnings(self, param):
        start_doy = self.start_doy
        end_doy = self.end_doy
        w = self.weather
        n_years = w.n_unique_years

        high_extrema_temperature = param["high_extrema_temperature"]
        high_extrema_exposure_days = param["high_extrema_exposure_days"]
        low_extrema_temperature = param["low_extrema_temperature"]
        low_extrema_exposure_days = param["low_extrema_exposure_days"]

        order = sorted(range(len(w.doys)), key=lambda i: (w.years[i], w.doys[i]))

        def exposed_year_count(value_col, predicate, min_days):
            # 정렬 후 필터 → doy 연속 구간 그룹핑(연도 경계 병합 가능성까지 원본 그대로)
            filtered = [
                (w.years[i], w.doys[i])
                for i in order
                if predicate(value_col[i]) and start_doy <= w.doys[i] <= end_doy
            ]
            exposed_years = set()
            prev_doy = None
            group_first_year = None
            group_len = 0
            for year, doy in filtered:
                if prev_doy is None or doy - prev_doy != 1:
                    if group_len >= min_days:
                        exposed_years.add(group_first_year)
                    group_first_year = year
                    group_len = 1
                else:
                    group_len += 1
                prev_doy = doy
            if group_len >= min_days and group_first_year is not None:
                exposed_years.add(group_first_year)
            return len(exposed_years)

        ret = []

        burn_years = exposed_year_count(
            w.tmaxs, lambda v: v > high_extrema_temperature, high_extrema_exposure_days
        )
        if burn_years / n_years >= 0.3:
            ret.append(
                {
                    "title": "재배가능성 낮음",
                    "type": "고온해 위험",
                    "message": f"""생육한계 최고온도 {
                        high_extrema_temperature
                    }℃ 초과의 온도에 연속 {
                        high_extrema_exposure_days
                    }일 이상 노출된 년도의 수가 전체 기상자료의 30% 이상입니다.""",
                }
            )

        cold_years = exposed_year_count(
            w.tmins, lambda v: v < low_extrema_temperature, low_extrema_exposure_days
        )
        if cold_years / n_years >= 0.3:
            ret.append(
                {
                    "title": "재배가능성 낮음",
                    "type": "동해 위험",
                    "message": f"""생육한계 최저온도 {
                        low_extrema_temperature
                    }℃ 미만의 온도에 연속 {
                        low_extrema_exposure_days
                    }일 이상 노출된 년도의 수가 전체 기상자료의 30% 이상입니다.""",
                }
            )

        return ret

    def get_milestone_temperature_warnings(self, param):
        cols = self._gdd_cols
        ref_data = self.calculate_first_priority_params()

        doys = self.calculate_doy_hyperparam(param["milestone"], ref_data)["doy"]
        cond = param["condition"]

        variable = cond["variable"]
        danger_temperature = cond["temperature"]
        operator = cond["operator"]

        values = cols[variable]
        col_doys = cols["doy"]

        if operator == "ge":
            liability = any(
                doys[0] <= d <= doys[1] and v >= danger_temperature
                for d, v in zip(col_doys, values)
            )
        elif operator == "gt":
            liability = any(
                doys[0] <= d <= doys[1] and v > danger_temperature
                for d, v in zip(col_doys, values)
            )
        elif operator == "eq":
            liability = any(
                doys[0] <= d <= doys[1] and v == danger_temperature
                for d, v in zip(col_doys, values)
            )
        else:
            raise NotImplementedError("operation not implemented")

        if liability:
            return [param.get("warning_data", None)]
        return []

    def get_milestone_length_warnings(self, param):
        ref_data = self.calculate_first_priority_params()
        doys = self.calculate_doy_hyperparam(param["milestone"], ref_data)["doy"]
        milestone_length = doys[1] - doys[0]
        cond = param["condition"]
        length = cond["length"]
        operator = cond["operator"]

        if operator == "gt":
            liability = milestone_length > length
        elif operator == "ge":
            liability = milestone_length >= length
        elif operator == "eq":
            liability = milestone_length == length
        elif operator == "le":
            liability = milestone_length <= length
        elif operator == "lt":
            liability = milestone_length < length
        else:
            raise NotImplementedError("operation not implemented")

        if liability:
            return [param.get("warning_data", None)]
        return []

    @property
    def growth_gdd(self):
        rule = self.growth_gdd_rule
        ref = rule.get("ref")
        idx = rule.get("index")

        ref_param = None
        for param in self.gdd_hyperparams:
            is_type_match = param["type"].split("_")[0] == ref.split("_")[0]
            if is_type_match is True:
                ref_param = param
                break
        ref_val = ref_param["value"]
        if isinstance(ref_val, list):
            return ref_val[idx]
        else:
            return ref_val

    @property
    def growth(self):
        return {
            "type": "growth_range",
            "name": "재배기간",
            "ranged": True,
            "doy": [self.start_doy, self.end_doy],
        }

    def parse_params(self, params):
        for param in params:
            if isinstance(param, list):
                yield from param
            else:
                yield param

    @property
    def events(self):
        events = [self.growth]
        ref = self.calculate_first_priority_params()

        for param in self.gdd_hyperparams:
            if "events" not in param["expose_to"]:
                continue
            events.append(self.calculate_gdd_hyperparam(param))

        for param in self.parse_params(self.doy_hyperparams):
            if "events" not in param["expose_to"]:
                continue
            events.append(self.calculate_doy_hyperparam(param, ref))
        return events

    @property
    def water_level(self):
        return []

    @property
    def schedules(self):
        schedules = []
        ref = self.calculate_first_priority_params()

        for param in self.gdd_hyperparams:
            if "schedules" not in param["expose_to"]:
                continue
            schedules.append(self.calculate_gdd_hyperparam(param))

        for param in self.parse_params(self.doy_hyperparams):
            if "schedules" not in param["expose_to"]:
                continue
            schedules.append(self.calculate_doy_hyperparam(param, ref))

        return schedules

    @property
    def attribute(self):
        attribute = {
            "key": self.key,
            "allow_multiple_cropping": self.allow_multiple_cropping,
        }
        if hasattr(self, "id"):
            attribute.update({"id": self.id})
        if hasattr(self, "name"):
            attribute.update({"name": self.name})
        if hasattr(self, "_type"):
            attribute.update({"type": self._type})
        if hasattr(self, "color"):
            attribute.update({"color": self.color})
        return attribute

    @property
    def warnings(self):
        ret_warnings = []

        for param in self.parse_params(self.warning_hyperparams):
            method = param["method"]

            if method == "temperature_and_exposure":
                ret_warnings.extend(self.get_extreme_temperature_warnings(param))
            elif method == "milestone_and_temperature_condition":
                ret_warnings.extend(self.get_milestone_temperature_warnings(param))
            elif method == "milestone_length_condition":
                ret_warnings.extend(self.get_milestone_length_warnings(param))

        return ret_warnings


class RiceModel(BaseCropModel):
    name = "벼"
    _type = "rice"
    color = "#d77c29"

    # ── dvr(2026-10): 출수·수확을 온도×일장 반응 누적으로 ───────────────────────
    # parameters_v2 의 벼는 gdd_method: dvr. 이때 heading/harvest GDD 마일스톤은 적산온도 대신
    # rice_dvr.compute_rice_dvr 결과로 바꾸고(set_start_doy 시점에 한 번 계산), 그 밖의 DOY 오프셋·
    # 물관리 단계·경고는 원본 기계 그대로 흘러간다(ref 가 heading/harvest 를 가리키므로 함께 움직임).
    cultivar = None  # service 가 set_cultivar 로 넣는 dict(rice_dvr.resolve_cultivar) 또는 None

    def set_cultivar(self, cultivar: dict | None):
        self.cultivar = cultivar

    def _dvr_enabled(self) -> bool:
        return getattr(self, "gdd_method", None) == "dvr"

    def _dvr_milestones(self) -> dict:
        from . import rice_dvr

        w = self.weather
        tmax = {d: v for d, v in zip(w.doys, w.tmaxs)}
        tmin = {d: v for d, v in zip(w.doys, w.tmins)}
        cv = self.cultivar or rice_dvr.resolve_cultivar(self.key, None)
        lat = w.latitude if w.latitude is not None else rice_dvr.DEFAULT_LATITUDE
        res = rice_dvr.compute_rice_dvr(
            self.start_doy, tmax, tmin, lat, cv["critical_daylength_h"], cv["fbd_value"]
        )
        if res["heading"] is None or res["harvest"] is None:
            raise EngineRangeError("이 심는 날과 기온으로는 출수·수확에 닿지 못합니다.")
        self._dvr_result = res
        return res

    def set_start_doy(self, start_doy=None):
        if not self._dvr_enabled():
            return super().set_start_doy(start_doy)
        if start_doy is None:
            start_doy = self.start_doy
        self.start_doy = start_doy
        res = self._dvr_milestones()
        self.end_doy = min(res["harvest"][0], DOY_MAXIMA)

    def calculate_gdd_hyperparam(self, param):
        if not self._dvr_enabled() or param.get("type") not in ("heading", "harvest"):
            return super().calculate_gdd_hyperparam(param)
        res = getattr(self, "_dvr_result", None) or self._dvr_milestones()
        doys = res["heading_range"] if param["type"] == "heading" else res["harvest"]
        return {
            "type": param.get("type"),
            "name": param.get("name", ""),
            "doy": [int(doys[0]), int(min(doys[1], DOY_MAXIMA))],
            "ranged": True,
            "text": param.get("text", ""),
        }

    @property
    def warnings(self):
        ret = super().warnings

        # 안전 출수기 — 원본 rice.py 그대로(행 순서 의존 H5 포함).
        low_heading_temp = 21
        high_heading_temp = 24

        ref = self.calculate_first_priority_params()
        heading = ref.get("heading")

        if not isinstance(heading, list):
            heading = [heading] * 2

        win_size = 40
        w = self.weather
        n = len(w.doys)

        # 원본: 파일 행 순서 그대로 40행 forward rolling mean
        tavgs = [(tmax + tmin) * 0.5 for tmax, tmin in zip(w.tmaxs, w.tmins)]

        lo = heading[0] % 366 + 1
        hi = heading[1] % 366 + 1

        total = 0
        safe = 0
        for i in range(n - win_size + 1):
            year_sum = 0
            for j in range(i, i + win_size):
                year_sum += w.years[j]
            mean_year = year_sum / win_size
            if w.years[i] != mean_year:
                continue
            if not (lo <= w.doys[i] <= hi):
                continue
            tavg_sum = 0.0
            for j in range(i, i + win_size):
                tavg_sum += tavgs[j]
            tavg_40days = tavg_sum / win_size
            total += 1
            if low_heading_temp <= tavg_40days <= high_heading_temp:
                safe += 1

        if total != 0:
            safe_heading_prob = round(safe / total * 100, 1)
        else:
            safe_heading_prob = None

        if safe_heading_prob is None:
            pass
        elif safe_heading_prob >= 80:
            ret.append(
                {
                    "type": "안전 출수",
                    "title": "안전 출수기",
                    "message": f"\n                    출수기 중 {safe_heading_prob}% 의 날에서 40일 평균기온\n                    {low_heading_temp}~{high_heading_temp}℃ 를 만족합니다.",
                }
            )
        elif safe_heading_prob < 50:
            ret.append(
                {
                    "type": "출수 위험",
                    "title": "안전 출수기",
                    "message": f"\n                    출수기 중 {safe_heading_prob}% 의 날에서 40일 평균기온\n                    {low_heading_temp}~{high_heading_temp}℃ 를 만족합니다.",
                }
            )
        else:
            ret.append(
                {
                    "type": "출수 주의",
                    "title": "안전 출수기",
                    "message": f"\n                    출수기 중 {safe_heading_prob}% 의 날에서 40일 평균기온\n                    {low_heading_temp}~{high_heading_temp}℃ 를 만족합니다.",
                }
            )

        return ret

    @property
    def water_level(self):
        ret = super().water_level
        sorted_ret = []  # 허용된 수정: 노출 항목 0건 시 UnboundLocalError 방지

        for param in self.doy_hyperparams:
            if "water_level" not in param["expose_to"]:
                continue
            ref = self.calculate_first_priority_params()

            period = param.get("period")
            if period is None:
                doys = self.calculate_doy_hyperparam(param, ref)["doy"]
                levs = param["water_level"]
            else:
                _doys = self.calculate_doy_hyperparam(param, ref)["doy"]
                _levs = param["water_level"]

                _doys1 = range(_doys[0], _doys[1] + 1, period)
                _doys2 = range(_doys[0] + period, _doys[1] + period + 1, period)
                doys = []
                for d1, d2 in zip(_doys1, _doys2):
                    if d1 >= _doys[1] or d2 >= _doys[1]:
                        break
                    doys.extend([d1, d2])
                levs = _levs * len(doys)

            ret.extend(
                [
                    # 허용된 수정: 원본에서 유실됐던 'name' 키 복원(인계서 0단계)
                    {"doy": doy, "waterLevel": level, "name": param["name"]}
                    for doy, level in zip(doys, levs)
                ]
            )
            sorted_ret = sorted(ret, key=lambda item: item["doy"])
        return sorted_ret


class MiddleLateMatureRiceModel(RiceModel):
    name = "중만생종 벼"
    _type = "rice"
    key = "middleLateMatureRice"


class MiddleMatureRiceModel(RiceModel):
    name = "중생종 벼"
    _type = "rice"
    key = "middleMatureRice"


class EarlyMatureRiceModel(RiceModel):
    name = "조생종 벼"
    _type = "rice"
    key = "earlyMatureRice"


class CabbageModel(BaseCropModel):
    name = "배추"
    _type = "cabbage"


class SpringCabbageModel(CabbageModel):
    name = "봄배추"
    _type = "cabbage"
    color = "#4cb848"
    key = "springCabbage"


class AutumnCabbageModel(CabbageModel):
    name = "가을배추"
    color = "#205a1d"
    key = "autumnCabbage"


class ChiliModel(BaseCropModel):
    name = "고추"
    _type = "chili"
    color = "#da2128"
    key = "chili"


class WheatModel(BaseCropModel):
    name = "밀"
    _type = "wheat"
    color = "#cb7a16"
    key = "wheat"


class CornModel(BaseCropModel):
    name = "옥수수"
    _type = "corn"
    color = "#fed55c"
    key = "corn"
    allow_multiple_cropping = True


class BarleyModel(BaseCropModel):
    name = "보리"
    _type = "barley"
    color = "#d0ab4a"
    key = "barley"


class SweetPotatoModel(BaseCropModel):
    name = "고구마"
    _type = "sweetPotato"
    color = "#904e50"
    key = "sweetPotato"
    allow_multiple_cropping = True


class PotatoModel(BaseCropModel):
    name = "감자"
    _type = "potato"
    color = "#ca934f"
    key = "potato"


class OnionModel(BaseCropModel):
    name = "양파"
    _type = "onion"
    color = "#aed477"
    key = "onion"


class GarlicModel(BaseCropModel):
    name = "마늘"
    _type = "garlic"
    color = "#b67982"
    key = "garlic"


class RadishModel(BaseCropModel):
    name = "무"
    _type = "radish"
    color = "#5f5442"
    key = "radish"


class AdzukiModel(BaseCropModel):
    name = "팥"
    _type = "adzuki"
    color = "#bb7178"
    key = "adzuki"


class SesameModel(BaseCropModel):
    name = "참깨"
    _type = "sesame"
    color = "#a27d5a"
    key = "sesame"


class BeanModel(BaseCropModel):
    name = "콩"
    _type = "bean"
    color = "#3aa584"
    key = "bean"


CropModels = [
    MiddleLateMatureRiceModel,
    MiddleMatureRiceModel,
    EarlyMatureRiceModel,
    SpringCabbageModel,
    AutumnCabbageModel,
    ChiliModel,
    WheatModel,
    CornModel,
    BarleyModel,
    SweetPotatoModel,
    PotatoModel,
    OnionModel,
    GarlicModel,
    RadishModel,
    AdzukiModel,
    SesameModel,
    BeanModel,
]

# 작물 드롭다운 노출 순서(원본 CropModelsByCategory 그대로)
CropModelsByCategory = OrderedDict(
    [
        (
            "식량작물",
            OrderedDict(
                [
                    (
                        "벼",
                        [
                            EarlyMatureRiceModel,
                            MiddleMatureRiceModel,
                            MiddleLateMatureRiceModel,
                        ],
                    ),
                    ("보리", [BarleyModel]),
                    ("콩", [BeanModel]),
                    ("고구마", [SweetPotatoModel]),
                    ("감자", [PotatoModel]),
                    ("옥수수", [CornModel]),
                    ("밀", [WheatModel]),
                    ("팥", [AdzukiModel]),
                ]
            ),
        ),
        (
            "원예작물",
            OrderedDict(
                [
                    ("고추", [ChiliModel]),
                    ("마늘", [GarlicModel]),
                    ("양파", [OnionModel]),
                    ("배추", [SpringCabbageModel, AutumnCabbageModel]),
                    ("무", [RadishModel]),
                ]
            ),
        ),
        ("특용작물", OrderedDict([("참깨", [SesameModel])])),
    ]
)

CropModelByKey = {model.key: model for model in CropModels}
