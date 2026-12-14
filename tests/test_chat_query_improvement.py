from backend.chat.query_expansion import expand_agri_query
from backend.chat import retriever
from backend.chat.search_policy import should_use_web_search
from backend.chat.web_search import _build_query
from backend.routers.chat import _build_internal_sources, _ensure_source_mix


def test_farmer_worm_lettuce_query_expands_to_soil_pest_terms():
    expanded = expand_agri_query("상추 지렁이 방제법")

    assert "상추" in expanded
    assert "지렁이" in expanded
    assert "토양해충" in expanded
    assert "거세미나방" in expanded
    assert "야도충" in expanded
    assert "굼벵이" in expanded
    assert "민달팽이" in expanded
    assert "지제부" in expanded


def test_tomato_pinworm_query_expands_to_named_pest_manual_terms():
    expanded = expand_agri_query("토마토뿔나방은 친환경적으로 어떻게 관리하나요?")

    assert "토마토뿔나방" in expanded
    assert "토마토뿔나방 친환경 관리 매뉴얼" in expanded
    assert "Tuta absoluta" in expanded
    assert "페로몬 트랩" in expanded
    assert "시설재배 방제" in expanded


def test_web_search_query_uses_expanded_farmer_terms_for_ambiguous_pests():
    search_query = _build_query("상추 지렁이 방제법")

    assert "상추 지렁이 방제법" in search_query
    assert "토양해충" in search_query
    assert "거세미나방" in search_query
    assert "야도충" in search_query
    assert "site:rda.go.kr" in search_query


def test_pest_control_query_triggers_web_search_even_with_many_weak_internal_chunks():
    weak_chunks = [
        {"similarity": 0.36, "content": "오이 전통 재배와 재를 이용한 관리"},
        {"similarity": 0.35, "content": "고추 영양 공급과 액비 활용"},
        {"similarity": 0.34, "content": "감귤 통광통풍과 일반 재배 관리"},
        {"similarity": 0.33, "content": "트랩과 기계적 방제의 일반 원칙"},
    ]

    decision = should_use_web_search("상추 지렁이 방제법", weak_chunks)

    assert decision.enabled is True
    assert decision.reason == "pest_control_query"


def test_pest_control_query_keeps_strong_internal_sources_without_web_search():
    strong_chunks = [
        {"combined_score": 0.91, "content": "상추 토양해충과 거세미나방 방제"},
        {"score": 0.88, "content": "상추 병해충 진단과 등록 약제 확인"},
        {"rank_score": 0.86, "content": "민달팽이와 토양해충 예찰"},
    ]

    decision = should_use_web_search("상추 지렁이 방제법", strong_chunks)

    assert decision.enabled is False
    assert decision.reason == "internal_sources_sufficient"


def test_normal_cultivation_query_still_keeps_internal_sources_when_strong():
    strong_chunks = [
        {"similarity": 0.91, "content": "상추 재배 온도와 물관리"},
        {"similarity": 0.88, "content": "상추 유기재배 시비 관리"},
        {"similarity": 0.84, "content": "상추 생육 단계별 관리"},
    ]

    decision = should_use_web_search("상추 재배법 알려줘", strong_chunks)

    assert decision.enabled is False
    assert decision.reason == "internal_sources_sufficient"


def test_overseas_mixed_manual_source_uses_original_url_not_pdf_proxy():
    sources = _build_internal_sources([
        {
            "document_id": "mixed-doc-id",
            "source_group": "overseas",
            "filename": "Soil Fertility in Organic Systems",
            "title": "Soil Fertility in Organic Systems",
            "source_url": "https://example.org/organic-soil-fertility",
            "page_start": None,
            "page_end": None,
            "country_region": "United States",
            "source_org": "Extension",
        }
    ])

    assert sources == [
        {
            "index": 1,
            "filename": "Soil Fertility in Organic Systems",
            "page_start": 0,
            "page_end": 0,
            "label": "Soil Fertility in Organic Systems",
            "kind": "pdf",
            "url": "https://example.org/organic-soil-fertility",
            "source_group": "overseas",
            "country_region": "United States",
            "source_org": "Extension",
            "snippet": "",
        }
    ]


def test_source_mix_keeps_notes_but_does_not_force_overseas_summaries():
    raw_chunks = [
        {"id": f"k{i}", "source_group": "korea", "content": f"국내 자료 {i}"}
        for i in range(12)
    ] + [
        {"id": "n1", "filename": "토양 노트.md", "source_group": "korea", "content": "국내 노트 자료"},
        {"id": "o1", "source_group": "overseas", "content": "해외 퇴비 요약"},
        {"id": "o2", "source_group": "overseas", "content": "해외 토양 비옥도 요약"},
    ]
    reranked = raw_chunks[:10]

    final = _ensure_source_mix(raw_chunks, reranked, top_k=10)

    assert len(final) == 10
    assert any(chunk["id"] == "n1" for chunk in final)
    assert not any(chunk.get("source_group") == "overseas" for chunk in final)


