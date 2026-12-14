"""pdf_map.json 로더 — 파일명 → PDF 저장 키 매핑 (모듈 캐시).

/api/pdf 서빙(dashboard 라우터)과 채팅 인용 URL 생성(chat 라우터)이 공유한다.
"""

import json
from pathlib import Path

_pdf_map: dict[str, str] | None = None
PDF_MAP_PATH = Path(__file__).parent / "data" / "pdf_map.json"


def load_pdf_map() -> dict[str, str]:
    global _pdf_map
    if _pdf_map is None:
        if PDF_MAP_PATH.exists():
            with open(PDF_MAP_PATH, encoding="utf-8") as f:
                _pdf_map = json.load(f)
        else:
            _pdf_map = {}
    return _pdf_map
