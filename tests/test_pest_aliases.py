"""병해충 옛/새 이름 짝(pest_aliases)과 검색·리랭크 반영 — DB·OpenAI 없이."""
import json

from backend.chat import generator, retriever
from backend.chat.pest_aliases import PEST_NAME_PAIRS, pest_aliases


def test_old_name_maps_to_standard_name_and_back():
    assert pest_aliases("사과 적성병 감염되었는데 치료 방법") == ["붉은별무늬병"]
    assert pest_aliases("배 붉은별무늬병 방제") == ["적성병"]
    assert pest_aliases("고추 탄저병") == []


def test_longer_names_win_and_shared_targets_are_merged():
    # '흑색썩음병'과 '흑부병'은 둘 다 검은썩음병 — 입력에 있는 이름은 다시 넣지 않는다
    assert pest_aliases("포도 흑색썩음병") == ["검은썩음병"]
    assert pest_aliases("검은썩음병") == ["흑부병", "흑색썩음병"]
    assert pest_aliases("모잘록병 예방") == ["잘록병"]
    assert set(pest_aliases("잘록병")) == {"입고병", "모잘록병"}


def test_pairs_are_distinct_and_korean_words():
    import re

    assert len(set(PEST_NAME_PAIRS)) == len(PEST_NAME_PAIRS)
    for old, new in PEST_NAME_PAIRS:
        assert old != new
        for name in (old, new):
            assert re.fullmatch(r"[가-힣]{2,30}", name), name  # RRF SQL의 낱말 모양 검사와 같은 조건


def test_search_terms_add_aliases_for_lexical_side_only(monkeypatch):
    seen = {}

    def fake_execute(query, params):
        seen["params"] = params
        return []

    monkeypatch.setattr(retriever, "embed_texts", lambda texts: seen.setdefault("embedded", texts) and [[0.1]])
    monkeypatch.setattr(retriever.pool, "execute", fake_execute)
    monkeypatch.setattr(retriever, "_CROP_VOCAB", [])  # 작물 목록 DB 조회 없이
    retriever.retrieve_candidates("사과 적성병 치료")
    _vec, terms, text, *_ = seen["params"]
    assert terms == ["사과", "적성병", "치료", "붉은별무늬병"]
    assert text == "사과 적성병 치료"  # 벡터·tsquery 쪽 원문은 그대로
    assert seen["embedded"] == ["사과 적성병 치료"]


def test_rerank_payload_carries_same_as_only_when_relevant():
    chunks = [{"content": "붉은별무늬병은 향나무가 중간기주", "context_header": "[배]"}]
    with_alias = generator._build_candidate_rerank_payload("적성병 치료", chunks)
    assert with_alias["same_as"] == ["붉은별무늬병"]
    assert with_alias["chunks"][0]["index"] == 0
    plain = generator._build_candidate_rerank_payload("고추 탄저병", chunks)
    assert "same_as" not in plain
    assert "same_as" in generator.CANDIDATE_RERANK_PROMPT
    json.dumps(with_alias, ensure_ascii=False)


def test_one_char_crops_get_inflected_forms_without_false_hits():
    from backend.chat.lexical import one_char_crop_forms

    assert one_char_crop_forms("조 병해충 친환경 방제") == ["조는", "조의", "조를", "조와"]
    assert one_char_crop_forms("감나무 거름") == ["감나무", "단감", "감의", "감을"]
    assert one_char_crop_forms("배 검은별무늬병")[:2] == ["배나무", "배는"]
    # 다른 낱말 안의 글자·동사 꼴은 작물로 보지 않는다
    assert one_char_crop_forms("배추 무름병") == []
    assert one_char_crop_forms("조사료 재배") == []
    assert one_char_crop_forms("벼룩잎벌레") == []
    assert one_char_crop_forms("자재 파는 곳") == []
    assert one_char_crop_forms("배가 아파요") == []


def test_search_terms_include_crop_forms_and_aliases():
    assert retriever.search_terms("배 흑성병 방제") == ["흑성병", "방제", "배나무", "배는", "배의", "배를", "검은별무늬병"]


def test_one_char_crop_ignores_common_words_ending_in_particles():
    from backend.chat.lexical import one_char_crop_forms

    assert one_char_crop_forms("토마토뿔나방 밀도 천적 투입") == []  # 밀도(density)
    assert one_char_crop_forms("시설 조도 관리") == []
    assert one_char_crop_forms("밀 붉은곰팡이병") == ["밀은", "밀의", "밀을"]
