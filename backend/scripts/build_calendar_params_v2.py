"""parameters_v2.yaml 생성 — 2026-10 계산 로직 개편(3단계).

원본 parameters.yaml(팜두레 연구팀 값, 수정하지 않음)에서 다음을 바꿔 새 판을 만든다.

1) m2(평균법) 작물 14종 → gdd_method "sine"(단일 사인법, Allen 1976). 목표 적산온도는
   **전국 대표 최근 15년 곡선(recent15)·원본 start_doy 에서 같은 날짜에 닿도록** 사인법 누적량으로
   재보정한다(값이 바뀌어도 전국 평균 일정은 불변 — 지역·올해 모드의 저온기 계산만 달라진다).
   근거: 평균법은 겨울·초봄에 일최고가 기준온도를 넘는 날의 열량을 버려 저온기 과소
   (Roltsch et al. 1999, UC IPM·USPEST 표준은 사인/삼각법). 2026-10 실측: 월동작물 수확 2~5일 차이.
2) 벼 3품종(m3) → gdd_method "dvr". 출수·수확은 rice_dvr.py(이현석 등 2019 온도×일장 반응 +
   농사로 출수 후 적산 1,100~1,200℃)로 잡는다. heading/harvest 의 value 는 참고용으로만 남긴다
   (엔진이 dvr 결과로 덮어쓴다). 원본 m3 수식의 tmax 이중 사용 버그(HANDOFF B3)는 v2 경로에서 사라진다.
3) 고구마(m3, 삽식)는 사인법으로 바꾸고 같은 방식으로 재보정한다.

실행:  python backend/scripts/build_calendar_params_v2.py            # parameters_v2.yaml 기록
       python backend/scripts/build_calendar_params_v2.py --check    # 기록 없이 재보정표만 출력
"""

from __future__ import annotations

import argparse
import copy
import sys
from datetime import date
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.calendar_engine.engine import single_sine_degree_day  # noqa: E402

ENGINE_DIR = Path(__file__).resolve().parent.parent / "calendar_engine"
SRC = ENGINE_DIR / "parameters.yaml"
DST = ENGINE_DIR / "parameters_v2.yaml"
CURVE = ENGINE_DIR / "data" / "recent15" / "normals_national.csv"
RICE_KEYS = ("earlyMatureRice", "middleMatureRice", "middleLateMatureRice")
# 화면에 보이는 작업 설명만 바꾼다(계산 값은 원본 그대로). 유기농 서비스에서 '화학비료'를 지시하지 않게(2026-11 형님 결정).
TEXT_OVERRIDES = {
    "이랑 만들기 7일 전 화학비료 투여": "이랑 만들기 7일 전 밑거름 주기",
}


def apply_text_overrides(node):
    """원본의 작업 설명(text) 중 TEXT_OVERRIDES에 있는 문장만 바꾼다. 바꾼 개수를 돌려준다."""
    n = 0
    if isinstance(node, dict):
        for k, v in node.items():
            if k == "text" and isinstance(v, str) and v in TEXT_OVERRIDES:
                node[k] = TEXT_OVERRIDES[v]
                n += 1
            else:
                n += apply_text_overrides(v)
    elif isinstance(node, list):
        for v in node:
            n += apply_text_overrides(v)
    return n


def load_curve(path: Path) -> dict[int, tuple[float, float]]:
    import csv

    out = {}
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            out[int(row["doy"])] = (float(row["tmax"]), float(row["tmin"]))
    return out


def _m2(tmin, tmax, tb, tu):
    tavg = (tmax + tmin) / 2
    return min(max(tavg, tb), tu) - tb


def _m3_buggy(tmin, tmax, tb, tu):
    """원본 m3(tmax 이중 사용) — 고구마 재보정의 '같은 날짜' 기준용."""
    tavg = (tmax + tmin) / 2
    t_m = tmax if tmax < tu else tu
    t_n = t_m if t_m > tb else tb
    if tavg < tb:
        pre = tb
    elif tavg > tu:
        pre = tu
    else:
        pre = (t_m + t_n) / 2
    return pre - tb


def _sine(tmin, tmax, tb, tu):
    return single_sine_degree_day(tmin, tmax, tb, tu)


def reach_doy(curve, method, start_doy, target, tb, tu):
    """엔진 규칙(acc > gdd → doy+1)으로 target 에 닿는 엔진 doy."""
    acc = 0.0
    d = start_doy
    for _ in range(1098):
        c = ((d - 1) % 366) + 1
        tmax, tmin = curve[c]
        acc += method(tmin, tmax, tb, tu)
        if acc > target:
            return d + 1
        d += 1
    return None


