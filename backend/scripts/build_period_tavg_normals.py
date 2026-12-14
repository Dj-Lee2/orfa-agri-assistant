"""기간 그래프용 평년 평균기온 만들기 — 지점별 1991–2020 일평균기온(avgTa, 24시간 평균)의 달력일별 30년 평균.

평년 최고·최저(calendar_engine/data/normals_stations.csv + api/data/national_extra_normals.csv)와 같은 지점·
같은 방법(달력일별 단순 평균, 윤일 포함, 비윤일 최소 25년)으로 만든다. 기상청 평년 평균기온과 같은 뜻이라
'평년보다 +○℃'를 기상청 발표와 같은 기준으로 비교할 수 있다((최고+최저)/2는 0.3~0.5℃ 높게 나온다).

컨테이너 안에서(인증키 DATA_GO_KR_API_KEY 필요, 지점당 30요청, 지점 8곳씩 함께):
  PYTHONPATH=/app python -u backend/scripts/build_period_tavg_normals.py --out /tmp/period_tavg_normals.csv
받은 연도 자료는 /tmp/kma_asos_cache에 남아 다시 돌리면 요청하지 않는다.
"""
from __future__ import annotations

import argparse
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.api import weather_normals, weather_period  # noqa: E402
from backend.scripts import build_calendar_normals as bcn  # noqa: E402

DEFAULT_OUT = Path(__file__).resolve().parent.parent / "api" / "data" / "period_tavg_normals.csv"
WORKERS = 8


def station_curve(stn: str, api_key: str) -> dict:
    acc: dict[int, list[float]] = {}
    for year in range(bcn.START_YEAR, bcn.END_YEAR + 1):
        for it in bcn._kma_fetch_year(stn, year, api_key):
            tm = (it.get("tm") or "").strip()
            raw = (it.get("avgTa") or "").strip()
            if not tm or not raw:
                continue
            try:
                value = float(raw)
            except ValueError:
                continue
            y, m, d = (int(x) for x in tm.split("-"))
            slot = acc.setdefault(bcn.leap_doy(date(y, m, d)), [0.0, 0])
            slot[0] += value
            slot[1] += 1
    counts = [acc.get(d, [0, 0])[1] for d in range(1, 367) if d != 60]
    ok = all(acc.get(d, [0, 0])[1] > 0 for d in range(1, 367)) and min(counts) >= bcn.NON_LEAP_MIN_YEARS
    return {"stn": stn, "ok": ok, "min_years": min(counts) if counts else 0, "curve": {d: acc[d][0] / acc[d][1] for d in acc}}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    stations = sorted(set(weather_normals._station_normals()) | set(weather_period._national_extra_normals()), key=int)
    print(f"지점 {len(stations)}곳")
    api_key = bcn._read_api_key()
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = list(pool.map(lambda s: station_curve(s, api_key), stations))
    lines = ["stn_id,doy,tavg"]
    for res in results:
        mean = sum(res["curve"].values()) / max(1, len(res["curve"]))
        print(f"{res['stn']}: 최소 {res['min_years']}년 · 연평균 {mean:.2f}℃{'' if res['ok'] else ' — 자료 부족, 뺌'}")
        if res["ok"]:
            lines.extend(f"{res['stn']},{d},{res['curve'][d]:.4f}" for d in range(1, 367))
    args.out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"썼음: {args.out} ({(len(lines) - 1) // 366}곳, {len(lines) - 1}행)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