def test_source_mix_filters_overseas_even_if_reranker_already_selected_it():
    raw_chunks = [
        {"id": f"k{i}", "source_group": "korea", "content": f"국내 자료 {i}"}
        for i in range(12)
    ] + [
        {"id": "o1", "source_group": "overseas", "content": "해외 요약"},
    ]
    reranked = [raw_chunks[-1], *raw_chunks[:9]]

    final = _ensure_source_mix(raw_chunks, reranked, top_k=10)

    assert len(final) == 10
    assert not any(chunk.get("source_group") == "overseas" for chunk in final)
    assert {chunk["id"] for chunk in final} == {f"k{i}" for i in range(10)}


def test_retrieve_uses_korean_legacy_search_even_if_mixed_backend_is_set(monkeypatch):
    calls = []

    monkeypatch.setattr(retriever, "embed_texts", lambda texts: [[0.1, 0.2, 0.3]])
    monkeypatch.setattr(retriever.settings, "chat_rag_backend", "mixed")

    def fake_legacy(query_embedding, search_query, match_count, min_similarity=None):
        calls.append(("legacy", search_query, match_count, min_similarity))
        return [{"id": "k1", "source_group": "korea", "content": "국내 자료"}]

    # mixed 전용 검색 경로는 없다 — 설정이 남아 있어도
    # 국내(legacy) 검색만 수행해야 한다.
    assert not hasattr(retriever, "_search_overseas_mixed")
    monkeypatch.setattr(retriever, "_search_legacy", fake_legacy)

    rows = retriever.retrieve("배추밭 퇴비 관리", match_count=20)

    assert rows == [{"id": "k1", "source_group": "korea", "content": "국내 자료"}]
    assert calls == [("legacy", "배추밭 퇴비 관리", 20, retriever.settings.chat_rag_min_similarity)]


def test_korea_pdf_in_map_prefers_self_hosted_viewer_over_drive_url(monkeypatch):
    """국내 PDF가 pdf_map에 있으면 source_url(드라이브)보다 /api/pdf 자체 뷰어를 쓴다."""
    monkeypatch.setattr(
        "backend.routers.chat.load_pdf_map",
        lambda: {"최신 유기농업기술_2007.PDF": "storage-key.pdf"},
    )

    sources = _build_internal_sources([
        {
            "source_group": "korea",
            "filename": "최신 유기농업기술_2007.PDF",
            "title": "최신 유기농업기술_2007.PDF",
            "source_url": "https://drive.google.com/file/d/abc/view?usp=drivesdk",
            "page_start": None,
            "page_end": None,
        }
    ])

    assert sources[0]["kind"] == "pdf"
    assert sources[0]["url"].startswith("/api/pdf/")
    assert "drive.google.com" not in sources[0]["url"]
    # v2 청크는 페이지 정보가 없으므로 앵커 없이 문서만 연다
    assert "#page=" not in sources[0]["url"]
    assert sources[0]["label"] == "최신 유기농업기술_2007.PDF"


def test_korea_pdf_in_map_keeps_page_anchor_when_page_known(monkeypatch):
    monkeypatch.setattr(
        "backend.routers.chat.load_pdf_map",
        lambda: {"배 유기재배 매뉴얼_2015.PDF": "storage-key.pdf"},
    )

    sources = _build_internal_sources([
        {
            "source_group": "korea",
            "filename": "배 유기재배 매뉴얼_2015.PDF",
            "title": "배 유기재배 매뉴얼_2015.PDF",
            "source_url": "https://drive.google.com/file/d/abc/view",
            "page_start": 12,
            "page_end": 14,
        }
    ])

    assert sources[0]["url"].endswith("#page=12")
    assert sources[0]["label"] == "배 유기재배 매뉴얼_2015.PDF, p.12-14"


def test_korea_pdf_not_in_map_falls_back_to_source_url(monkeypatch):
    """pdf_map 미등록 파일은 기존처럼 source_url 폴백을 유지한다."""
    monkeypatch.setattr("backend.routers.chat.load_pdf_map", lambda: {})

    sources = _build_internal_sources([
        {
            "source_group": "korea",
            "filename": "미등록 문서.PDF",
            "title": "미등록 문서.PDF",
            "source_url": "https://example.org/doc.pdf",
            "page_start": None,
            "page_end": None,
        }
    ])

    assert sources[0]["url"] == "https://example.org/doc.pdf"


def test_pdf_map_entries_are_safe_hash_keys():
    """pdf_map 값은 서버 PDF 폴더의 해시 키 파일명이어야 한다(경로 문자 없음, 중복 없음)."""
    import re as _re

    from backend.api.pdf_map import PDF_MAP_PATH

    import json as _json

    mapping = _json.loads(PDF_MAP_PATH.read_text(encoding="utf-8"))
    # 2026-10-07 농업기술길잡이 155권 + 농업과학도서관 34권, 10-22 농약 바르게 이해하기 2019 초판 삭제(2025 개정판만)
    assert len(mapping) >= 317
    # 같은 PDF를 두 이름으로 가리키는 별칭은 기존 1건(순환식 수경재배 매뉴얼 ','/';' 표기)만 허용
    assert len(mapping) - len(set(mapping.values())) == 1
    for name, key in mapping.items():
        assert _re.fullmatch(r"[0-9a-f]{12}\.pdf", key), (name, key)
    guides = [name for name in mapping if name.startswith("농업기술길잡이_")]
    assert len(guides) >= 154
