"""작기 캘린더 '올해 모드'용 ASOS 일자료 수집기 — 매일 새벽 cron(컨테이너 안).

하는 일: 채택 지점(기본 창 recent15 의 normals_stations_meta.json `adopted`, 없으면 wmo30) 전부에
대해 올해(필요하면 작년도) ASOS 일자료를 받아 `<obs_dir>/<stn_id>/<year>.csv`(date,tmax,tmin)로
둔다. 이미 있는 파일은 **마지막 날짜 다음 날부터** 어제까지만 요청한다(일 1회 지점당 1요청,
91지점 ≈ 91요청 — 일일 쿼터 1,000 안). 끝나면 `<obs_dir>/index.json`에 지점별 마지막 날짜·수집
시각을 적어 API 가 "어디까지 실측인지"를 바로 알 수 있게 한다.

처음 한 번(파일 없음)은 올해 1월 1일부터, 그리고 심는 날이 작년인 월동작물(마늘·양파·보리·밀)을
위해 작년 전체도 받는다(지점당 2요청). 11~12월 심는 날은 창 안에서 해를 넘기므로 작년 파일이 있어야
실측이 이어진다.

실행(컨테이너 안, DATA_GO_KR_API_KEY 는 env):
  python backend/scripts/collect_calendar_obs.py                 # obs_dir = $ORFA_SNAPSHOT_DIR/calendar-obs
  python backend/scripts/collect_calendar_obs.py --obs-dir /tmp/x --stations 119,146
  python backend/scripts/collect_calendar_obs.py --dry-run      # 요청만 세고 파일 안 씀

쿼터 초과(resultCode 22)는 즉시 멈추고 지금까지 쓴 파일은 그대로 둔다(내일 이어서).
보안: 키는 로그·파일에 남기지 않는다(`_redact`).
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.api.external_http import get_with_retries  # noqa: E402
from backend.scripts.build_calendar_normals import (  # noqa: E402
    KMA_API,
    QuotaExceeded,
    _read_api_key,
    _redact,
)

DATA_DIR = Path(__file__).resolve().parent.parent / "calendar_engine" / "data"
REQUEST_GAP_SECONDS = 0.25


def adopted_stations(data_dir: Path = DATA_DIR) -> list[str]:
    for folder in (data_dir / "recent15", data_dir):
        meta = folder / "normals_stations_meta.json"
        if meta.exists():
            payload = json.loads(meta.read_text(encoding="utf-8"))
            ids = [str(a["stn_id"]) for a in payload.get("adopted", [])]
            if ids:
                return ids
    raise SystemExit("채택 지점 목록(normals_stations_meta.json)을 찾을 수 없습니다.")


def fetch_range(stn_id: str, start: date, end: date, api_key: str) -> list[tuple[date, float, float]]:
    """한 지점 start~end(≤1년) 일자료 → [(날짜, tmax, tmin)]. 결측·역전은 뺀다."""
    params = {
        "serviceKey": api_key,
        "dataType": "JSON",
        "dataCd": "ASOS",
        "dateCd": "DAY",
        "startDt": start.strftime("%Y%m%d"),
        "endDt": end.strftime("%Y%m%d"),
        "stnIds": stn_id,
        "numOfRows": "400",
        "pageNo": "1",
    }
    last_err = ""
    for attempt in range(3):
        try:
            resp = get_with_retries(KMA_API, params=params, timeout=30, attempts=2, backoff_seconds=1.0)
            resp.raise_for_status()
            text = getattr(resp, "text", "") or ""
            if text.lstrip().startswith("<"):
                raise RuntimeError("XML 오류 응답")
            payload = resp.json()
            header = payload["response"]["header"]
            code = str(header.get("resultCode"))
            msg = str(header.get("resultMsg") or "")
            if code == "22" or "LIMITED_NUMBER_OF_SERVICE_REQUESTS" in msg.upper():
                raise QuotaExceeded("ASOS 일자료 API 일일 요청 쿼터 초과")
            if code == "03" or "NODATA" in msg.upper():
                return []
            if code == "99" and "전날" in msg:
                return []  # 아직 제공되지 않는 날짜 범위(오늘 포함) — 빈 결과
            if code not in ("00", "0"):
                raise RuntimeError(f"resultCode={code} {msg}")
            body = payload["response"]["body"]
            node = (body.get("items") or {}).get("item", [])
            if isinstance(node, dict):
                node = [node]
            rows: list[tuple[date, float, float]] = []
            for it in node:
                tm = (it.get("tm") or "").strip()
                mx = (it.get("maxTa") or "").strip()
                mn = (it.get("minTa") or "").strip()
                if not tm or not mx or not mn:
                    continue
                try:
                    d = date.fromisoformat(tm)
                    tmax, tmin = float(mx), float(mn)
                except ValueError:
                    continue
                if tmax < tmin:
                    continue
                rows.append((d, tmax, tmin))
            return rows
        except QuotaExceeded:
            raise
        except Exception as exc:  # noqa: BLE001
            last_err = _redact(str(exc), api_key)
            if attempt < 2:
                time.sleep(1.0 * (attempt + 1))
    raise RuntimeError(f"{stn_id} {start}~{end} 수집 실패: {last_err}")


def read_csv(path: Path) -> dict[date, tuple[float, float]]:
    out: dict[date, tuple[float, float]] = {}
    if not path.exists():
        return out
    with open(path, "r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            try:
                out[date.fromisoformat(row["date"])] = (float(row["tmax"]), float(row["tmin"]))
            except (KeyError, ValueError):
                continue
    return out


def write_csv(path: Path, rows: dict[date, tuple[float, float]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".csv.tmp")
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "tmax", "tmin"])
        for d in sorted(rows):
            tmax, tmin = rows[d]
            w.writerow([d.isoformat(), f"{tmax:.1f}", f"{tmin:.1f}"])
    os.replace(tmp, path)


def plan_requests(obs_dir: Path, stn_id: str, today: date) -> list[tuple[int, date, date]]:
    """지점 하나에 필요한 (연도, 시작, 끝) 요청 목록. 어제까지, 있는 파일은 다음 날부터."""
    yesterday = today - timedelta(days=1)
    plans: list[tuple[int, date, date]] = []
    for year in (today.year - 1, today.year):
        path = obs_dir / stn_id / f"{year}.csv"
        existing = read_csv(path)
        year_end = min(date(year, 12, 31), yesterday)
        if year_end < date(year, 1, 1):
            continue
        if existing:
            start = max(existing) + timedelta(days=1)
            if year == today.year - 1 and max(existing) >= date(year, 12, 31):
                continue  # 작년 파일이 완결
        else:
            start = date(year, 1, 1)
        if start > year_end:
            continue
        plans.append((year, start, year_end))
    return plans


def collect(obs_dir: Path, stations: list[str], today: date, api_key: str, dry_run: bool = False) -> dict:
    index_path = obs_dir / "index.json"
    index = {"updated_at": None, "through": {}, "stations": {}}
    if index_path.exists():
        try:
            index = json.loads(index_path.read_text(encoding="utf-8"))
        except ValueError:
            pass
    requests_made = 0
    rows_added = 0
    failed: list[str] = []
    for stn_id in stations:
        for year, start, end in plan_requests(obs_dir, stn_id, today):
            requests_made += 1
            if dry_run:
                print(f"  {stn_id} {year}: {start}~{end}")
                continue
            try:
                rows = fetch_range(stn_id, start, end, api_key)
            except QuotaExceeded:
                raise
            except RuntimeError as exc:
                failed.append(f"{stn_id}/{year}: {exc}")
                continue
            time.sleep(REQUEST_GAP_SECONDS)
            path = obs_dir / stn_id / f"{year}.csv"
            existing = read_csv(path)
            before = len(existing)
            for d, tmax, tmin in rows:
                existing[d] = (tmax, tmin)
            if len(existing) != before or not path.exists():
                write_csv(path, existing)
            rows_added += len(existing) - before
        # 지점별 마지막 실측일
        latest = None
        for year in (today.year, today.year - 1):
            data = read_csv(obs_dir / stn_id / f"{year}.csv")
            if data:
                latest = max(data)
                break
        if latest:
            index.setdefault("through", {})[stn_id] = latest.isoformat()
    if not dry_run:
        index["updated_at"] = datetime.now().isoformat(timespec="seconds")
        index["station_count"] = len(stations)
        obs_dir.mkdir(parents=True, exist_ok=True)
        tmp = index_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, index_path)
    return {"requests": requests_made, "rows_added": rows_added, "failed": failed, "stations": len(stations)}


def main() -> int:
    parser = argparse.ArgumentParser(description="작기 캘린더 올해 모드 ASOS 실측 수집")
    parser.add_argument("--obs-dir", type=Path, default=None, help="기본 $ORFA_SNAPSHOT_DIR/calendar-obs")
    parser.add_argument("--stations", default="", help="지점번호 쉼표 목록(기본 채택 지점 전부)")
    parser.add_argument("--today", default="", help="YYYY-MM-DD(시험용)")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    obs_dir = args.obs_dir or (Path(os.getenv("ORFA_SNAPSHOT_DIR", "backend/data/snapshots")) / "calendar-obs")
    stations = [s.strip() for s in args.stations.split(",") if s.strip()] or adopted_stations()
    today = date.fromisoformat(args.today) if args.today else date.today()
    api_key = "" if args.dry_run else _read_api_key()
    try:
        result = collect(obs_dir, stations, today, api_key, dry_run=args.dry_run)
    except QuotaExceeded as exc:
        print(f"BLOCKED(QUOTA): {exc} — 지금까지 쓴 파일은 유지, 내일 이어서.")
        return 9
    print(
        f"완료: 지점 {result['stations']} · 요청 {result['requests']} · 새 행 {result['rows_added']}"
        f" · 실패 {len(result['failed'])} → {obs_dir}"
    )
    for f in result["failed"][:10]:
        print("  실패:", f)
    return 1 if result["failed"] and result["rows_added"] == 0 else 0


if __name__ == "__main__":
    sys.exit(main())
