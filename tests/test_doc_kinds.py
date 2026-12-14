"""문헌 구분(유기농업 매뉴얼 / 일반 재배기술 자료)과 리랭크·답변 연결."""

from backend.chat import generator
from backend.chat.doc_kinds import GENERAL, ORGANIC, doc_kind


def test_doc_kind_titles():
    assert doc_kind("2019 고추 유기재배 메뉴얼 ebook.pdf") == ORGANIC
    assert doc_kind("천적이용 해충방제기술_2009.pdf") == ORGANIC
    assert doc_kind("농업기술길잡이_고추_2020.pdf") == GENERAL
    assert doc_kind("농업기술길잡이_채소병해충 2025판_2025.pdf") == GENERAL
    # 길잡이 중 유기 재배 핵심 주제는 유기 쪽.
    assert doc_kind("농업기술길잡이_퇴비제조와 이용_2021.pdf") == ORGANIC
    assert doc_kind("농업기술길잡이_헤어리베치_2023.pdf") == ORGANIC
    # '유기농약'은 유기농업이 아니다(잔류 농약 정화 연구서).
    assert doc_kind("재배지의 난분해성 잔류유기농약에 대한 생물학적 복원기술 개발 및 실용화_2007.PDF") == GENERAL
    assert doc_kind("(환경보전과 자원절감이 가능한) 순환식 수경재배 매뉴얼;딸기,토마토,파프리카,멜론_2023.PDF") == GENERAL
    assert doc_kind("작물별 비료사용처방 기준_2017.PDF") == GENERAL
    assert doc_kind("") == GENERAL


def test_context_labels_general_chunks():
    organic = generator._describe_internal_chunk(1, {"source_title": "토마토 유기재배 매뉴얼_2010.PDF", "content": "x"})
    general = generator._describe_internal_chunk(2, {"source_title": "농업기술길잡이_토마토_2020.pdf", "content": "x"})
    assert "자료구분: 국내 유기농업 매뉴얼" in organic
    assert "자료구분: 일반 재배기술 자료(관행 농법 포함)" in general


def test_prompts_limit_general_sources_to_cultivation_basics():
    for prompt in (generator.SYSTEM_PROMPT, generator.SYSTEM_PROMPT_OPEN):
        assert "일반 재배기술 자료(관행 농법 포함)" in prompt
        assert "유기·친환경 재배 방법으로 권하지 마세요" in prompt
        assert "유기 인증 재배에는 쓸 수 없다" in prompt
    assert "kind가 general" in generator.CANDIDATE_RERANK_PROMPT


def test_rerank_payload_carries_kind():
    payload = generator._build_candidate_rerank_payload("고추 탄저병", [
        {"source_title": "농업기술길잡이_고추_2020.pdf", "content": "a"},
        {"source_title": "(고추)유기재배 매뉴얼_2009.PDF", "content": "b"},
    ])
    assert [c["kind"] for c in payload["chunks"]] == [GENERAL, ORGANIC]


def test_rerank_tie_prefers_organic(monkeypatch):
    chunks = [
        {"source_title": "농업기술길잡이_고추_2020.pdf", "content": "관행"},
        {"source_title": "(고추)유기재배 매뉴얼_2009.PDF", "content": "유기"},
        {"source_title": "농업기술길잡이_배추_2018.pdf", "content": "높은 점수 관행"},
    ]

    class _Msg:
        content = '{"results": [{"index": 0, "score": 8}, {"index": 1, "score": 8}, {"index": 2, "score": 9}]}'

    class _Resp:
        choices = [type("C", (), {"message": _Msg()})()]
        usage = None

    monkeypatch.setattr(generator, "require_openai_provider_budget", lambda **_: None)
    monkeypatch.setattr(generator, "record_openai_usage", lambda *a, **k: None)
    monkeypatch.setattr(generator, "_get_client", lambda: None)
    monkeypatch.setattr(generator, "_create_rerank_completion", lambda *a, **k: _Resp())

    ranked = generator.rerank_candidates("고추 탄저병", chunks, top_k=3, min_score=0)

    assert [c["content"] for c in ranked] == ["높은 점수 관행", "유기", "관행"]
