"""기간 그래프용 '최근 30년' 평년 만들기 — 지점별 일 최고·최저·평균기온의 달력일별 N년 평균.

기상청 공식 평년(1991–2020)과 같은 지점(캘린더 평년 표 + 전국 보충 지점)·같은 방법(달력일별 단순 평균,
윤일 포함, 비윤일 최소 25년)으로, 기간만 바꿔 만든다(기본 1996–2025). 결과는
backend/api/data/period_normals_<시작>_<끝>.csv(stn_id,doy,tmax,tmin,tavg).

컨테이너 안에서(인증키 DATA_GO_KR_API_KEY 필요, 지점당 30요청, 지점 8곳씩 함께):
  PYTHONPATH=/app python -u backend/scripts/build_period_normals.py --start 1996 --end 2025 --out /tmp/period_normals_1996_2025.csv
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

WORKERS = 8
KEYS = (("tmax", "maxTa"), ("tmin", "minTa"), ("tavg", "avgTa"))


def station_curves(stn: str, start: int, end: int, api_key: str) -> dict:
    acc: dict[str, dict[int, list[float]]] = {k: {} for k, _ in KEYS}
    for year in range(start, end + 1):
        for it in bcn._kma_fetch_year(stn, year, api_key):
            tm = (it.get("tm") or "").strip()
            if not tm:
                continue
            y, m, d = (int(x) for x in tm.split("-"))
            doy = bcn.leap_doy(date(y, m, d))
            for key, field in KEYS:
                raw = (it.get(field) or "").strip()
                try:
                    value = float(raw)
                except ValueError:
                    continue
                slot = acc[key].setdefault(doy, [0.0, 0])
                slot[0] += value
                slot[1] += 1
    min_years = min(
        min((acc[key].get(d, [0, 0])[1] for d in range(1, 367) if d != 60), default=0) for key, _ in KEYS
    )
    filled = all(acc[key].get(d, [0, 0])[1] > 0 for key, _ in KEYS for d in range(1, 367))
    curves = {key: {d: v[0] / v[1] for d, v in acc[key].items()} for key, _ in KEYS}
    return {"stn": stn, "ok": filled and min_years >= bcn.NON_LEAP_MIN_YEARS, "min_years": min_years, "curves": curves}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--start", type=int, default=1996)
    parser.add_argument("--end", type=int, default=2025)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    out = args.out or Path(__file__).resolve().parent.parent / "api" / "data" / f"period_normals_{args.start}_{args.end}.csv"
    stations = sorted(set(weather_normals._station_normals()) | set(weather_period._national_extra_normals()), key=int)
    print(f"지점 {len(stations)}곳, {args.start}–{args.end}")
    api_key = bcn._read_api_key()
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = list(pool.map(lambda s: station_curves(s, args.start, args.end, api_key), stations))
    lines = ["stn_id,doy,tmax,tmin,tavg"]
    for res in results:
        c = res["curves"]
        mean = sum(c["tavg"].values()) / max(1, len(c["tavg"]))
        print(f"{res['stn']}: 최소 {res['min_years']}년 · 연평균 {mean:.2f}℃{'' if res['ok'] else ' — 자료 부족, 뺌'}")
        if res["ok"]:
            lines.extend(f"{res['stn']},{d},{c['tmax'][d]:.4f},{c['tmin'][d]:.4f},{c['tavg'][d]:.4f}" for d in range(1, 367))
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"썼음: {out} ({(len(lines) - 1) // 366}곳, {len(lines) - 1}행)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
