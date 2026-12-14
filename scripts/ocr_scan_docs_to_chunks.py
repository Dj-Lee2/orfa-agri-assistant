#!/usr/bin/env python3
"""스캔 전용(이미지) PDF를 비전 OCR로 복구해 청크 JSONL 로 만드는 보충 파이프라인.

구 MVP 코퍼스에 끝내 편입되지 못한 '스캔 이미지 PDF'(pending-ocr / failed)를
대상으로, 각 페이지를 렌더링해 OpenAI 비전 모델에 넘겨 한국어 마크다운으로
전사한다. 그 결과를 마크다운 헤딩 기준으로 청킹하여, 기존 로더
``scripts/reembed_from_chunks_jsonl.py`` 가 그대로 소비할 수 있는 JSONL
(``chunks.jsonl`` 과 동일 스키마)로 저장한다. 실제 임베딩/DB 적재는 하지 않는다
(그건 로더의 몫).

기본 동작은 DRY-RUN(완전 오프라인)이다. OpenAI 호출은 ``--run`` 을 명시한
경우에만 수행되며, 그 경로에서만 backend.openai_client 를 지연 import 한다.
dry-run 은 pymupdf(fitz)로 로컬 PDF 페이지 수만 세므로(오프라인) 네트워크가
전혀 필요 없다.

대상 선정(하드코딩 금지):
    enriched.json 의 문서 중 그 id 가 chunks.jsonl 의 어떤 sourceDocId 로도
    등장하지 않으며(=아직 미편입) pdf-cache/<id>.pdf 가 존재하는 문서.
    PDF 가 없는 미편입 문서는 'unrecoverable' 로 요약에 보고한다.

사용법:
    # 오프라인: 대상 목록 + 총 페이지 + 비용추정 + 후속 명령 (기본값)
    uv run python -m scripts.ocr_scan_docs_to_chunks --dry-run

    # 실제 비전 OCR + JSONL 생성 (외부 호출; 오케스트레이터가 실행)
    uv run python -m scripts.ocr_scan_docs_to_chunks --run [--limit N]
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# 상수 / 경로
# ---------------------------------------------------------------------------
REPO_ROOT = Path(__file__).resolve().parent.parent
MVP_RAG_DIR = Path(
    "data/rag-work"
)
DEFAULT_ENRICHED_JSON = MVP_RAG_DIR / "source-library.enriched.json"
DEFAULT_CHUNKS_JSONL = MVP_RAG_DIR / "chunks.jsonl"
DEFAULT_MANIFEST_JSON = MVP_RAG_DIR / "extraction-manifest.json"
DEFAULT_PDF_CACHE_DIR = MVP_RAG_DIR / "pdf-cache"
DEFAULT_OUT = MVP_RAG_DIR / "chunks.ocr-supplement.jsonl"
DEFAULT_CACHE_DIR = REPO_ROOT / "data" / "ocr_cache"

DEFAULT_MODEL = "gpt-4o-mini"
DEFAULT_DPI = 150

# 청킹 목표: ~1000자, soft max 1600 (로더가 1800 초과를 재분할하므로 여유).
CHUNK_TARGET_CHARS = 1000
CHUNK_SOFT_MAX_CHARS = 1600

EMPTY_PAGE_MARKER = "[빈 페이지]"

# 비용 추정(러프)용 per-page 토큰 가정. 이미지 1장(저해상 detail 상당)의 입력
# 토큰을 ~900, 전사 마크다운 출력 토큰을 ~700 으로 가정한다(라벨: rough).
ASSUMED_INPUT_TOKENS_PER_PAGE = 900
ASSUMED_OUTPUT_TOKENS_PER_PAGE = 700

# gpt-4o-mini 요금 (USD per 1M tokens)
PRICE_IN_PER_1M = 0.15
PRICE_OUT_PER_1M = 0.60

# 비전 OCR 시스템 프롬프트(한국어). 스캔된 한국어 농업 매뉴얼 페이지를 깨끗한
# 마크다운으로 전사하도록 지시한다.
SYSTEM_PROMPT = (
    "당신은 스캔된 한국어 농업 기술 매뉴얼 페이지를 전사하는 정밀 OCR 엔진입니다. "
    "이미지에 보이는 내용을 깨끗한 마크다운으로 전사하세요.\n"
    "규칙:\n"
    "- 제목/소제목은 계층에 맞춰 `#`, `##`, `###` 으로 표기합니다.\n"
    "- 표는 반드시 마크다운 표 문법(| 셀 | 셀 |)으로 재현합니다.\n"
    "- 숫자, 단위, 화학식, 학명 등은 원문 그대로 정확히 옮깁니다(임의 수정 금지).\n"
    "- 머리말/꼬리말/페이지 번호 같은 부수 요소는 생략해도 됩니다.\n"
    "- 설명이나 사족 없이 오직 전사된 마크다운만 출력합니다.\n"
    f"- 의미 있는 텍스트가 없는 페이지(도판/여백뿐)이면 정확히 `{EMPTY_PAGE_MARKER}` 만 출력합니다."
)

logger = logging.getLogger("ocr_scan_docs_to_chunks")


# ---------------------------------------------------------------------------
# 입력 로드 / 대상 선정
# ---------------------------------------------------------------------------
def load_json(path: Path) -> Any:
    if not path.exists():
        raise SystemExit(f"입력 파일을 찾을 수 없음: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def load_present_doc_ids(chunks_path: Path) -> set[str]:
    """chunks.jsonl 에 이미 등장하는 sourceDocId 집합(=편입 완료 문서)."""
    if not chunks_path.exists():
        raise SystemExit(f"chunks.jsonl 을 찾을 수 없음: {chunks_path}")
    present: set[str] = set()
    with chunks_path.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                doc_id = json.loads(line).get("sourceDocId")
            except json.JSONDecodeError:  # pragma: no cover - 방어적
                continue
            if doc_id:
                present.add(doc_id)
    return present


def select_targets(
    enriched: list[dict],
    present_ids: set[str],
    manifest_by_id: dict[str, dict],
    pdf_cache_dir: Path,
) -> "tuple[list[dict], list[dict]]":
    """(targets, unrecoverable) 를 계산한다.

    target: 미편입(chunks.jsonl 에 없음) + pdf-cache/<id>.pdf 존재.
    unrecoverable: 미편입이지만 PDF 가 없어 이 파이프라인으로 복구 불가.
    각 원소는 enriched 메타에 pdf_path/manifest_status 를 덧붙인 dict.
    """
    targets: list[dict] = []
    unrecoverable: list[dict] = []
    for item in enriched:
        doc_id = item.get("id")
        if not doc_id or doc_id in present_ids:
            continue
        pdf_path = pdf_cache_dir / f"{doc_id}.pdf"
        status = (manifest_by_id.get(doc_id) or {}).get("status", "(no-manifest)")
        record = dict(item)
        record["_pdf_path"] = pdf_path
        record["_manifest_status"] = status
        if pdf_path.exists():
            targets.append(record)
        else:
            unrecoverable.append(record)
    return targets, unrecoverable


# ---------------------------------------------------------------------------
# PDF 페이지 수 (오프라인, dry-run 에서 사용)
# ---------------------------------------------------------------------------
def count_pdf_pages(pdf_path: Path) -> int:
    """pymupdf(fitz)로 PDF 페이지 수를 센다(오프라인). 실패 시 -1."""
    try:
        import fitz  # PyMuPDF — pyproject ingest extra(uv sync --extra ingest), 오프라인.

        with fitz.open(pdf_path) as doc:
            return doc.page_count
    except Exception as exc:  # pragma: no cover - 손상 PDF 방어
        logger.warning("페이지 수 계산 실패(%s): %s", pdf_path.name, exc)
        return -1


def effective_pages(total: int, max_pages: int) -> int:
    """--max-pages 를 반영한 실제 처리 페이지 수."""
    if total < 0:
        return 0
    if max_pages and max_pages > 0:
        return min(total, max_pages)
    return total


# ---------------------------------------------------------------------------
# 메타 정규화 (로더 스키마에 정확히 맞춤)
# ---------------------------------------------------------------------------
def _norm_crop(value: Any) -> list[str]:
    """crop 을 리스트로 정규화한다(로더 build_context_header 가 str/list 모두 지원)."""
    if not value:
        return []
    if isinstance(value, str):
        return [value]
    return [str(c) for c in value if c]


def doc_meta(item: dict) -> dict:
    """enriched 항목에서 청크 JSONL 에 실을 메타를 추출한다."""
    return {
        "sourceTitle": item.get("title"),
        "topic": item.get("topic"),
        "crop": _norm_crop(item.get("crop")),
        "trustLevel": item.get("trustLevel"),
        "sourceUrl": item.get("webViewLink"),
    }


# ---------------------------------------------------------------------------
# --run 전용: 비전 OCR (지연 import)
# ---------------------------------------------------------------------------
def _render_page_png(pdf_path: Path, page_index: int, dpi: int) -> bytes:
    """PDF 한 페이지를 PNG 바이트로 렌더링한다(fitz, 오프라인)."""
    import fitz

    with fitz.open(pdf_path) as doc:
        page = doc.load_page(page_index)
        pixmap = page.get_pixmap(dpi=dpi)
        return pixmap.tobytes("png")


def _ocr_page(client: Any, model: str, png_bytes: bytes) -> str:
    """단일 페이지 PNG 를 비전 모델에 넘겨 전사 마크다운을 받는다(--run 전용).

    페이지 1장의 일시적 타임아웃이 문서 전체 실패로 번지지 않도록 지수 백오프로
    재시도한다(첫 실행에서 'Request timed out.' 1건이 208p/648p 문서를 통째로
    실패시킨 실측 재발 방지).
    """
    import base64
    import time

    data_url = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")
    last_exc: Exception | None = None
    for attempt in range(4):
        try:
            resp = client.chat.completions.create(
                model=model,
                temperature=0,
                messages=[
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": "이 페이지를 규칙에 따라 마크다운으로 전사하세요.",
                            },
                            {
                                "type": "image_url",
                                "image_url": {"url": data_url, "detail": "high"},
                            },
                        ],
                    },
                ],
            )
            content = resp.choices[0].message.content or ""
            return content.strip()
        except Exception as exc:  # 타임아웃/일시 오류: 백오프 후 재시도
            last_exc = exc
            if attempt == 3:
                break
            time.sleep(2 ** attempt)
    raise last_exc if last_exc else RuntimeError("OCR 페이지 호출 실패")


def ocr_document(
    item: dict,
    *,
    model: str,
    dpi: int,
    max_pages: int,
    cache_dir: Path,
) -> str:
    """한 문서의 모든 페이지를 OCR 하고(캐시 재사용) 순서대로 이어붙인 마크다운 반환.

    각 페이지 결과는 즉시 ``<cache_dir>/<docId>/page-NNN.md`` 로 저장하며,
    재실행 시 캐시가 있으면 그 페이지 OCR 을 건너뛴다(재개 가능·멱등).
    OpenAI 클라이언트는 이 함수 안에서만 지연 생성한다(dry-run 오염 방지).
    """
    from backend.openai_client import create_openai_client

    doc_id = item["id"]
    pdf_path: Path = item["_pdf_path"]
    total = count_pdf_pages(pdf_path)
    n_pages = effective_pages(total, max_pages)
    if n_pages <= 0:
        raise RuntimeError(f"처리할 페이지가 없음(page_count={total})")

    doc_cache = cache_dir / doc_id
    doc_cache.mkdir(parents=True, exist_ok=True)

    client = None  # 캐시가 전부 채워져 있으면 클라이언트 생성조차 불필요.
    page_markdowns: list[str] = []
    for page_index in range(n_pages):
        page_no = page_index + 1
        cache_file = doc_cache / f"page-{page_no:03d}.md"
        if cache_file.exists():
            page_markdowns.append(cache_file.read_text(encoding="utf-8"))
            continue
        if client is None:
            client = create_openai_client()
        png_bytes = _render_page_png(pdf_path, page_index, dpi)
        markdown = _ocr_page(client, model, png_bytes) or EMPTY_PAGE_MARKER
        # 재개용 캐시를 OCR 직후 즉시 기록.
        cache_file.write_text(markdown, encoding="utf-8")
        page_markdowns.append(markdown)
        logger.info(
            "  [%s] page %d/%d OCR 완료 (%d자)",
            doc_id[:12], page_no, n_pages, len(markdown),
        )

    # 빈 페이지 마커는 이어붙일 때 제외한다.
    kept = [m for m in page_markdowns if m.strip() and m.strip() != EMPTY_PAGE_MARKER]
    return "\n\n".join(kept).strip()


# ---------------------------------------------------------------------------
# 마크다운 → 청크 (헤딩 스택 추적, 표 행 블록 보존)
# ---------------------------------------------------------------------------
def _heading_level(line: str) -> int:
    """마크다운 헤딩 레벨(1~6)을 반환. 헤딩이 아니면 0."""
    stripped = line.lstrip()
    if not stripped.startswith("#"):
        return 0
    hashes = len(stripped) - len(stripped.lstrip("#"))
    if 1 <= hashes <= 6 and stripped[hashes : hashes + 1] in (" ", "\t"):
        return hashes
    return 0


def _is_table_row(line: str) -> bool:
    """마크다운 표의 행(또는 구분선)으로 볼 수 있는 줄인지."""
    stripped = line.strip()
    if not stripped:
        return False
    return stripped.count("|") >= 2 and (
        stripped.startswith("|") or stripped.endswith("|") or " | " in stripped
    )


def _heading_text(line: str, level: int) -> str:
    return line.lstrip()[level:].strip()


def _update_stack(stack: list[str | None], level: int, text: str) -> None:
    """헤딩 스택(1-indexed 를 0-index 로)의 해당 레벨을 갱신하고 하위를 지운다."""
    while len(stack) < level:
        stack.append(None)
    stack[level - 1] = text
    del stack[level:]


def _section_fields(stack: list[str | None]) -> "tuple[str | None, str | None]":
    """현재 헤딩 스택에서 (sectionTitle, sectionPath) 를 만든다.

    sectionTitle: 가장 가까운(최하위) 헤딩. sectionPath: "H1 > H2 > H3" 결합.
    로더 build_context_header 는 sectionPath 를 우선 사용하고 없으면
    sectionTitle 을 쓴다. 둘 다 없으면 None.
    """
    parts = [s for s in stack if s]
    if not parts:
        return None, None
    return parts[-1], " > ".join(parts)


class _ChunkAccumulator:
    """헤딩 스택 상태로 본문/표 블록을 받아 목표 크기 청크를 방출한다."""

    def __init__(self, target: int, soft_max: int) -> None:
        self.target = target
        self.soft_max = soft_max
        self.stack: list[str | None] = []
        self._buf: list[str] = []
        self._buf_section: "tuple[str | None, str | None]" = (None, None)
        self.emitted: list[dict] = []

    def _buf_len(self) -> int:
        # 블록 결합 시 사이에 넣을 "\n\n" 을 근사 반영.
        if not self._buf:
            return 0
        return sum(len(b) for b in self._buf) + 2 * (len(self._buf) - 1)

    def _flush(self) -> None:
        if not self._buf:
            return
        text = "\n\n".join(self._buf).strip()
        if text:
            section_title, section_path = self._buf_section
            self.emitted.append(
                {
                    "text": text,
                    "sectionTitle": section_title,
                    "sectionPath": section_path,
                }
            )
        self._buf = []

    def add_block(self, block: str, *, is_table: bool) -> None:
        """구조 블록 하나(본문 문단 또는 표 전체)를 버퍼에 추가한다.

        - 표 블록은 절대 중간에서 쪼개지 않는다(단독 청크로라도 통째 유지).
        - 현재 헤딩 경로는 버퍼가 비어 있을 때 확정한다(청크=단일 섹션 경로).
        """
        block = block.strip("\n")
        if not block.strip():
            return

        if not self._buf:
            self._buf_section = _section_fields(self.stack)

        prospective = self._buf_len() + (2 if self._buf else 0) + len(block)

        if is_table:
            # 표는 분해 금지. 버퍼에 이미 내용이 있고 합치면 soft_max 초과면 먼저 방출.
            if self._buf and prospective > self.soft_max:
                self._flush()
                self._buf_section = _section_fields(self.stack)
            self._buf.append(block)
            # 표까지 담고 목표를 넘었으면 경계에서 방출(표 보존 상태로).
            if self._buf_len() >= self.target:
                self._flush()
            return

        # 본문 블록: 버퍼가 이미 목표 이상이면 먼저 끊는다.
        if self._buf and self._buf_len() >= self.target:
            self._flush()
            self._buf_section = _section_fields(self.stack)
            prospective = len(block)

        # 단일 본문 블록이 soft_max 를 크게 넘으면 문단/문장 경계로 소프트 분할.
        if len(block) > self.soft_max:
            self._flush()
            for piece in _soft_split(block, self.soft_max):
                self._buf_section = _section_fields(self.stack)
                self._buf = [piece]
                self._flush()
            return

        self._buf.append(block)
        if self._buf_len() >= self.target:
            self._flush()

    def on_heading(self, level: int, text: str) -> None:
        """헤딩을 만나면 현재 버퍼를 방출하고 스택을 갱신한다."""
        self._flush()
        _update_stack(self.stack, level, text)

    def finalize(self) -> list[dict]:
        self._flush()
        return self.emitted


def _soft_split(text: str, soft_max: int) -> list[str]:
    """긴 본문 블록을 문단→문장→공백 경계 우선으로 soft_max 이하 조각들로 나눈다.

    로더가 1800 초과를 다시 안전 분할하므로 여기서는 표 없는 본문만, 경계
    친화적으로 자르면 충분하다.
    """
    text = text.strip()
    if len(text) <= soft_max:
        return [text] if text else []

    # 우선 문단 단위로 모으고, 문단 자체가 크면 문장/공백으로 쪼갠다.
    units: list[str] = []
    for para in text.split("\n\n"):
        para = para.strip()
        if not para:
            continue
        if len(para) <= soft_max:
            units.append(para)
            continue
        # 문단이 너무 길면 문장 종결부호 뒤에서 자른다.
        buf = ""
        tokens = _split_keep(para, ("。", ". ", "! ", "? ", "\n"))
        for tok in tokens:
            if buf and len(buf) + len(tok) > soft_max:
                units.append(buf.strip())
                buf = ""
            buf += tok
        if buf.strip():
            units.append(buf.strip())

    # 인접 유닛을 soft_max 한도로 재결합.
    pieces: list[str] = []
    cur = ""
    for u in units:
        if cur and len(cur) + 2 + len(u) > soft_max:
            pieces.append(cur.strip())
            cur = u
        else:
            cur = f"{cur}\n\n{u}" if cur else u
    if cur.strip():
        pieces.append(cur.strip())
    # 그래도 soft_max 를 넘는 유닛은 하드 슬라이스(최후 방어).
    final: list[str] = []
    for p in pieces:
        while len(p) > soft_max:
            final.append(p[:soft_max])
            p = p[soft_max:]
        if p.strip():
            final.append(p.strip())
    return final


def _split_keep(text: str, seps: "tuple[str, ...]") -> list[str]:
    """구분자를 유지하면서 텍스트를 쪼갠다(구분자는 앞 조각에 붙는다)."""
    result: list[str] = []
    buf = ""
    i = 0
    while i < len(text):
        matched = None
        for sep in seps:
            if text.startswith(sep, i):
                matched = sep
                break
        if matched:
            buf += matched
            result.append(buf)
            buf = ""
            i += len(matched)
        else:
            buf += text[i]
            i += 1
    if buf:
        result.append(buf)
    return result


def markdown_to_chunks(markdown: str) -> list[dict]:
    """전사 마크다운을 헤딩 구조 기반 청크(dict: text/sectionTitle/sectionPath)로.

    표의 연속 행 블록은 중간에서 분리하지 않는다. 본문 블록은 빈 줄 경계로
    묶고 목표 ~1000자(soft max 1600)로 방출한다.
    """
    acc = _ChunkAccumulator(CHUNK_TARGET_CHARS, CHUNK_SOFT_MAX_CHARS)
    lines = markdown.splitlines()
    i = 0
    text_buf: list[str] = []

    def flush_text_buf() -> None:
        nonlocal text_buf
        if not text_buf:
            return
        block = "\n".join(text_buf).strip()
        text_buf = []
        if block:
            acc.add_block(block, is_table=False)

    while i < len(lines):
        line = lines[i]
        level = _heading_level(line)
        if level:
            flush_text_buf()
            acc.on_heading(level, _heading_text(line, level))
            i += 1
            continue

        if _is_table_row(line):
            # 연속된 표 행을 하나의 표 블록으로 모은다.
            flush_text_buf()
            table_lines = [line.rstrip()]
            i += 1
            while i < len(lines) and _is_table_row(lines[i]):
                table_lines.append(lines[i].rstrip())
                i += 1
            acc.add_block("\n".join(table_lines), is_table=True)
            continue

        if not line.strip():
            # 빈 줄 = 본문 문단 경계.
            flush_text_buf()
            i += 1
            continue

        text_buf.append(line.rstrip())
        i += 1

    flush_text_buf()
    return acc.finalize()


def build_chunk_records(item: dict, chunks: list[dict]) -> list[dict]:
    """문서 메타 + 청크들을 최종 JSONL row(로더 스키마) 리스트로 만든다."""
    meta = doc_meta(item)
    doc_id = item["id"]
    records: list[dict] = []
    for idx, ch in enumerate(chunks, 1):
        text = (ch.get("text") or "").replace("\x00", "").strip()
        if not text:
            continue
        records.append(
            {
                "chunkId": f"{doc_id}-ocr-{idx:03d}",
                "sourceDocId": doc_id,
                "sourceTitle": meta["sourceTitle"],
                "topic": meta["topic"],
                "crop": list(meta["crop"]),
                "trustLevel": meta["trustLevel"],
                "sourceUrl": meta["sourceUrl"],
                "sectionTitle": ch.get("sectionTitle"),
                "sectionPath": ch.get("sectionPath"),
                "text": text,
            }
        )
    return records


def write_jsonl_atomic(out_path: Path, records: list[dict]) -> None:
    """JSONL 을 임시파일에 쓴 뒤 원자적 rename 으로 교체한다."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(out_path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    os.replace(tmp, out_path)


