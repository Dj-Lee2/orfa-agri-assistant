"""KAMIS 농축수산물 품목·등급 코드표(15번 productInfo) → JSON 동기화 스크립트.

배경(2026-07 API 감사 15번 항목): 시세 품목 코드는 손수 만든 eco_items.json에만
있었고 원천 코드표(productInfo)와 대조 절차가 없었다. 비료 작물코드표 오염 사고
(F1, sync_frtlzr_crop_codes.py 참조)와 같은 드리프트를 막기 위해 코드표를 원천
동기화 방식으로 교체한다.

산출물 두 개를 함께 재생성한다:
- backend/api/data/kamis_product_codes.json — 코드표 전량(수산물 포함, 원천 그대로)
- backend/api/data/eco_items.json — 친환경 조사 품목 카탈로그(eco 단위가 기재된
  행 + 보정 목록). 수산물(600)은 유기농업 포털 범위 밖이라 제외(형님 결정 2026-07-06).

실행: backend/.env 에 KAMIS_CERT_KEY/ID 설정 후
  python -m backend.scripts.sync_kamis_product_codes [--dry-run]
"""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.api.external_http import get_with_retries

DATA_DIR = Path(__file__).resolve().parent.parent / "api" / "data"
CODES_PATH = DATA_DIR / "kamis_product_codes.json"
ECO_ITEMS_PATH = DATA_DIR / "eco_items.json"

# 원천 코드표에 eco 단위가 비어 있지만 친환경 조사 데이터가 실재하는 품목 보정.
# 당근: 2026-07-23 실측 — productInfo eco_unit 미기재인데 periodEcoPriceList
# 07/08 등급 모두 유효 가격 81·93건 반환. 원천 표기 누락으로 판단해 유지한다.
ECO_EXTRA_ITEMS = [
    {
        "cat_code": "200",
        "cat_name": "채소류",
        "item_code": "232",
        "item_name": "당근",
        "kind_code": "00",
        "kind_name": "당근",
        "unit": "500g",
        "grade_codes": ["07", "08"],
    },
]

# 검증 가드 하한 — 원천 스키마 변경·부분 응답이면 기존 파일을 유지한다.
MIN_TOTAL_ROWS = 150
MIN_ECO_ROWS = 40
REQUIRED_CATEGORIES = {"100", "200", "300", "400", "600"}
VALID_ECO_GRADES = {"07", "08", "09"}


def _s(value) -> str:
    """KAMIS JSON은 빈 값을 빈 리스트([])로 준다 — 문자열로 강제한다."""
    if value is None or isinstance(value, (list, dict)):
        return ""
    return str(value).strip()


def _codes(value) -> list[str]:
    """"04,05" 형태의 등급코드 묶음을 리스트로 푼다."""
    return [code.strip() for code in _s(value).split(",") if code.strip()]


def _unit(size, unit) -> str:
    size_s, unit_s = _s(size), _s(unit)
    if not size_s and not unit_s:
        return ""
    return f"{size_s}{unit_s}"


def fetch_product_info(cert_key: str, cert_id: str) -> list[dict]:
    """productInfo(코드표) 전량을 한 콜로 수집한다."""
    from backend.api.kamis import KAMIS_BASE_URL, _get_session

    params = {
        "action": "productInfo",
        "p_cert_key": cert_key,
        "p_cert_id": cert_id,
        "p_returntype": "json",
    }
    resp = get_with_retries(KAMIS_BASE_URL, params=params, timeout=30, session=_get_session())
    resp.raise_for_status()
    payload = resp.json()
    error_code = _s(payload.get("error_code"))
    if error_code != "000":
        raise RuntimeError(f"productInfo 실패: error_code={error_code}")
    rows = payload.get("info")
    if not isinstance(rows, list):
        raise RuntimeError(f"productInfo info가 list가 아님: {type(rows)}")
    return rows


def normalize_rows(rows: list[dict]) -> list[dict]:
    """원천 행을 저장 형식으로 정규화한다(수산물 포함 전량 보존)."""
    normalized = []
    for row in rows:
        normalized.append({
            "category_code": _s(row.get("itemcategorycode")),
            "category_name": _s(row.get("itemcategoryname")),
            "item_code": _s(row.get("itemcode")),
            "item_name": _s(row.get("itemname")),
            "kind_code": _s(row.get("kindcode")),
            "kind_name": _s(row.get("kindname")),
            "wholesale_unit": _unit(row.get("wholesale_unitsize"), row.get("wholesale_unit")),
            "retail_unit": _unit(row.get("retail_unitsize"), row.get("retail_unit")),
            "eco_unit": _unit(row.get("eco_unitsize"), row.get("eco_unit")),
            "wholesale_rank_codes": _codes(row.get("whole_productrankcode")),
            "retail_rank_codes": _codes(row.get("retail_productrankcode")),
            "eco_grade_codes": _codes(row.get("new_natreu_productrankcode")),
        })
    return normalized


