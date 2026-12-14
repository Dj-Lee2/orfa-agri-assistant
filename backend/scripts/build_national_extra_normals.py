"""기간 그래프 '전국 평균' 평년을 기상청 62개 지점으로 맞추기 위한 보충 평년 만들기.

작기 캘린더 평년 표(calendar_engine/data/normals_stations.csv)에는 62개 지점 중 대관령(100)·추풍령(135)이 없다
(시군구 격자에 배정할 수 없어 캘린더 채택에서만 빠졌다). 두 지점의 1991–2020 일 최고·최저 평년을
캘린더 평년과 같은 방법(build_calendar_normals._collect_station_curve — 달력일별 30년 단순 평균)으로 만들어
backend/api/data/national_extra_normals.csv에 따로 둔다. 캘린더 표는 건드리지 않는다.

컨테이너 안에서(인증키 DATA_GO_KR_API_KEY 필요, 지점당 30요청):
  PYTHONPATH=/app python -u backend/scripts/build_national_extra_normals.py --out /tmp/national_extra_normals.csv
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.api import weather_normals  # noqa: E402
from backend.api.weather_period import NATIONAL_STATIONS  # noqa: E402
from backend.scripts import build_calendar_normals as bcn  # noqa: E402

MIN_NON_LEAP_YEARS = bcn.NON_LEAP_MIN_YEARS
DEFAULT_OUT = Path(__file__).resolve().parent.parent / "api" / "data" / "national_extra_normals.csv"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    have = weather_normals._station_normals()
    todo = [s for s in NATIONAL_STATIONS if s not in have]
    print(f"평년 표에 없는 전국 지점: {todo}")
    api_key = bcn._read_api_key()
    lines = ["stn_id,doy,tmax,tmin"]
    for stn in todo:
        res = bcn._collect_station_curve(stn, api_key)
        print(f"{stn} {res['name']}: 최소 {res['min_non_leap_years']}년·윤일 {res['leap_years']}년·결측 {res['missing_days']}일·연평균 {res['annual_mean']}")
        if not res["curve"] or res["min_non_leap_years"] < MIN_NON_LEAP_YEARS:
            print(f"  {stn}: 자료 부족 — 넣지 않음")
            return 1
        for doy in range(1, 367):
            tmax, tmin = res["curve"][doy]
            lines.append(f"{stn},{doy},{tmax:.4f},{tmin:.4f}")
    args.out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"썼음: {args.out} ({len(lines) - 1}행)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
