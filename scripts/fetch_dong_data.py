"""
전국 읍면동 데이터 수집 스크립트 (재시도 로직 포함)
- 로컬(한국 IP)에서 실행하여 행정표준코드 API로부터 읍면동 데이터를 수집
- 결과를 backend/api/dong_data.json에 저장
- 이미 수집된 데이터가 있으면 이어서 수집 (재시작 안전)
"""
# ruff: noqa: E402
import os
import sys
import json
import time
import requests
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
load_dotenv(ROOT / "backend" / ".env")

from backend.api.address_static import SIGUNGU_DATA

BASE_URL = "http://apis.data.go.kr/1741000/StanReginCd/getStanReginCdList"
OUTPUT_PATH = ROOT / "backend" / "api" / "dong_data.json"
MAX_RETRIES = 3


def call_api(locatadd_nm: str, num_of_rows: int = 1000, page_no: int = 1) -> dict | None:
    api_key = os.getenv("DATA_GO_KR_API_KEY", "")
    params = {
        "ServiceKey": api_key,
        "type": "json",
        "pageNo": str(page_no),
        "numOfRows": str(num_of_rows),
        "flag": "Y",
        "locatadd_nm": locatadd_nm,
    }

    for attempt in range(MAX_RETRIES):
        try:
            resp = requests.get(BASE_URL, params=params, timeout=30)
            resp.raise_for_status()
            data = resp.json()

            std = data.get("StanReginCd", [])
            if len(std) < 2:
                return {"rows": [], "total": 0}

            head = std[0].get("head", [{}])
            total = 0
            for h in head:
                if "totalCount" in h:
                    total = int(h["totalCount"])

            rows = std[1].get("row", [])
            return {"rows": rows, "total": total}
        except Exception as e:
            if attempt < MAX_RETRIES - 1:
                wait = (attempt + 1) * 5
                print(f"    재시도 {attempt+1}/{MAX_RETRIES} ({wait}초 대기)... ({e})")
                time.sleep(wait)
            else:
                print(f"    최종 실패: {e}")
                return None


def get_dong_for_sigungu(full_address: str) -> list[dict]:
    first = call_api(full_address)
    if first is None:
        return []

    all_rows = list(first["rows"])
    total = first["total"]

    page = 2
    while len(all_rows) < total:
        more = call_api(full_address, page_no=page)
        if not more or not more["rows"]:
            break
        all_rows.extend(more["rows"])
        page += 1

    items = []
    seen = set()
    for row in all_rows:
        umd_cd = row.get("umd_cd", "")
        ri_cd = row.get("ri_cd", "")
        region_cd = row.get("region_cd", "")
        if umd_cd != "000" and ri_cd == "00" and region_cd not in seen:
            seen.add(region_cd)
            items.append({
                "code": region_cd,
                "name": row.get("locallow_nm", ""),
                "full_address": row.get("locatadd_nm", ""),
            })
    return items


def main():
    # 기존 데이터 로드 (이어서 수집)
    dong_data = {}
    if OUTPUT_PATH.exists():
        with open(OUTPUT_PATH, encoding="utf-8") as f:
            dong_data = json.load(f)
        print(f"기존 데이터: {len(dong_data)}개 시군구 로드됨")

    total_count = sum(len(v) for v in dong_data.values())
    error_count = 0

    for sido_name, sigungu_list in SIGUNGU_DATA.items():
        print(f"\n=== {sido_name} ({len(sigungu_list)}개 시군구) ===")
        for sg in sigungu_list:
            addr = sg["full_address"]
            if addr in dong_data:
                print(f"  {addr}... 이미 수집됨 ({len(dong_data[addr])}개)")
                continue

            print(f"  {addr}...", end=" ", flush=True)
            items = get_dong_for_sigungu(addr)
            if items:
                dong_data[addr] = items
                total_count += len(items)
                print(f"{len(items)}개")
                # 중간 저장
                with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
                    json.dump(dong_data, f, ensure_ascii=False)
            else:
                error_count += 1
                print("실패")
            time.sleep(0.5)

    # 최종 저장 (pretty)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(dong_data, f, ensure_ascii=False, indent=2)

    print(f"\n완료! {len(dong_data)}개 시군구, 총 {total_count}개 읍면동")
    print(f"실패: {error_count}개")


if __name__ == "__main__":
    main()
