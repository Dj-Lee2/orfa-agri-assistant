"""지원모아 농업 묶음(agri-feed.json) 검색과 챗 도구 search_support_programs — 네트워크 없이."""
from __future__ import annotations

from types import SimpleNamespace

import requests

from backend.api import jiwonmoa
from backend.chat import tools
from backend.chat.tools import PlannedToolCall

TODAY = "2026-10-06"
FEED = {
    "builtAt": "2026-10-06T09:14",
    "items": [
        {"id": "gov24:1", "k": "s", "src": "gov24", "t": "친환경 벼 재배농가 보전금 지원", "ag": "경상남도 함양군",
         "rg": ["경남"], "sp": ["현금"], "sm": "친환경 벼 재배 농가의 소득 보전", "pt": "매년 4월", "py": "정기"},
        {"id": "bizinfo:2", "k": "n", "src": "bizinfo", "t": "2026 유기농업자재 지원사업 공고", "ag": "충청남도",
         "rg": ["충남"], "s": "2026-10-01", "e": "2026-10-20", "pt": "2026-10-01 ~ 2026-10-20", "pd": "2026-09-30"},
        {"id": "bizinfo:3", "k": "n", "src": "bizinfo", "t": "유기농업자재 지원 (마감)", "rg": ["충남"],
         "s": "2026-09-01", "e": "2026-09-30"},
        {"id": "gov24:4", "k": "s", "src": "gov24", "t": "유기농업자재 지원", "ag": "농림축산식품부", "rg": ["전국"],
         "sm": "유기농업자재 구입비 일부 지원"},
        {"id": "gov24:5", "k": "s", "src": "gov24", "t": "벼룩시장 운영 지원", "rg": ["전국"]},
        {"id": "gov24:6", "k": "s", "src": "gov24", "t": "청년창업농 영농정착 지원", "rg": ["전북"], "tp": ["청년·귀농·교육"]},
    ],
}


def test_search_drops_closed_and_ranks_title_hits():
    r = jiwonmoa.search_programs("유기농업자재 지원", feed=FEED, today=TODAY)
    ids = [i["id"] for i in r["items"]]
    assert "bizinfo:3" not in ids  # 마감 지남
    assert ids[:2] == ["bizinfo:2", "gov24:4"]  # 같은 점수면 모집 공고 먼저
    assert r["terms"] == ["유기농업자재"]  # '지원'은 일반 낱말이라 뺀다


def test_region_filter_keeps_nationwide():
    r = jiwonmoa.search_programs("유기농업자재", region="전라남도", feed=FEED, today=TODAY)
    assert r["region"] == "전남광주"
    assert [i["id"] for i in r["items"]] == ["gov24:4"]
    r = jiwonmoa.search_programs("유기농업자재", region="충남", feed=FEED, today=TODAY)
    assert [i["id"] for i in r["items"]] == ["bizinfo:2", "gov24:4"]


def test_one_char_crop_matches_word_boundary_only():
    r = jiwonmoa.search_programs("유기농 벼 농가가 받을 수 있는 지원사업", feed=FEED, today=TODAY)
    ids = [i["id"] for i in r["items"]]
    assert "gov24:1" in ids
    assert "gov24:5" not in ids  # '벼룩'의 '벼'는 아님


def test_lines_and_urls():
    item = FEED["items"][1]
    line = jiwonmoa.item_line(item, TODAY)
    assert line.startswith("[모집 공고] 2026 유기농업자재 지원사업 공고")
    assert "접수 중 · 마감 2026-10-20" in line
    assert "https://jiwonmoa.orfa.shop/#tab=open&id=bizinfo%3A2" in line
    assert jiwonmoa.detail_url(FEED["items"][0]) == "https://jiwonmoa.orfa.shop/#tab=services&id=gov24%3A1"
    assert jiwonmoa.list_url("친환경 벼", "경남").startswith("https://jiwonmoa.orfa.shop/#tab=open&au=")


def test_feed_cache_and_stale_fallback(monkeypatch):
    jiwonmoa.reset_feed_cache()
    calls = []

    def fake_get(url, **kwargs):
        calls.append(url)
        return SimpleNamespace(raise_for_status=lambda: None, json=lambda: FEED)

    monkeypatch.setattr(jiwonmoa, "get_with_retries", fake_get)
    assert jiwonmoa.load_feed(now=1000.0) is FEED
    assert jiwonmoa.load_feed(now=1000.0 + 60) is FEED
    assert len(calls) == 1  # 30분 안에는 다시 받지 않는다

    def boom(url, **kwargs):
        raise requests.ConnectionError("down")

    monkeypatch.setattr(jiwonmoa, "get_with_retries", boom)
    assert jiwonmoa.load_feed(now=1000.0 + jiwonmoa.FEED_TTL_SECONDS + 1) is FEED  # 직전 캐시로 버틴다
    jiwonmoa.reset_feed_cache()
    assert jiwonmoa.load_feed(now=5000.0) is None
    assert jiwonmoa.search_programs("벼", feed=None)["ok"] is False


def test_tool_summary_and_failures(monkeypatch):
    monkeypatch.setattr(jiwonmoa, "load_feed", lambda now=None: FEED)
    monkeypatch.setattr(jiwonmoa.dt, "date", SimpleNamespace(today=lambda: SimpleNamespace(isoformat=lambda: TODAY)))
    ok = tools.execute_planned_call(PlannedToolCall("search_support_programs", {"keyword": "유기농업자재", "region": "충남"}, "x"))
    assert ok.outcome.ok
    assert "지원모아 농업 지원사업 충남·전국 '유기농업자재' 검색 2건" in ok.outcome.summary
    assert "(지원모아 2026-10-06 09:14 수집 자료)" in ok.outcome.summary
    assert "'보기' 주소를 [사업명](주소) 링크로" in ok.outcome.summary
    assert "https://jiwonmoa.orfa.shop/#tab=open&id=bizinfo%3A2" in ok.outcome.summary
    assert ok.outcome.label == "지원모아 지원사업 · 유기농업자재 · 충남"

    none = tools.execute_planned_call(PlannedToolCall("search_support_programs", {"keyword": "아보카도"}, "x"))
    assert not none.outcome.ok and "찾지 못했습니다" in none.outcome.summary

    monkeypatch.setattr(jiwonmoa, "load_feed", lambda now=None: None)
    down = tools.execute_planned_call(PlannedToolCall("search_support_programs", {"keyword": "벼"}, "x"))
    assert not down.outcome.ok and "불러오지 못했습니다" in down.outcome.summary
    empty = tools.execute_planned_call(PlannedToolCall("search_support_programs", {}, "x"))
    assert not empty.outcome.ok


def test_answer_prompts_require_jiwonmoa_links():
    # 실시간 조회 출처 카드에는 링크가 없다(frontend getSourceUrl) — 답변 본문이 지원모아 주소를 링크해야 한다
    from backend.chat.generator import SYSTEM_PROMPT, SYSTEM_PROMPT_OPEN

    for prompt in (SYSTEM_PROMPT, SYSTEM_PROMPT_OPEN):
        assert "'보기' 주소를 [사업명](주소) 링크로" in prompt
