"""PDF 파일을 로컬 서빙 디렉토리(ORFA_PDF_DIR)에 설치.

- 한글 파일명을 안전한 해시 키로 변환해 복사
- 매핑 정보를 backend/api/data/pdf_map.json에 저장
"""
# ruff: noqa: E402
import hashlib
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
load_dotenv(ROOT / "backend" / ".env")

SOURCE_DIR = ROOT / "data" / "pdfs"
MAP_PATH = ROOT / "backend" / "api" / "data" / "pdf_map.json"


def safe_key(filename: str) -> str:
    """파일명을 짧은 해시 + 확장자로 변환 (기존 업로드분과 동일 규칙 — md5 12자)."""
    h = hashlib.md5(filename.encode("utf-8")).hexdigest()[:12]
    return f"{h}.pdf"


def main() -> int:
    from backend.config import settings

    dest_root = Path(settings.pdf_dir).expanduser()
    dest_root.mkdir(parents=True, exist_ok=True)

    if MAP_PATH.exists():
        pdf_map: dict = json.loads(MAP_PATH.read_text(encoding="utf-8"))
    else:
        pdf_map = {}

    sources = sorted(SOURCE_DIR.glob("*.pdf")) if SOURCE_DIR.exists() else []
    if not sources:
        print(f"원본 PDF 없음: {SOURCE_DIR}")
        return 1

    copied = 0
    for src in sources:
        key = safe_key(src.name)
        dest = dest_root / key
        if not dest.exists() or dest.stat().st_size != src.stat().st_size:
            shutil.copy2(src, dest)
            copied += 1
        pdf_map[src.name] = key

    MAP_PATH.parent.mkdir(parents=True, exist_ok=True)
    MAP_PATH.write_text(
        json.dumps(pdf_map, ensure_ascii=False, indent=2, sort_keys=True),
        encoding="utf-8",
    )
    print(f"설치 {copied}건 / 매핑 {len(pdf_map)}건 → {dest_root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