def cum_until(curve, method, start_doy, end_doy_exclusive, tb, tu):
    acc = 0.0
    for d in range(start_doy, end_doy_exclusive):
        c = ((d - 1) % 366) + 1
        tmax, tmin = curve[c]
        acc += method(tmin, tmax, tb, tu)
    return acc


def recalibrate_value(curve, old_method, start_doy, target, tb, tu):
    """평균법(또는 m3)으로 닿던 날에 사인법으로도 닿게 하는 목표값(정수)."""
    end = reach_doy(curve, old_method, start_doy, target, tb, tu)
    if end is None:
        return None, None
    lo = cum_until(curve, _sine, start_doy, end - 1, tb, tu)  # end-1 까지 합 ≤ 새 목표
    hi = cum_until(curve, _sine, start_doy, end, tb, tu)  # end 까지 합 > 새 목표
    new = int(round((lo + hi) / 2))
    # 정수 반올림으로 경계가 어긋나면 한 칸 조정
    if not (lo <= new < hi):
        new = int(lo) if lo < hi else int(hi) - 1
    return new, end


def build(check_only: bool = False) -> int:
    src = yaml.load(SRC.read_text(encoding="utf-8"), Loader=yaml.FullLoader)
    curve = load_curve(CURVE)
    out = copy.deepcopy(src)
    report = []
    for key, p in src.items():
        if not isinstance(p, dict) or "gdd_method" not in p:
            continue
        method = p["gdd_method"]
        tb, tu, sd = p["base_temperature"], p["max_dev_temperature"], p["start_doy"]
        if key in RICE_KEYS:
            out[key]["gdd_method"] = "dvr"
            out[key]["dvr_note"] = (
                "출수·수확은 rice_dvr(이현석 등 2019 온도×일장 반응 누적, 출수 후 적산 1100~1200℃)로 계산. "
                "아래 heading/harvest value 는 원본 참고값이며 엔진이 dvr 결과로 덮어쓴다."
            )
            report.append((key, method, "dvr", []))
            continue
        old = _m2 if method == "m2" else _m3_buggy if method == "m3" else None
        if old is None:
            continue
        out[key]["gdd_method"] = "sine"
        changes = []
        for i, h in enumerate(p["gdd_hyperparams"]):
            v = h["value"]
            if v == 0:
                continue
            vals = v if isinstance(v, list) else [v]
            new_vals = []
            for tgt in vals:
                nv, end = recalibrate_value(curve, old, sd, tgt, tb, tu)
                new_vals.append(nv if nv is not None else tgt)
            out[key]["gdd_hyperparams"][i]["value"] = new_vals if isinstance(v, list) else new_vals[0]
            out[key]["gdd_hyperparams"][i]["value_v1"] = v
            changes.append((h["name"], v, new_vals if isinstance(v, list) else new_vals[0]))
        report.append((key, method, "sine", changes))

    replaced = apply_text_overrides(out)
    print(f"작업 설명 바꿈 {replaced}곳")
    out["_provenance"] = {
        "version": "v2",
        "built_at": date.today().isoformat(),
        "source": "parameters.yaml(팜두레 원본, 불변)",
        "recalibration_curve": "data/recent15/normals_national.csv(전국 대표 최근 15년 평년)",
        "rule": (
            "m2→sine: 원본 start_doy 에서 원본 방식으로 닿던 날짜에 사인법으로도 닿는 목표값(value_v1 은 원본). "
            "벼: gdd_method dvr(rice_dvr.py). 고구마: m3(버그 수식)→sine 같은 규칙. "
            "작업 설명(text)은 TEXT_OVERRIDES만 바꿈(화학비료 → 밑거름)."
        ),
    }
    for key, m_old, m_new, changes in report:
        line = f"{key:22s} {m_old}→{m_new}"
        if changes:
            line += " | " + " · ".join(f"{n}:{o}→{nv}" for n, o, nv in changes)
        print(line)
    if check_only:
        return 0
    DST.write_text(
        "# 자동 생성 — build_calendar_params_v2.py. 손으로 고치지 말 것. 원본은 parameters.yaml.\n"
        + yaml.dump(out, allow_unicode=True, sort_keys=False, width=100),
        encoding="utf-8",
    )
    print(f"→ {DST}")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    sys.exit(build(check_only=ap.parse_args().check))
