"""
흙토람 작물코드 목록 API → 비료처방 작물코드표 JSON 동기화 스크립트.

배경(2026-07 흙토람 비료처방 V2 개편): 구 하드코딩 252 코드표가 원천과 어긋나
crop_Code=01005('콩')가 다른 작물 처방으로 응답되는 사고가 실증됐다(API 감사 F1).
이 스크립트는 작물코드 목록 API(SoilEnviron_cropInfo/getCropInfo)를 전 페이지
순회해 backend/api/data/frtlzr_crop_codes.json 을 재생성한다.

실행: DATA_GO_KR_API_KEY 환경변수 설정 후
  python -m backend.scripts.sync_frtlzr_crop_codes
"""
import json
import os
import sys
import time
from datetime import date
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.api import safe_xml as ET
from backend.api.external_http import get_with_retries

CROP_INFO_URL = "https://apis.data.go.kr/1390802/SoilEnviron_cropInfo/getCropInfo"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "api" / "data" / "frtlzr_crop_codes.json"
PAGE_SIZE = 100


def _text(element, tag: str) -> str:
    el = element.find(tag)
    return el.text.strip() if el is not None and el.text else ""


def fetch_all_crops(api_key: str) -> list[dict]:
    """getCropInfo 전 페이지를 순회해 작물코드 전체를 수집한다."""
    crops: list[dict] = []
    page = 1
    total = None
    while True:
        url = (
            f"{CROP_INFO_URL}?serviceKey={quote(api_key, safe='')}"
            f"&Page_No={page}&Page_Size={PAGE_SIZE}"
        )
        resp = get_with_retries(url, timeout=20)
        resp.raise_for_status()
        root = ET.fromstring(resp.text)

        result_code = root.findtext(".//result_Code") or ""
        if result_code != "200":
            raise RuntimeError(f"getCropInfo page={page} 실패: result_Code={result_code}")

        total = int(root.findtext(".//total_Count") or "0")
        items = root.findall(".//item")
        if not items:
            break
        for item in items:
            crops.append({
                "no": int(_text(item, "no") or "0"),
                "category_code": _text(item, "crop_Se_Cd"),
                "category": _text(item, "crop_Se_Nm"),
                "code": _text(item, "crop_Cd"),
                "name": _text(item, "crop_Nm"),
            })
        print(f"  page {page}: {len(items)}건 (누적 {len(crops)}/{total})")
        if len(crops) >= total:
            break
        page += 1
        time.sleep(0.3)

    if total is not None and len(crops) != total:
        raise RuntimeError(f"수집 건수 불일치: {len(crops)} != total_Count {total}")
    return crops


def build_payload(crops: list[dict]) -> dict:
    """카테고리(crop_Se_Cd)별로 묶어 저장 형식을 만든다. 원천 no 순서를 보존한다."""
    duplicated = {c["code"] for c in crops if sum(1 for x in crops if x["code"] == c["code"]) > 1}
    if duplicated:
        raise RuntimeError(f"중복 작물코드 발견: {sorted(duplicated)}")

    categories: dict[str, dict] = {}
    for crop in sorted(crops, key=lambda c: (c["category_code"], c["no"])):
        cat = categories.setdefault(crop["category_code"], {
            "code": crop["category_code"],
            "name": crop["category"],
            "crops": [],
        })
        cat["crops"].append({"code": crop["code"], "name": crop["name"]})

    return {
        "source": "국립농업과학원 흙토람 작물코드 목록 API (SoilEnviron_cropInfo/getCropInfo)",
        "note": "비료사용처방 V2(SoilEnviron_FrtlzrUse_V2) 작물코드표. 구 V1 코드와 호환되지 않는다.",
        "synced_at": date.today().isoformat(),
        "total_count": len(crops),
        "categories": [categories[k] for k in sorted(categories)],
    }


def main() -> None:
    api_key = os.getenv("DATA_GO_KR_API_KEY", "")
    if not api_key:
        # backend/.env 폴백 (로컬 실행 편의)
        env_path = Path(__file__).resolve().parent.parent / ".env"
        if env_path.exists():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATA_GO_KR_API_KEY="):
                    api_key = line.split("=", 1)[1].strip()
    if not api_key:
        raise SystemExit("DATA_GO_KR_API_KEY 가 설정되지 않았습니다.")

    print("작물코드 목록 수집 중...")
    crops = fetch_all_crops(api_key)
    payload = build_payload(crops)
    OUTPUT_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"저장 완료: {OUTPUT_PATH} (작물 {payload['total_count']}종, "
          f"카테고리 {len(payload['categories'])}개)")


if __name__ == "__main__":
    main()
