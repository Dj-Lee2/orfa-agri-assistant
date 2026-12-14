"""유기농업자재 공시 스냅샷 수집기 — MAFRA Grid OpenAPI 전량 덤프 → 검증 → 교체.

원천: 농식품공공데이터포털 「유기농업자재 공시현황」 Grid OpenAPI
      (Grid_20200929000000000606_1, entity TI_NAQS_ORF_ORGANIC_LIST)
전체 공시 대장(만료 이력 포함, 2026-07-23 기준 5,267건)을 1,000행/콜 페이지
순회로 받아 스냅샷 스키마로 변환한다. 구세대 원천과 달리 병해충 계열에도
유효기간·가격이 실려 있어 pest 공백(유효기간 0%·가격 0%)이 해소된다.

배경(2026-07-23 원천 전수 조사): keyless 내보내기(getDataFile.do)는 검색어
필수 + 5,000건 초과 다운로드 거부 로직이 있어 전량 덤프가 원천적으로 불가하고,
연간 CSV(pest 구 원천)는 유효기간·가격 컬럼이 없다. Grid OpenAPI가 유일한
전량+전필드 경로다. 다만 확인된 원천 주소가 HTTP-only라 인증값 노출 위험이
있으므로 기본값은 fail-closed다. 공급자가 HTTP-only 주소만 제공하고 운영자가
그 전송 위험을 승인한 경우에만 `MAFRA_ALLOW_HTTP_GRID=1`로 명시 허용한다.
상세: shared 조사 보고서 organic-materials-source-audit.

동작
- 전량 수집 → 개인정보 필드(대표자명 CEO_NM·사업장주소 BPLC_ADRES) 드롭 →
  중복 제거 → 검증 가드(총 건수 하한·계열 분포·필수 필드 충전율) 통과 시에만
  로컬 스냅샷(backend/data/organic_materials_snapshot.json)을 원자적으로 교체하고
  스냅샷 저장소(가격 스냅샷과 같은 루트)의 latest/organic-materials.json 에
  기록한다. 가드 실패 시 기존 스냅샷을 유지하고 종료 코드 1로 끝난다.
- 서빙: backend/routers/organic.py 가 스냅샷 우선 + 로컬 폴백으로 읽는다.
- 마지막 stdout 줄에 한 줄 요약(SUMMARY ok|fail ...)을 남긴다 — cron 성공/실패
  판정은 종료 코드 0 + "SUMMARY ok" 로 한다.

사용:
    .venv/bin/python scripts/collect_organic_materials_snapshot.py              # 수집+로컬+업로드
    .venv/bin/python scripts/collect_organic_materials_snapshot.py --dry-run    # 검증까지만
    .venv/bin/python scripts/collect_organic_materials_snapshot.py --limit-rows 30
        # 첫 페이지 일부만 받아 파싱 자가 점검 (가드·저장 없음, 1콜)

환경: backend/.env를 process env로 로드한다(이미 설정된 env가 우선).
필요 키: MAFRA_API_KEY. HTTP-only 원천을 쓰려면 MAFRA_ALLOW_HTTP_GRID=1.
(VPS 전송 시 ORFA_SNAPSHOT_PUSH)
주의: 엔드포인트 URL에 인증키가 들어가므로 예외 메시지는 키를 마스킹해 출력한다.
종료 코드: 수집·검증·저장 실패 시 1 (cron 로그에서 실패가 보이게).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

GRID_ID = "Grid_20200929000000000606_1"
# 공급자의 알려진 legacy 주소다. 기본 정책은 HTTPS-only이고, 공급자가 HTTP-only
# 주소만 제공하는 운영 현실을 수용할 때만 MAFRA_ALLOW_HTTP_GRID=1로 풀어준다.
GRID_BASE_URL = os.getenv("MAFRA_GRID_BASE_URL", "")
ALLOW_HTTP_GRID_ENV = "MAFRA_ALLOW_HTTP_GRID"
PAGE_SIZE = 1000
PAGE_RETRIES = 3
REQUEST_TIMEOUT = 30
SNAPSHOT_KIND = "organic-materials"
SNAPSHOT_PATH = REPO_ROOT / "backend" / "data" / "organic_materials_snapshot.json"
SOURCE_LABEL = "국립농산물품질관리원 유기농업자재 공시(농식품공공데이터포털)"
KST = timezone(timedelta(hours=9))

PEST_CATEGORY = "병해충 관리용"

# 검증 가드 하한 — 2026-07-23 실측(총 5,267 = soil 추정 ~3,700 / pest ~1,500,
# 유효기간 종료일 충전율 99.6~100%) 대비 보수적으로 잡는다. 원천이 이 밑으로
# 떨어지면 데이터 사고(부분 응답·스키마 변경)로 보고 기존 스냅샷을 지킨다.
MIN_TOTAL_ITEMS = 4500
MIN_SOIL_ITEMS = 3000
MIN_PEST_ITEMS = 700
MIN_FILL_RATES = {
    "disclosure_no": 0.99,
    "brand_name": 0.99,
    "producer": 0.95,
    "valid_to": 0.95,
}
MAX_UNKNOWN_TYPE_RATE = 0.01  # 자재구분(MTRIL_TYPE_NM)을 해석 못한 행 비율 상한


class CollectError(RuntimeError):
    """수집·검증 실패 — 메시지는 키 마스킹이 끝난 상태여야 한다."""


def _env_flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in {"1", "true", "yes", "on"}


def _grid_base_url_for_request() -> str:
    """인증값을 실어 요청할 base URL. HTTP는 owner-approved flag가 필요하다."""
    base_url = str(GRID_BASE_URL or "").strip().rstrip("/")
    parsed = urlsplit(base_url)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.hostname:
        raise CollectError(
            "원천 base URL 형식 이상: http(s) scheme과 hostname이 필요함"
        )
    if parsed.username or parsed.password:
        raise CollectError("원천 base URL에 사용자정보를 포함할 수 없음")
    if scheme == "http" and not _env_flag(ALLOW_HTTP_GRID_ENV):
        raise CollectError(
            "원천 전송 보안 미충족: MAFRA Grid HTTPS endpoint 또는 "
            f"{ALLOW_HTTP_GRID_ENV}=1 명시 허용이 필요함 "
            "(기존 스냅샷 유지, 기본값은 HTTP 인증값 전송 차단)"
        )
    return base_url


def _load_backend_env() -> None:
    """backend/.env를 os.environ에 로드한다. 이미 있는 값은 덮지 않는다."""
    env_path = REPO_ROOT / "backend" / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key and key not in os.environ:
            os.environ[key] = value.strip()


def _mask_key(text: str, api_key: str) -> str:
    """예외·로그 문자열에서 인증키를 가린다(요청 URL에 키가 포함되는 구조)."""
    if api_key:
        return text.replace(api_key, "***")
    return text


def _compact(value: Any) -> str:
    return str(value or "").strip()


def _date8(value: Any) -> str:
    """날짜를 YYYYMMDD 8자리로 정규화. 해석 불가면 빈 문자열(결측 취급)."""
    digits = re.sub(r"\D", "", _compact(value))
    return digits if len(digits) == 8 else ""


def fetch_all_rows(api_key: str, limit_rows: int | None = None) -> tuple[list[dict[str, Any]], int]:
    """Grid OpenAPI 전량 페이지 순회. (원본 행 목록, 원천 totalCnt) 반환.

    페이지별 재시도(PAGE_RETRIES) 후에도 실패하면 CollectError — 부분 수집분으로
    스냅샷을 교체하지 않기 위해 전량 아니면 실패로 취급한다.
    """
    import requests  # 지연 import: 테스트에서 fetch 자체를 몽키패치하기 쉽게

    base_url = _grid_base_url_for_request()
    rows: list[dict[str, Any]] = []
    total_cnt: int | None = None
    start = 1
    while True:
        end = start + PAGE_SIZE - 1
        if limit_rows is not None:
            end = min(end, limit_rows)
        url = f"{base_url}/{api_key}/json/{GRID_ID}/{start}/{end}"
        payload: dict[str, Any] | None = None
        last_error = ""
        for attempt in range(1, PAGE_RETRIES + 1):
            try:
                response = requests.get(url, timeout=REQUEST_TIMEOUT, allow_redirects=False)
                status_code = int(getattr(response, "status_code", 200))
                if not 200 <= status_code < 300:
                    raise CollectError(f"HTTP status {status_code} (redirect 포함 비-2xx 차단)")
                response.raise_for_status()
                payload = response.json()
                break
            except Exception as e:  # noqa: BLE001 — 원인 불문 재시도, 메시지는 마스킹
                last_error = _mask_key(f"{type(e).__name__}: {e}", api_key)
                if attempt < PAGE_RETRIES:
                    time.sleep(2 * attempt)
        if payload is None:
            raise CollectError(f"페이지 {start}-{end} 요청 실패({PAGE_RETRIES}회): {last_error}")

        grid = payload.get(GRID_ID)
        if not isinstance(grid, dict):
            raise CollectError(f"페이지 {start}-{end} 응답에 {GRID_ID} 블록이 없음")
        result = grid.get("result") or {}
        code = _compact(result.get("code"))
        if code != "INFO-000":
            # INFO-100 이면 활용신청 승인 만료 신호 — 오너 재신청 필요.
            raise CollectError(f"원천 오류 코드 {code}: {_compact(result.get('message'))}")
        page_total = int(grid.get("totalCnt") or 0)
        if total_cnt is None:
            total_cnt = page_total
        elif page_total != total_cnt:
            raise CollectError(f"페이지 간 totalCnt 불일치: {total_cnt} → {page_total} (수집 중 원천 변경)")

        page_rows = grid.get("row") or []
        if not isinstance(page_rows, list):
            raise CollectError(f"페이지 {start}-{end} row 형식 이상")
        rows.extend(r for r in page_rows if isinstance(r, dict))

        if limit_rows is not None and len(rows) >= limit_rows:
            return rows[:limit_rows], total_cnt
        if end >= total_cnt or not page_rows:
            if len(rows) < total_cnt:
                raise CollectError(f"전량 미달: 수신 {len(rows)} / 원천 {total_cnt}")
            return rows, total_cnt
        start = end + 1


def transform_row(row: dict[str, Any]) -> dict[str, str]:
    """Grid 행 → 스냅샷 아이템. 개인정보 필드(CEO_NM·BPLC_ADRES)는 싣지 않는다.

    필드 호환: 기존 스냅샷 스키마(disclosure_id/no, category, material_type,
    brand_name, registered_at, valid_from/to, price, producer, agency, usage_type)
    를 유지한다. 구세대 pest 행에만 있던 data_reference_date 는 새 행에 없다
    (실제 유효기간이 있으므로 불필요 — 서빙 쪽이 폴백으로만 해석).
    """
    raw_type = _compact(row.get("MTRIL_TYPE_NM"))
    if "병해충" in raw_type:
        usage_type, category = "pest", PEST_CATEGORY
    else:
        # "토양개량 및 작물생육" 계열. 신규 구분값이 나타나도 soil 로 흡수하되
        # unknown 비율 가드(MAX_UNKNOWN_TYPE_RATE)에서 걸러 사람이 확인한다.
        usage_type, category = "soil", raw_type
    return {
        "disclosure_id": _compact(row.get("PBLNTF_ID")),
        "disclosure_no": _compact(row.get("PBLNTF_NO")),
        "category": category,
        "material_type": _compact(row.get("MTRIL_NM")),
        "brand_name": _compact(row.get("PRODUCT_NM")),
        "registered_at": _date8(row.get("PBLNTF_REGST_DE")),
        "valid_from": _date8(row.get("PBLNTF_BEGIN_DE")),
        "valid_to": _date8(row.get("PBLNTF_END_DE")),
        "price": _compact(row.get("PRODUCT_PC")),
        "producer": _compact(row.get("CMPNY_NM")),
        "agency": _compact(row.get("MANAGE_INSTT_NM")),
        "usage_type": usage_type,
    }


def _is_unknown_type(row: dict[str, Any]) -> bool:
    raw_type = _compact(row.get("MTRIL_TYPE_NM"))
    return not ("병해충" in raw_type or "토양" in raw_type)


def build_items(rows: list[dict[str, Any]]) -> tuple[list[dict[str, str]], dict[str, int]]:
    """행 변환 + 중복 제거. 공시ID(없으면 공시번호+상표명) 기준 첫 행만 취한다.

    원천은 최신 등록이 앞이라 첫 행 유지 = 최신본 유지다.
    """
    items: list[dict[str, str]] = []
    seen: set[str] = set()
    duplicates = 0
    unknown_type = 0
    for row in rows:
        if _is_unknown_type(row):
            unknown_type += 1
        item = transform_row(row)
        key = item["disclosure_id"] or f"no:{item['disclosure_no']}|{item['brand_name']}"
        if key in seen:
            duplicates += 1
            continue
        seen.add(key)
        items.append(item)
    return items, {"duplicates": duplicates, "unknown_type": unknown_type}


def _fill_rate(items: list[dict[str, str]], field: str) -> float:
    if not items:
        return 0.0
    return sum(1 for item in items if item.get(field)) / len(items)


def _is_valid_today(item: dict[str, str], today8: str) -> bool:
    start, end = item.get("valid_from", ""), item.get("valid_to", "")
    if len(end) != 8:
        return False
    return today8 <= end and (len(start) != 8 or start <= today8)


def validate_items(items: list[dict[str, str]], stats: dict[str, int]) -> list[str]:
    """검증 가드 — 위반 목록 반환(빈 목록이면 통과). 실패 시 스냅샷 교체 금지."""
    failures: list[str] = []
    total = len(items)
    if total < MIN_TOTAL_ITEMS:
        failures.append(f"총 건수 하한 미달: {total} < {MIN_TOTAL_ITEMS}")
    usage_counts = Counter(item["usage_type"] for item in items)
    if usage_counts.get("soil", 0) < MIN_SOIL_ITEMS:
        failures.append(f"soil 계열 하한 미달: {usage_counts.get('soil', 0)} < {MIN_SOIL_ITEMS}")
    if usage_counts.get("pest", 0) < MIN_PEST_ITEMS:
        failures.append(f"pest 계열 하한 미달: {usage_counts.get('pest', 0)} < {MIN_PEST_ITEMS}")
    for field, minimum in MIN_FILL_RATES.items():
        rate = _fill_rate(items, field)
        if rate < minimum:
            failures.append(f"{field} 충전율 미달: {rate:.1%} < {minimum:.0%}")
    if total and stats.get("unknown_type", 0) / total > MAX_UNKNOWN_TYPE_RATE:
        failures.append(
            f"자재구분 미해석 행 과다: {stats['unknown_type']}/{total} > {MAX_UNKNOWN_TYPE_RATE:.0%}"
        )
    return failures


def load_previous_items() -> list[dict[str, Any]]:
    try:
        with SNAPSHOT_PATH.open(encoding="utf-8") as f:
            payload = json.load(f)
    except Exception:  # noqa: BLE001 — 이전 스냅샷 부재·훼손이면 diff 없이 진행
        return []
    items = payload.get("items") if isinstance(payload, dict) else None
    return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []


def diff_counts(old_items: list[dict[str, Any]], new_items: list[dict[str, str]]) -> dict[str, int]:
    """일간 변화 요약 — 공시번호 기준(구·신세대 모두 보유한 안정 키).

    dropped 는 대장에서 사라진 건(공시 취소·정비 추정 — 전용 공개 데이터셋이
    없어 diff 로만 관찰 가능). Storage history/ 사본이 일별 근거를 남긴다.
    """
    old_nos = {_compact(item.get("disclosure_no")) for item in old_items} - {""}
    new_nos = {_compact(item.get("disclosure_no")) for item in new_items} - {""}
    return {"new": len(new_nos - old_nos), "dropped": len(old_nos - new_nos)}


def build_payload(items: list[dict[str, str]], now_kst: datetime) -> dict[str, Any]:
    today8 = now_kst.strftime("%Y%m%d")
    usage_counts = Counter(item["usage_type"] for item in items)
    return {
        "data_date": now_kst.strftime("%Y-%m-%d"),
        "source": SOURCE_LABEL,
        "collected_at": now_kst.isoformat(timespec="seconds"),
        "counts": {
            "total": len(items),
            "soil": usage_counts.get("soil", 0),
            "pest": usage_counts.get("pest", 0),
            "valid_today": sum(1 for item in items if _is_valid_today(item, today8)),
        },
        "items": items,
    }


def write_local_snapshot(payload: dict[str, Any]) -> None:
    """로컬 스냅샷 원자 교체 — 쓰다 만 파일이 서빙되는 일이 없게 tmp→replace."""
    tmp_path = SNAPSHOT_PATH.with_suffix(".json.tmp")
    with tmp_path.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp_path, SNAPSHOT_PATH)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true", help="수집·검증까지만 (로컬·Storage 미변경)")
    parser.add_argument("--skip-upload", action="store_true", help="로컬 스냅샷만 갱신 (Storage 미업로드)")
    parser.add_argument(
        "--limit-rows", type=int, default=None,
        help="첫 페이지 N행만 받아 파싱 점검 (가드·저장 없는 강제 dry-run, 1콜)",
    )
    args = parser.parse_args()

    _load_backend_env()
    api_key = os.getenv("MAFRA_API_KEY", "").strip()
    if not api_key or "여기에" in api_key or api_key.upper().startswith("YOUR_"):
        print("MAFRA_API_KEY 가 설정되지 않았습니다 (backend/.env)")
        print("SUMMARY fail reason=missing_api_key")
        return 1

    started = time.monotonic()
    now_kst = datetime.now(KST)
    try:
        rows, total_cnt = fetch_all_rows(api_key, limit_rows=args.limit_rows)
    except CollectError as e:
        print(f"수집 실패: {e}")
        print("SUMMARY fail reason=fetch")
        return 1
    print(f"수집 완료: 수신 {len(rows)}행 / 원천 totalCnt {total_cnt} ({time.monotonic() - started:.1f}s)")

    items, stats = build_items(rows)
    if stats["duplicates"]:
        print(f"중복 제거: {stats['duplicates']}건 (공시ID 기준 첫 행 유지)")

    if args.limit_rows is not None:
        sample = json.dumps(items[0], ensure_ascii=False) if items else "(없음)"
        print(f"limit-rows 점검 모드 — 변환 {len(items)}건, 첫 아이템: {sample}")
        print("SUMMARY ok mode=limit-rows")
        return 0

    failures = validate_items(items, stats)
    if failures:
        for failure in failures:
            print(f"검증 실패: {failure}")
        print("기존 스냅샷을 유지합니다 (교체·업로드 생략).")
        print(f"SUMMARY fail reason=validation({len(failures)})")
        return 1

    payload = build_payload(items, now_kst)
    counts = payload["counts"]
    pest_items = [item for item in items if item["usage_type"] == "pest"]
    pest_valid_to_fill = _fill_rate(pest_items, "valid_to")
    price_fill = _fill_rate(items, "price")
    delta = diff_counts(load_previous_items(), items)

    if args.dry_run:
        print("dry-run — 로컬·Storage 를 변경하지 않습니다.")
        print(
            f"SUMMARY ok mode=dry-run total={counts['total']} soil={counts['soil']} "
            f"pest={counts['pest']} valid_today={counts['valid_today']} new=+{delta['new']} dropped=-{delta['dropped']}"
        )
        return 0

    try:
        write_local_snapshot(payload)
    except Exception as e:  # noqa: BLE001
        print(f"로컬 스냅샷 쓰기 실패: {_mask_key(f'{type(e).__name__}: {e}', api_key)}")
        print("SUMMARY fail reason=local_write")
        return 1

    upload_state = "skipped"
    if not args.skip_upload:
        try:
            # env 로드 후 지연 import — backend.config(Settings)가 필수 env를 요구한다.
            from backend.api import price_store

            price_store.save_snapshot(SNAPSHOT_KIND, payload)
            loaded = price_store.load_snapshot(SNAPSHOT_KIND)
            if not loaded or len((loaded[0].get("items") or [])) != len(items):
                print("업로드 검증 실패 — load_snapshot 회수 건수가 다릅니다")
                print("SUMMARY fail reason=upload_verify")
                return 1
            upload_state = "ok"
        except Exception as e:  # noqa: BLE001
            print(f"Storage 업로드 실패: {_mask_key(f'{type(e).__name__}: {e}', api_key)}")
            print("SUMMARY fail reason=upload")
            return 1

    print(
        f"SUMMARY ok data_date={payload['data_date']} total={counts['total']} soil={counts['soil']} "
        f"pest={counts['pest']} valid_today={counts['valid_today']} "
        f"pest_valid_to_fill={pest_valid_to_fill:.1%} price_fill={price_fill:.1%} "
        f"new=+{delta['new']} dropped=-{delta['dropped']} upload={upload_state} ({time.monotonic() - started:.1f}s)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
