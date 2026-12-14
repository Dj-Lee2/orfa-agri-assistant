"""
병해충 CSV 데이터를 pests 테이블에 임포트하는 스크립트 (psycopg 직결).
실행: python -m backend.scripts.import_pests
"""
import csv
import io
import re
import json
import sys
from pathlib import Path

# 프로젝트 루트를 path에 추가
sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.db import pool


CSV_PATH = Path(__file__).resolve().parent.parent.parent / "농림수산식품교육문화정보원_작물농업 병해충 잡초 정보_20190925.csv"


def clean_html(text: str) -> str:
    """HTML 태그 제거 및 텍스트 정리."""
    if not text:
        return ""
    text = re.sub(r'<br\s*/?>', '\n', text, flags=re.IGNORECASE)
    text = re.sub(r'<[^>]+>', '', text)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()


def parse_title(title: str) -> tuple[str, str]:
    """제목에서 작물명과 병해충명 추출. '작물(병해충)' 형태."""
    title = title.strip()
    # '감자-잎말림바이러스(...)' 같은 특수 케이스 처리
    m = re.match(r'^(.+?)-(.+?)\((.+?)\)$', title)
    if m:
        return m.group(1).strip(), f"{m.group(2).strip()} ({m.group(3).strip()})"
    # 일반 '작물(병해충)' 패턴
    m = re.match(r'^(.+?)\((.+?)\)$', title)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    return "", title


def parse_csv() -> list[dict]:
    """CSV를 파싱하여 레코드 리스트 반환."""
    with open(CSV_PATH, 'rb') as f:
        raw = f.read()
    text = raw.decode('cp949', errors='replace')

    reader = csv.reader(io.StringIO(text))
    next(reader)

    records = []
    for row in reader:
        if not row or len(row) < 3:
            continue

        title = row[1].strip() if len(row) > 1 else ""
        crop_name, pest_name = parse_title(title)
        summary = clean_html(row[2]) if len(row) > 2 else ""

        # 서브제목/서브내용 쌍 추출
        sections = []
        for i in range(3, min(len(row), 13), 2):
            sub_title = row[i].strip() if i < len(row) else ""
            sub_content = clean_html(row[i + 1]) if i + 1 < len(row) else ""
            if sub_title or sub_content:
                sections.append({"title": sub_title, "content": sub_content})

        registered_at = row[13].strip() if len(row) > 13 and row[13].strip() else None

        records.append({
            "crop_name": crop_name,
            "pest_name": pest_name,
            "summary": summary,
            "sections": sections,
            "registered_at": registered_at,
        })

    return records


def import_to_db(records: list[dict]):
    """pests 테이블에 배치 삽입."""
    # 기존 데이터 삭제 (재실행 시 중복 방지)
    pool.execute("DELETE FROM pests")
    print("기존 데이터 삭제 완료")

    # 배치 삽입 (50건씩)
    batch_size = 50
    total = 0
    insert_sql = (
        "INSERT INTO pests (crop_name, pest_name, summary, sections, registered_at) "
        "VALUES (%s, %s, %s, %s, %s)"
    )
    for i in range(0, len(records), batch_size):
        batch = records[i:i + batch_size]
        pool.executemany(
            insert_sql,
            [
                [
                    r["crop_name"],
                    r["pest_name"],
                    r["summary"],
                    json.dumps(r["sections"], ensure_ascii=False),
                    r["registered_at"],
                ]
                for r in batch
            ],
        )
        total += len(batch)
        print(f"  {total}/{len(records)} 건 삽입됨")

    print(f"\n임포트 완료: 총 {total}건")


if __name__ == "__main__":
    print("CSV 파싱 중...")
    records = parse_csv()
    print(f"파싱 완료: {len(records)}건")

    # 샘플 출력
    for r in records[:3]:
        print(f"  {r['crop_name']} - {r['pest_name']} (섹션 {len(r['sections'])}개)")

    print("\nDB에 임포트 중...")
    import_to_db(records)
