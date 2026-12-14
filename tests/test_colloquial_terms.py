"""입말 → 문헌 용어(lexical.colloquial_aliases)와 어휘 검색 낱말 합치기."""
from backend.chat.lexical import colloquial_aliases
from backend.chat.retriever import search_terms


def test_fertilizer_question_gets_literature_terms():
    assert colloquial_aliases("감귤 거름 주는 양과 시기") == ["시비", "비료"]


def test_top_dressing_is_not_counted_twice_as_plain_fertilizer():
    assert colloquial_aliases("고추 웃거름 언제 줘요") == ["추비"]


def test_planting_and_pruning_words():
    assert colloquial_aliases("삽주 심는 시기") == ["정식", "파종", "재식"]
    assert colloquial_aliases("사과 가지치기 요령") == ["전정"]


def test_plain_question_gets_nothing():
    assert colloquial_aliases("고추 탄저병 친환경 방제") == []
    assert colloquial_aliases("") == []


def test_search_terms_appends_aliases_after_question_words():
    terms = search_terms("감귤 거름 주는 양과 시기")
    assert terms[:2] == ["감귤", "거름"]
    assert "시비" in terms and "비료" in terms