def derive_eco_items(items: list[dict]) -> list[dict]:
    """eco 단위가 기재된 행 + 보정 목록으로 친환경 카탈로그를 만든다.

    수산물(600)은 제외한다. 원천에서 사라진 품목(예: 감귤 — 2026-07-23 실측
    데이터 없음 확인)은 자동으로 떨어진다.
    """
    eco_entries = []
    seen = set()
    for item in items:
        if item["category_code"] == "600" or not item["eco_unit"]:
            continue
        grade_codes = [c for c in item["eco_grade_codes"] if c in VALID_ECO_GRADES]
        if not grade_codes:
            continue
        eco_entries.append({
            "cat_code": item["category_code"],
            "cat_name": item["category_name"],
            "item_code": item["item_code"],
            "item_name": item["item_name"],
            "kind_code": item["kind_code"],
            "kind_name": item["kind_name"],
            "unit": item["eco_unit"],
            "grade_codes": grade_codes,
        })
        seen.add((item["item_code"], item["kind_code"]))

    for extra in ECO_EXTRA_ITEMS:
        if (extra["item_code"], extra["kind_code"]) not in seen:
            eco_entries.append(dict(extra))

    eco_entries.sort(key=lambda e: (e["cat_code"], e["item_code"], e["kind_code"]))
    return eco_entries


def validate(items: list[dict], eco_entries: list[dict]) -> list[str]:
    """검증 가드 — 위반 목록을 반환한다(비어 있으면 통과)."""
    problems = []
    if len(items) < MIN_TOTAL_ROWS:
        problems.append(f"총 행수 {len(items)} < {MIN_TOTAL_ROWS}")

    categories = {item["category_code"] for item in items}
    missing = REQUIRED_CATEGORIES - categories
    if missing:
        problems.append(f"누락 부류: {sorted(missing)}")

    keys = [(item["item_code"], item["kind_code"]) for item in items]
    duplicated = {key for key in keys if keys.count(key) > 1}
    if duplicated:
        problems.append(f"중복 (품목,품종) 코드: {sorted(duplicated)[:5]}")

    incomplete = [
        item for item in items
        if not (item["category_code"] and item["item_code"] and item["item_name"] and item["kind_code"])
    ]
    if len(incomplete) > len(items) * 0.01:
        problems.append(f"필수 코드 결측 행 {len(incomplete)}건 (>1%)")

    if len(eco_entries) < MIN_ECO_ROWS:
        problems.append(f"친환경 품목 {len(eco_entries)} < {MIN_ECO_ROWS}")
    for entry in eco_entries:
        bad = [c for c in entry["grade_codes"] if c not in VALID_ECO_GRADES]
        if bad:
            problems.append(f"미지의 친환경 등급코드 {bad} ({entry['item_name']})")
    return problems


def build_codes_payload(items: list[dict]) -> dict:
    return {
        "source": "KAMIS 농축수산물 품목 및 등급 코드표 (xml.do?action=productInfo)",
        "note": "시세 조회용 원천 코드표. eco_items.json은 이 표의 eco 단위 기재 행에서 파생된다.",
        "synced_at": date.today().isoformat(),
        "total_count": len(items),
        "items": items,
    }


def _write_json(path: Path, payload) -> None:
    tmp_path = path.with_suffix(".tmp")
    tmp_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    tmp_path.replace(path)


def _load_credentials() -> tuple[str, str]:
    import os

    cert_key = os.getenv("KAMIS_CERT_KEY", "")
    cert_id = os.getenv("KAMIS_CERT_ID", "")
    if not cert_key or not cert_id:
        env_path = Path(__file__).resolve().parent.parent / ".env"
        if env_path.exists():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("KAMIS_CERT_KEY=") and not cert_key:
                    cert_key = line.split("=", 1)[1].strip()
                if line.startswith("KAMIS_CERT_ID=") and not cert_id:
                    cert_id = line.split("=", 1)[1].strip()
    if not cert_key or not cert_id:
        raise SystemExit("KAMIS_CERT_KEY / KAMIS_CERT_ID 가 설정되지 않았습니다.")
    return cert_key, cert_id


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="검증까지만 수행하고 파일을 쓰지 않는다")
    args = parser.parse_args()

    cert_key, cert_id = _load_credentials()
    print("KAMIS 코드표(productInfo) 수집 중...")
    rows = fetch_product_info(cert_key, cert_id)
    items = normalize_rows(rows)
    eco_entries = derive_eco_items(items)

    problems = validate(items, eco_entries)
    if problems:
        for problem in problems:
            print(f"검증 실패: {problem}")
        print("SUMMARY fail reason=validation")
        return 1

    eco_only = sum(1 for item in items if item["eco_unit"] and item["category_code"] != "600")
    print(
        f"코드표 {len(items)}행 (부류 {len({i['category_code'] for i in items})}개) / "
        f"친환경 파생 {eco_only}행 + 보정 {len(eco_entries) - eco_only}행 = {len(eco_entries)}품목"
    )
    if args.dry_run:
        print("SUMMARY ok dry_run=1")
        return 0

    _write_json(CODES_PATH, build_codes_payload(items))
    _write_json(ECO_ITEMS_PATH, eco_entries)
    print(f"저장 완료: {CODES_PATH}")
    print(f"저장 완료: {ECO_ITEMS_PATH}")
    print(f"SUMMARY ok total={len(items)} eco={len(eco_entries)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
