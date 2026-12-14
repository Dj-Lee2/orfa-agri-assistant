from backend.chat import generator


def test_build_context_trims_oversized_context_to_token_budget(monkeypatch):
    monkeypatch.setattr(generator.settings, "chat_context_max_tokens", 80)
    chunks = [
        {
            "filename": "유기농경지 토양 양분관리_2010.PDF",
            "page_start": 1,
            "page_end": 1,
            "content": "토양 양분 관리와 퇴비 사용 기준을 설명합니다. " * 200,
        },
        {
            "filename": "토마토 유기재배 매뉴얼_2010.PDF",
            "page_start": 2,
            "page_end": 2,
            "content": "이 두 번째 청크는 예산 초과 시 빠져야 합니다.",
        },
    ]

    context = generator.build_context(chunks)

    assert generator._count_tokens(context) <= 80
    assert "토큰 예산으로 일부 생략" in context
    assert "두 번째 청크" not in context


def test_build_messages_keeps_recent_history_by_token_budget(monkeypatch):
    monkeypatch.setattr(generator.settings, "chat_context_max_tokens", 200)
    monkeypatch.setattr(generator.settings, "chat_history_max_tokens", 40)
    history = [
        {"role": "user", "content": "오래된 질문 " * 200},
        {"role": "assistant", "content": "최근 답변"},
        {"role": "user", "content": "최근 질문"},
    ]

    messages = generator.build_messages("현재 질문", [], history=history)
    contents = [message["content"] for message in messages]

    assert not any("오래된 질문" in content for content in contents)
    assert any(content == "최근 답변" for content in contents)
    assert any(content == "최근 질문" for content in contents)
    assert contents[-1].endswith("질문: 현재 질문")


def test_build_context_prioritizes_realtime_tools_before_long_manual_chunks(monkeypatch):
    from backend.chat.tools import ToolCallOutcome

    monkeypatch.setattr(generator.settings, "chat_context_max_tokens", 120)
    chunks = [
        {
            "filename": "유기농경지 토양 양분관리_2010.PDF",
            "page_start": 1,
            "page_end": 1,
            "content": "매우 긴 내부 매뉴얼 본문입니다. " * 200,
        },
        {
            "filename": "토마토 유기재배 매뉴얼_2010.PDF",
            "page_start": 2,
            "page_end": 2,
            "content": "두 번째 매뉴얼 본문입니다. " * 100,
        },
    ]
    tool_outcome = ToolCallOutcome(
        tool="get_weather_forecast",
        label="기상 단기예보 · 전남 나주시 남평읍",
        ok=True,
        summary="현재 기온 24.5℃ · 강수확률 10%",
        url="/weather",
        checked_at="2026-10-20 11:00 KST",
    )

    context = generator.build_context(chunks, tool_sources=[tool_outcome])

    assert generator._count_tokens(context) <= 120
    assert "실시간 조회 [3]" in context
    assert "현재 기온 24.5℃" in context
    assert "ORFA 내부 자료 [1]" in context
