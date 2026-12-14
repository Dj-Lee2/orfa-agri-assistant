"""작물 일치 후보 앞당기기(retriever.crops_in_query·_crop_front) — DB·OpenAI 없이."""
import pytest

from backend.chat import retriever


@pytest.fixture(autouse=True)
def _reset_vocab(monkeypatch):
    monkeypatch.setattr(retriever, "_CROP_VOCAB", ["수수"])
    monkeypatch.setattr(retriever, "embed_texts", lambda texts: [[0.1]])


def test_crops_in_query_prefers_longer_names():
    vocab = sorted(["배추", "배", "수수", "복숭아", "고추"], key=len, reverse=True)
    assert retriever.crops_in_query("배추 무름병", vocab) == ["배추"]
    assert retriever.crops_in_query("수수 병해충 친환경 방제", vocab) == ["수수"]
    assert retriever.crops_in_query("고추 탄저병", vocab) == ["고추"]
    assert retriever.crops_in_query("토양 산도 교정", vocab) == []


def test_retrieve_candidates_fronts_crop_matching_rows(monkeypatch):
    seen = {}
    rows = [{"id": f"x{i}", "content": f"일반 병해충 {i}", "source_title": "채소 병해충", "crop": ["고추"]} for i in range(60)]
    rows += [{"id": "s1", "content": "수수 조명나방", "source_title": "농업기술길잡이_수수_2020.pdf", "crop": ["수수"]},
             {"id": "s2", "content": "수수 탄저병", "context_header": "[수수 · 병해충]", "crop": []}]

    def fake_execute(query, params):
        seen["count"] = params[3]
        return rows

    monkeypatch.setattr(retriever.pool, "execute", fake_execute)
    out = retriever.retrieve_candidates("수수 주요 병해충 친환경 방제", match_count=40)
    assert seen["count"] == retriever.CROP_POOL  # 작물이 있으면 넓게 받는다
    assert [r["id"] for r in out[:2]] == ["s1", "s2"]
    assert len(out) == 40 and out[2]["id"] == "x0"  # 나머지는 원래 순서


def test_crop_front_caps_how_many_rows_jump_ahead():
    rows = [{"id": f"m{i}", "content": f"수수 {i}", "crop": ["수수"]} for i in range(50)]
    rows.insert(5, {"id": "other", "content": "토양", "crop": []})
    out = retriever._crop_front(rows, ["수수"], 40)
    assert [r["id"] for r in out[:retriever.CROP_FRONT]] == [f"m{i}" for i in range(retriever.CROP_FRONT)]
    assert out[retriever.CROP_FRONT]["id"] == "other"  # 앞당긴 묶음 다음엔 원래 순서


def test_retrieve_candidates_without_crop_keeps_narrow_pool(monkeypatch):
    seen = {}

    def fake_execute(query, params):
        seen["count"] = params[3]
        return []

    monkeypatch.setattr(retriever.pool, "execute", fake_execute)
    retriever.retrieve_candidates("토양 산도 교정", match_count=40)
    assert seen["count"] == 40


def test_crop_vocab_failure_does_not_break_search(monkeypatch):
    monkeypatch.setattr(retriever, "_CROP_VOCAB", None)

    def flaky(query, params=None):
        if "unnest(crop)" in query:
            raise RuntimeError("db hiccup")
        return [{"id": "a", "content": "본문"}]

    monkeypatch.setattr(retriever.pool, "execute", flaky)
    assert [r["id"] for r in retriever.retrieve_candidates("수수 병해충")] == ["a"]


def test_crop_vocab_is_read_once_and_filtered(monkeypatch):
    monkeypatch.setattr(retriever, "_CROP_VOCAB", None)
    calls = []

    def fake_execute(query, params=None):
        calls.append((query, params))
        return [{"c": "수수"}, {"c": "복숭아"}, {"c": "벼"}, {"c": "apple"}, {"c": "아주아주긴작물이름"}, {"c": None}, {"c": "작물"}]

    monkeypatch.setattr(retriever.pool, "execute", fake_execute)
    assert retriever._crop_vocab() == ["복숭아", "수수"]
    retriever._crop_vocab()
    assert len(calls) == 1
    assert calls[0][1] == (retriever.CROP_MIN_TAGS,)  # 드문(잘못 붙은) 태그는 SQL에서 거른다


def test_one_char_crop_fronts_only_exact_tag_or_title(monkeypatch):
    rows = [{"id": "gyul", "content": "감귤 탄저병", "source_title": "감귤유기재배 매뉴얼.PDF", "crop": ["감귤"]},
            {"id": "gamja", "content": "감자 역병", "source_title": "농업기술길잡이_감자_2020.pdf", "crop": ["감자"]}]
    rows += [{"id": f"x{i}", "content": f"일반 {i}", "crop": []} for i in range(40)]
    rows += [{"id": "gam_tag", "content": "탄저병 방제", "crop": ["감", "단감"]},
             {"id": "gam_title", "content": "탄저병 발생 생태", "source_title": "농업기술길잡이_감_2024.pdf", "crop": []}]

    def fake_execute(query, params):
        return rows

    monkeypatch.setattr(retriever, "_CROP_VOCAB", [])
    monkeypatch.setattr(retriever.pool, "execute", fake_execute)
    out = retriever.retrieve_candidates("감 탄저병 방제", match_count=40)
    assert [r["id"] for r in out[:2]] == ["gam_tag", "gam_title"]
    assert out[2]["id"] == "gyul"  # 감귤·감자는 앞당기지 않고 원래 순서


def test_one_char_crops_skips_verb_like_surfaces():
    from backend.chat.lexical import one_char_crops
    assert one_char_crops("감 탄저병 방제") == ["감"]
    assert one_char_crops("배나무 거름") == ["배"]
    assert one_char_crops("배추 무름병") == []
    assert one_char_crops("자재 파는 곳") == []