# ---------------------------------------------------------------------------
# 비용 추정 / 요약 출력
# ---------------------------------------------------------------------------
def estimate_cost(total_pages: int) -> "tuple[float, int, int]":
    """총 페이지 기준 러프 비용(USD)과 (입력토큰, 출력토큰) 추정치."""
    in_tok = total_pages * ASSUMED_INPUT_TOKENS_PER_PAGE
    out_tok = total_pages * ASSUMED_OUTPUT_TOKENS_PER_PAGE
    cost = in_tok / 1_000_000 * PRICE_IN_PER_1M + out_tok / 1_000_000 * PRICE_OUT_PER_1M
    return cost, in_tok, out_tok


def _short(text: str | None, n: int) -> str:
    text = text or ""
    return text if len(text) <= n else text[: n - 1] + "…"


# ---------------------------------------------------------------------------
# 메인
# ---------------------------------------------------------------------------
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "스캔 전용 PDF 를 비전 OCR 로 복구해 로더 호환 청크 JSONL 을 생성한다. "
            "기본은 오프라인 dry-run(외부 호출 없음)."
        )
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run",
        dest="dry_run",
        action="store_true",
        help="오프라인 대상목록/페이지수/비용추정만 (기본값, 외부 호출 없음)",
    )
    mode.add_argument(
        "--run",
        dest="run",
        action="store_true",
        help="실제 비전 OCR 수행 + JSONL 생성 (OpenAI 호출)",
    )
    parser.add_argument("--limit", type=int, default=0, help="처리할 문서 수 상한(0=전체)")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="비전 모델(기본 gpt-4o-mini)")
    parser.add_argument("--dpi", type=int, default=DEFAULT_DPI, help="페이지 렌더 DPI(기본 150)")
    parser.add_argument(
        "--max-pages",
        type=int,
        default=0,
        help="문서당 최대 페이지 수(0=전체)",
    )
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="출력 JSONL 경로")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=DEFAULT_CACHE_DIR,
        help="페이지별 OCR 마크다운 캐시 디렉터리(재개용)",
    )
    parser.add_argument(
        "--enriched", type=Path, default=DEFAULT_ENRICHED_JSON, help="enriched JSON 경로"
    )
    parser.add_argument(
        "--chunks", type=Path, default=DEFAULT_CHUNKS_JSONL, help="기존 chunks.jsonl 경로"
    )
    parser.add_argument(
        "--manifest", type=Path, default=DEFAULT_MANIFEST_JSON, help="extraction-manifest.json 경로"
    )
    parser.add_argument(
        "--pdf-cache-dir",
        type=Path,
        default=DEFAULT_PDF_CACHE_DIR,
        help="원본 PDF 캐시 디렉터리(pdf-cache)",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
    )

    is_run = bool(args.run)
    mode_label = "RUN (외부 호출)" if is_run else "DRY-RUN (오프라인)"
    logger.info("모드: %s", mode_label)

    # 1) 입력 로드 + 대상 선정 (완전 오프라인).
    enriched = load_json(args.enriched)
    manifest = load_json(args.manifest)
    manifest_by_id = {m.get("id"): m for m in manifest if m.get("id")}
    present_ids = load_present_doc_ids(args.chunks)
    targets, unrecoverable = select_targets(
        enriched, present_ids, manifest_by_id, args.pdf_cache_dir
    )

    if args.limit and args.limit > 0:
        targets = targets[: args.limit]
        logger.info("--limit 적용: 문서 %d개만 처리", len(targets))

    # 2) 각 대상의 페이지 수(오프라인, fitz) 계산.
    for t in targets:
        total = count_pdf_pages(t["_pdf_path"])
        t["_total_pages"] = total
        t["_ocr_pages"] = effective_pages(total, args.max_pages)

    total_ocr_pages = sum(t["_ocr_pages"] for t in targets)
    est_cost, est_in_tok, est_out_tok = estimate_cost(total_ocr_pages)

    # 3-A) DRY-RUN: 대상표 + 총 페이지 + 비용추정 + unrecoverable + 후속 명령.
    if not is_run:
        print()
        print("=" * 78)
        print("  ORFA 스캔 PDF 비전-OCR 보충 파이프라인  [DRY-RUN / 오프라인]")
        print("=" * 78)
        print(f"  대상 문서 수      : {len(targets)}")
        print(f"  복구 불가(PDF 없음): {len(unrecoverable)}")
        print(f"  총 OCR 페이지 수  : {total_ocr_pages}")
        if args.max_pages:
            print(f"  (--max-pages={args.max_pages} 적용됨)")
        print("-" * 78)
        print("  [대상 문서]  status / pages / topic / id / title")
        if targets:
            for t in targets:
                pages_str = (
                    str(t["_total_pages"]) if t["_total_pages"] >= 0 else "ERR"
                )
                if t["_ocr_pages"] != t["_total_pages"]:
                    pages_str = f"{t['_ocr_pages']}/{pages_str}"
                print(
                    f"    - {(_short(t['_manifest_status'], 18)).ljust(18)} "
                    f"{pages_str.rjust(7)}p  "
                    f"{(_short(t.get('topic') or '-', 8)).ljust(8)}  "
                    f"{t['id']}  {_short(t.get('title'), 40)}"
                )
        else:
            print("    (대상 없음)")
        print("-" * 78)
        print("  [복구 불가 문서] (미편입이지만 pdf-cache 에 PDF 없음)")
        if unrecoverable:
            for u in unrecoverable:
                print(
                    f"    ✗ {(_short(u['_manifest_status'], 18)).ljust(18)} "
                    f"{u['id']}  {_short(u.get('title'), 44)}"
                )
        else:
            print("    (없음)")
        print("-" * 78)
        print(
            f"  비용 추정(rough)  : ${est_cost:.4f}  "
            f"[{args.model}, ${PRICE_IN_PER_1M}/1M in · ${PRICE_OUT_PER_1M}/1M out]"
        )
        print(
            f"    · 가정(rough): 페이지당 입력 ~{ASSUMED_INPUT_TOKENS_PER_PAGE} tok "
            f"(이미지 1장) + 출력 ~{ASSUMED_OUTPUT_TOKENS_PER_PAGE} tok"
        )
        print(
            f"    · 추정 토큰: 입력 {est_in_tok:,} + 출력 {est_out_tok:,}"
        )
        print("=" * 78)
        print("  다음 단계 명령:")
        print("  # 1) 실제 비전 OCR 실행 → JSONL 생성 (재개 가능; 캐시 사용)")
        print(
            f"  uv run python -m scripts.ocr_scan_docs_to_chunks --run "
            f"--model {args.model} --dpi {args.dpi} --out {args.out}"
        )
        print("  # 2) 생성된 JSONL 을 기존 로더로 임베딩 + 적재")
        print(
            f"  uv run python -m scripts.reembed_from_chunks_jsonl --run --resume "
            f"--db-batch-size 3 --chunks {args.out}"
        )
        print("=" * 78)
        print("  DRY-RUN 완료: OpenAI/DB 미접근. 실제 OCR 은 --run 으로 실행하세요.")
        return 0

    # 3-B) RUN: 문서별 OCR → 청킹 → 레코드. 일부 실패해도 성공분은 저장.
    all_records: list[dict] = []
    per_doc_counts: list[tuple[str, int, int]] = []  # (title/id, pages, chunks)
    failed_docs: list[tuple[str, str]] = []

    for i, t in enumerate(targets, 1):
        name = t.get("title") or t["id"]
        logger.info(
            "[%d/%d] OCR 시작: %s (%d페이지)",
            i, len(targets), _short(name, 40), t["_ocr_pages"],
        )
        try:
            markdown = ocr_document(
                t,
                model=args.model,
                dpi=args.dpi,
                max_pages=args.max_pages,
                cache_dir=args.cache_dir,
            )
            chunks = markdown_to_chunks(markdown)
            records = build_chunk_records(t, chunks)
        except Exception as exc:
            failed_docs.append((name, str(exc)[:160]))
            logger.error(
                "[%d/%d] 실패(계속 진행): %s — %s",
                i, len(targets), _short(name, 40), exc,
            )
            continue

        all_records.extend(records)
        per_doc_counts.append((name, t["_ocr_pages"], len(records)))
        logger.info(
            "[%d/%d] 완료: %s → 청크 %d개",
            i, len(targets), _short(name, 40), len(records),
        )

    # 성공분 JSONL 원자적 저장(실패 문서가 있어도 성공분은 기록).
    write_jsonl_atomic(args.out, all_records)

    # 요약.
    print()
    print("=" * 78)
    print("  ORFA 스캔 PDF 비전-OCR 보충 파이프라인  [RUN 완료]")
    print("=" * 78)
    print(f"  처리 성공 문서 수 : {len(per_doc_counts)}")
    if failed_docs:
        print(f"  ⚠️ 실패 문서 수    : {len(failed_docs)}")
        for name, err in failed_docs:
            print(f"    ✗ {_short(name, 46)} — {err}")
    print(f"  생성된 청크 수    : {len(all_records)}")
    print(f"  출력 JSONL        : {args.out}")
    print(f"  OCR 캐시 디렉터리 : {args.cache_dir}")
    print("-" * 78)
    for name, pages, n in per_doc_counts:
        print(f"    · {_short(name, 44).ljust(44)}  {pages:>4}p → {n:>4} chunks")
    print("=" * 78)
    print("  다음 단계: 아래 명령으로 임베딩 + 적재")
    print(
        f"  uv run python -m scripts.reembed_from_chunks_jsonl --run --resume "
        f"--db-batch-size 3 --chunks {args.out}"
    )
    print("=" * 78)
    return 0


if __name__ == "__main__":
    sys.exit(main())
