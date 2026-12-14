"""사이드바 공공데이터 기능을 챗에서 잇는 function calling 계획기·실행기.

설계(2026-08-12): 답변 생성 전에 도구 단계를 1회 실행한다 —
planner(LLM, tool_choice=auto)가 필요한 도구를 고르면 병렬 실행하고,
성공 결과만 내부 RAG 청크 다음 번호의 '실시간 조회 자료'로 컨텍스트·출처에
주입한다(generator.build_context / 라우터 _build_all_sources와 번호 규약 공유).
실패 결과는 번호 없는 상태 메모로만 전달해 생성기가 부족한 정보(지역·지번·작물)를
되물을 수 있게 한다. 지원사업은 2026-10-03부터 형제 사이트 지원모아가 수집하고, 챗은 지원모아의 농업 묶음(agri-feed.json)을 읽는다(2026-10-06).

소스 kind는 "data"(실시간 조회) — 프론트 chat-sources.ts / answer-sources.tsx가
이 kind를 렌더한다. 도구를 추가할 때는 TOOL_SPECS와 _EXECUTORS를 함께 갱신할 것.
planner 모델(settings.llm_model)은 temperature 커스텀을 거부할 수 있어
(generator.py의 gpt-5.6 전례) temperature를 아예 보내지 않는다.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from openai import OpenAI

from backend.config import settings
from backend.openai_client import create_openai_client
from backend.openai_observability import record_openai_usage, require_openai_provider_budget
from backend.api.address import search_address
from backend.api.crop_db import get_crop_list as get_crop_variety_list
from backend.api.fertilizer import (
    RICE_CROP_CODE,
    get_crop_list as get_fertilizer_crop_list,
    get_fertilizer_prescription as fetch_fertilizer_prescription,
)
from backend.api.kamis import get_daily_price, get_eco_price
from backend.api.nongsaro import get_farm_work_recommendations, get_farm_work_schedules
from backend.api.pest_db import get_pest_list
from backend.api.soil import get_all_soil_by_region
from backend.api.weather import (
    format_precipitation_mm_value,
    get_weather_all,
    lookup_grid,
    resolve_warning_region,
    search_grid,
)
from backend.api.weather_warnings import get_weather_warnings

logger = logging.getLogger(__name__)

_KST = ZoneInfo("Asia/Seoul")

# 한 턴에 실행할 도구 호출 상한 — planner 폭주로 외부 API를 두드리지 않게 막는다.
# (문헌 검색 가상 도구는 외부 API 실행이 아니라 상한에 세지 않는다.)
MAX_PLANNED_CALLS = 4

# planner 전용 가상 도구: 실행기가 아니라 라우터의 RAG(내부 문헌 검색) 실행 여부 신호.
# 3안(2026-08-12 오너 승인): 순수 실시간 조회 질문은 문헌 검색을 건너뛴다.
DOCUMENT_SEARCH_TOOL = "search_orfa_documents"
_HISTORY_TAIL = 6
_HISTORY_CHAR_CUT = 300
_SNIPPET_CUT = 180
_LIST_LIMIT = 5

_client: OpenAI | None = None

# reasoning_effort 파라미터를 거부한 모델 캐시 — gpt-5.6 계열은 chat/completions에서
# function tools를 쓰려면 reasoning_effort="none"이 필수인 반면(400 실측),
# 구형/타 모델은 이 파라미터 자체를 거부할 수 있다. generator의 temperature
# 방어 패턴과 동일하게 실패 왕복을 1회로 제한한다.
_no_reasoning_effort_models: set[str] = set()


def _get_client() -> OpenAI:
    global _client
    if _client is None:
        _client = create_openai_client()
    return _client


def _create_planner_completion(client: OpenAI, model: str, messages: list[dict]):
    create_kwargs: dict = {
        "model": model,
        "messages": messages,
        "tools": TOOL_SPECS,
        "tool_choice": "auto",
        "max_completion_tokens": settings.openai_planner_max_output_tokens,
    }
    estimated_input_tokens = len(
        json.dumps({"messages": messages, "tools": TOOL_SPECS}, ensure_ascii=False)
    )
    estimated_tokens = estimated_input_tokens + settings.openai_planner_max_output_tokens

    def create(**kwargs):
        require_openai_provider_budget(estimated_tokens=estimated_tokens)
        try:
            return client.chat.completions.create(**kwargs)
        except Exception:
            record_openai_usage(
                "planner",
                outcome="error",
                model=model,
                estimated_input_tokens=estimated_input_tokens,
            )
            raise

    if model in _no_reasoning_effort_models:
        return create(**create_kwargs)
    try:
        return create(reasoning_effort="none", **create_kwargs)
    except Exception as exc:
        message = str(exc).lower()
        if "reasoning_effort" in message or "reasoning" in message:
            _no_reasoning_effort_models.add(model)
            logger.info("model %s rejects reasoning_effort; planning without it from now on", model)
            return create(**create_kwargs)
        raise


def _now_kst() -> str:
    return datetime.now(_KST).strftime("%Y-%m-%d %H:%M KST")


# -- 결과 컨테이너 -------------------------------------------------------------

@dataclass
class ToolCallOutcome:
    """도구 실행 1건의 결과 — 컨텍스트 블록과 출처 카드의 단일 근원.

    emits_source=False면 컨텍스트/출처 번호를 받지 않는다(결과가 다른 소스
    채널로 흘러가는 도구용 — 지금은 없음).
    """

    tool: str
    label: str
    ok: bool
    summary: str
    url: str = ""
    checked_at: str = ""
    snippet: str = ""
    emits_source: bool = True

    def as_context(self, index: int) -> str:
        return (
            f"--- 실시간 조회 [{index}] {self.label} ({self.checked_at} 조회) ---\n"
            f"{self.summary}"
        )

    def as_source(self, index: int) -> dict:
        return {
            "index": index,
            "filename": self.label,
            "page_start": 0,
            "page_end": 0,
            "label": self.label,
            "kind": "data",
            "url": self.url,
            "publisher": "ORFA 실시간 조회",
            "trust_level": "official",
            "checked_at": self.checked_at,
            "snippet": self.snippet or " ".join(self.summary.split())[:_SNIPPET_CUT],
        }


@dataclass
class PlannedToolCall:
    name: str
    arguments: dict
    label: str


@dataclass
class ToolExecution:
    call: PlannedToolCall
    outcome: ToolCallOutcome


# -- 도구 스키마 ---------------------------------------------------------------

TOOL_LABELS: dict[str, str] = {
    DOCUMENT_SEARCH_TOOL: "ORFA 문헌 검색",
    "get_weather_forecast": "기상 예보",
    "get_weather_warnings": "기상 특보",
    "get_soil_exam": "토양 검정",
    "get_fertilizer_prescription": "비료 처방",
    "get_agri_price": "농산물 시세",
    "search_pest": "병해충 정보",
    "search_crop_variety": "품종 정보",
    "get_farm_work_calendar": "농작업 일정",
    "search_organic_materials": "유기농업자재 공시",
    "search_support_programs": "지원모아 지원사업",
}

TOOL_SPECS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": DOCUMENT_SEARCH_TOOL,
            "description": (
                "ORFA 내부 문헌(유기농 매뉴얼·연구자료·PDF·노트)을 검색한다. "
                "재배 방법·원리·기준·해석·권장사항 등 지식이 조금이라도 필요하면 다른 도구와 함께 호출하고, "
                "순수 수치·현황 확인(오늘 날씨, 현재 시세, 토양검정 수치 등)에는 호출하지 않는다."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "search_query": {
                        "type": "string",
                        "description": (
                            "문헌 검색에 쓸 독립된 한국어 질문 한 문장. 이전 대화에서 이어지는 질문이면 "
                            "'그거·그럼·이건'이 가리키는 작물·병해충·자재·주제를 대화에서 찾아 채워 넣는다. "
                            "예: 앞에서 고추 탄저병을 이야기했고 '그럼 언제 뿌려요?'라면 "
                            "'고추 탄저병 친환경 방제 자재 살포 시기'. 대화에 없는 내용은 지어내지 않는다."
                        ),
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_weather_forecast",
            "description": "지역의 현재 기상 실황과 6시간 시간별·3일 일별 예보(기상청 단기예보)를 조회한다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "location": {
                        "type": "string",
                        "description": "읍·면·동(또는 리)까지 포함한 지역명. 예: '나주시 남평읍', '봉황면 옥산리'",
                    },
                },
                "required": ["location"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_weather_warnings",
            "description": "현재 발효 중인 기상특보(폭염·호우·강풍 등)를 조회한다. 지역을 주면 해당 지역 해당 여부도 판정한다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "location": {
                        "type": "string",
                        "description": "시·군 단위 지역명(선택). 예: '나주시'. 비우면 전국 요약.",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_soil_exam",
            "description": "흙토람 토양검정 화학성(pH·유기물·유효인산·칼륨·EC 등)을 법정동 단위로 조회한다. 지번을 주면 해당 필지만 추린다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "address": {
                        "type": "string",
                        "description": "읍·면·동(또는 리)까지 포함한 주소. 예: '나주시 봉황면 옥산리'",
                    },
                    "jibun": {
                        "type": "string",
                        "description": "필지 지번(선택). 예: '123-4'",
                    },
                },
                "required": ["address"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_fertilizer_prescription",
            "description": "토양검정 필지(주소+지번)와 작물로 흙토람 비료사용처방(질소·인산·칼리 밑거름/웃거름, 퇴비량)을 조회한다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "address": {
                        "type": "string",
                        "description": "읍·면·동(또는 리)까지 포함한 주소. 예: '나주시 봉황면 옥산리'",
                    },
                    "jibun": {
                        "type": "string",
                        "description": "토양검정을 받은 필지 지번. 예: '123-4'",
                    },
                    "crop_name": {
                        "type": "string",
                        "description": "흙토람의 정확한 작물 유형명. 예: '벼', '마늘', '고추(노지)', '고추(시설)'",
                    },
                    "rice_quality_code": {
                        "type": "string",
                        "enum": ["1", "2", "3"],
                        "description": "벼일 때 필수. 1=고품질쌀(9kg), 2=최고쌀(9kg), 3=최고쌀(8kg)",
                    },
                },
                "required": ["address", "jibun", "crop_name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_agri_price",
            "description": "농산물 도매·소매 시세를 조회한다(KAMIS 스냅샷). price_type='eco'면 친환경 농산물 시세.",
            "parameters": {
                "type": "object",
                "properties": {
                    "item_name": {
                        "type": "string",
                        "description": "품목명(선택). 예: '쌀', '배추', '사과'. 비우면 주요 품목 전반.",
                    },
                    "price_type": {
                        "type": "string",
                        "enum": ["daily", "eco"],
                        "description": "daily=일반 일일 시세(기본), eco=친환경 농산물 시세",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_pest",
            "description": "작물별 병해충 정보(증상·방제)를 검색한다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "crop_name": {"type": "string", "description": "작물명(선택). 예: '고추'"},
                    "keyword": {"type": "string", "description": "병해충명·증상 키워드(선택). 예: '탄저병', '진딧물'"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_crop_variety",
            "description": "작물 품종 데이터베이스에서 품종 특성 정보를 검색한다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "crop_name": {"type": "string", "description": "작물명(선택). 예: '벼'"},
                    "keyword": {"type": "string", "description": "품종명·특성 키워드(선택). 예: '새청무', '내병성'"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_farm_work_calendar",
            "description": "농사로 작목 분야별 재배 일정과 시기별 농작업(지금 할 일)을 조회한다.",
            "parameters": {
                "type": "object",
                "properties": {
                    "crop_group": {
                        "type": "string",
                        "description": "작목 분야 또는 작목명. 예: '벼', '식량작물', '채소'",
                    },
                    "schedule": {
                        "type": "string",
                        "description": "재배 일정(작형) 키워드(선택). 예: '중만생종', '노지'",
                    },
                    "date": {
                        "type": "string",
                        "description": "기준 날짜 YYYY-MM-DD(선택). 비우면 오늘.",
                    },
                },
                "required": ["crop_group"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_organic_materials",
            "description": (
                "지금 유효한 유기농업자재 공시(국립농산물품질관리원)를 검색한다. 상표명·자재명·공시번호뿐 아니라 "
                "주성분(원료)·시험작물·적용 병해충으로도 찾고, 주성분 함량·작물별 사용량·처리 방법·가격을 돌려준다. "
                "특정 원료로 만든 자재(예: 제충국, 님, 고삼, 보르도액), 어떤 병해충·작물에 쓸 수 있는 공시 자재, "
                "자재 추천·목록·비교를 물으면 호출한다(방제 원리 설명이 필요하면 문헌 검색과 함께)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "keyword": {
                        "type": "string",
                        "description": (
                            "핵심 낱말 1~2개만. 원료면 원료 이름('제충국', '님오일', '고삼'), 병해충이면 "
                            "'작물 병해충'('고추 탄저병') 또는 병해충 이름('진딧물'), 상표명·공시번호도 된다. "
                            "'기반·성분·추천·자재·유기농업자재' 같은 말은 넣지 않는다."
                        ),
                    },
                },
                "required": ["keyword"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_support_programs",
            "description": (
                "정부·지자체 농업 지원사업(모집 공고·보조금·장려금·바우처 등)을 지원모아에서 검색한다. "
                "하루 두 번 갱신되는 공공데이터(기업마당·K-Startup·국고보조금·보조금24) 중 농업 관련, 마감 지난 것 제외."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "keyword": {
                        "type": "string",
                        "description": "작물·분야·대상 낱말. 예: '친환경 벼', '유기농업자재', '청년 창업농', '스마트팜'",
                    },
                    "region": {
                        "type": "string",
                        "description": "시·도(있을 때만). 예: '전북', '충남', '경기'. 대화에 없으면 비운다.",
                    },
                },
                "required": ["keyword"],
            },
        },
    },
]

PLANNER_SYSTEM_PROMPT = """당신은 ORFA 유기농 상담 챗봇의 검색 계획기입니다. 질문에 어떤 자료가 필요한지 판단해 도구를 호출하세요.

규칙:
- 실시간·조회형 데이터(기상 예보/특보, 토양검정, 비료 처방, 농산물 시세, 병해충, 품종, 농작업 일정, 유기농업자재 공시, 정부·지자체 지원사업)가 필요하면 해당 도구를 호출하세요.
- 보조금·지원사업·장려금·바우처·모집 공고·신청할 수 있는 사업을 물으면 search_support_programs를 호출하세요(문헌의 옛 사업 설명보다 우선).
- 유기농업자재를 추천·소개해 달라거나, 어떤 원료(제충국·님·고삼·보르도액 등)로 만든 자재, 어떤 병해충·작물에 쓸 수 있는 자재를 물으면 search_organic_materials를 호출하세요(keyword는 원료·병해충 핵심 낱말만). 방제 원리나 사용 요령 설명이 필요하면 search_orfa_documents도 함께 호출합니다.
- search_orfa_documents(내부 문헌 검색)는 재배 방법·원리·기준·해석·권장사항 등 지식·설명이 조금이라도 필요하면 다른 도구와 함께 반드시 호출하세요. 순수 수치·현황 확인(오늘 날씨, 현재 시세, 토양검정 수치 조회 등)에는 호출하지 않습니다. 애매하면 호출하는 쪽을 택하세요.
- search_orfa_documents를 호출할 때는 search_query에 검색용 질문을 꼭 채우세요. 질문이 그 자체로 분명하면 사용자 표현을 거의 그대로 쓰고, 앞 대화에 기대는 질문('그럼', '그거', '이건')이면 가리키는 작물·병해충·자재·주제를 대화에서 찾아 넣으세요.
- 재배 방법·원리·개념만 묻는 일반 지식 질문에는 실시간 도구를 호출하지 마세요(문헌 검색만 하거나 아무것도 호출하지 않습니다).
- 지역명·지번·작물명·품목명은 사용자의 표현과 대화 맥락에서 그대로 뽑아 전달하고, 대화에 없는 값을 지어내지 마세요. 필요한 값이 대화에 없으면 그 도구는 호출하지 않습니다.
- 여러 정보가 필요하면 필요한 도구를 한 번에 모두 호출하세요."""

# planner가 데이터 도구만 골랐어도 해석·권장이 필요한 질문이면 문헌을 강제한다.
# 과포함(문헌을 더 태움)은 품질에 무해하고 속도만 잃는 방향이라, 애매한 표현은 넣는다.
_DOCUMENT_INTENT_MARKERS: tuple[str, ...] = (
    "방법", "어떻게", "어떡", "왜", "개선", "추천", "권장", "해야", "하면 좋",
    "주의", "대책", "관리", "방제", "원인", "기준", "적정", "진단", "해석",
    "평가", "비교", "차이", "괜찮", "좋을까", "문제없", "문제 없",
)


def needs_document_context(query: str) -> bool:
    """해석성 질문 판정 — planner가 문헌을 빠뜨려도 RAG를 강제하는 안전 가드."""
    normalized = (query or "").lower()
    return any(marker in normalized for marker in _DOCUMENT_INTENT_MARKERS)


def data_tool_calls(planned_calls: list["PlannedToolCall"]) -> list["PlannedToolCall"]:
    """실행기가 있는(=실제 외부 조회) 도구 호출만 — 문헌 검색 가상 도구 제외."""
    return [call for call in planned_calls if call.name in _EXECUTORS]


_SEARCH_QUERY_MAX_CHARS = 300


def document_search_query(planned_calls: list["PlannedToolCall"]) -> str | None:
    """planner가 문헌 검색에 붙인 검색용 질문(대화 맥락을 채운 것). 없으면 None."""
    for call in planned_calls:
        if call.name != DOCUMENT_SEARCH_TOOL:
            continue
        value = " ".join(str(call.arguments.get("search_query") or "").split())
        if value:
            return value[:_SEARCH_QUERY_MAX_CHARS]
    return None


def should_run_rag(planned_calls: list["PlannedToolCall"], query: str) -> tuple[bool, str]:
    """내부 문헌 검색(RAG) 실행 여부와 판정 사유.

    기본값은 문헌 실행이다 — 도구 비활성/게이트 비활성/planner 무계획이면 기존
    동작(항상 RAG) 그대로. 순수 실시간 조회(데이터 도구만 + 해석성 표현 없음)일
    때만 건너뛴다. 롤백: env CHAT_RAG_GATE_ENABLED=0.
    """
    if not settings.chat_tools_enabled:
        return True, "tools_disabled"
    if not settings.chat_rag_gate_enabled:
        return True, "gate_disabled"
    if any(call.name == DOCUMENT_SEARCH_TOOL for call in planned_calls):
        return True, "planner_requested_documents"
    if not data_tool_calls(planned_calls):
        return True, "no_data_tools_planned"
    if needs_document_context(query):
        return True, "interpretive_query_guard"
    return False, "realtime_tools_only"


# -- planner -------------------------------------------------------------------

def _planner_messages(query: str, history: list[dict] | None) -> list[dict]:
    messages: list[dict] = [{"role": "system", "content": PLANNER_SYSTEM_PROMPT}]
    for msg in (history or [])[-_HISTORY_TAIL:]:
        role = str(msg.get("role") or "user")
        if role not in ("user", "assistant"):
            role = "user"
        content = str(msg.get("content") or "")[:_HISTORY_CHAR_CUT]
        if content:
            messages.append({"role": role, "content": content})
    messages.append({"role": "user", "content": query})
    return messages


def _call_label(name: str, arguments: dict) -> str:
    base = TOOL_LABELS.get(name, name)
    hint = ""
    for key in ("location", "address", "item_name", "keyword", "crop_group", "crop_name"):
        value = str(arguments.get(key) or "").strip()
        if value:
            hint = value
            break
    return f"{base} · {hint}" if hint else base


def plan_tool_calls(query: str, history: list[dict] | None = None) -> list[PlannedToolCall]:
    """LLM function calling으로 실행할 도구 목록을 고른다. 실패 시 빈 목록.

    한 라운드만 실행한다 — 다단계 의존(주소→코드→조회)은 실행기가 내부에서
    처리하므로 챗 지연을 예측 가능하게 유지한다.
    """
    if not settings.chat_tools_enabled:
        return []
    try:
        response = _create_planner_completion(
            _get_client(), settings.llm_model, _planner_messages(query, history)
        )
        record_openai_usage("planner", response, model=settings.llm_model)
        tool_calls = response.choices[0].message.tool_calls or []
    except Exception:
        logger.warning("chat tool planning failed — 도구 없이 계속한다", exc_info=True)
        return []

    planned: list[PlannedToolCall] = []
    executable_count = 0
    seen: set[str] = set()
    for tool_call in tool_calls:
        function = getattr(tool_call, "function", None)
        name = getattr(function, "name", "") if function else ""
        if name not in _EXECUTORS and name != DOCUMENT_SEARCH_TOOL:
            continue
        if name in _EXECUTORS and executable_count >= MAX_PLANNED_CALLS:
            continue
        try:
            arguments = json.loads(getattr(function, "arguments", "") or "{}")
        except (TypeError, ValueError):
            arguments = {}
        if not isinstance(arguments, dict):
            arguments = {}
        key = f"{name}:{json.dumps(arguments, sort_keys=True, ensure_ascii=False)}"
        if key in seen:
            continue
        seen.add(key)
        planned.append(PlannedToolCall(name=name, arguments=arguments, label=_call_label(name, arguments)))
        if name in _EXECUTORS:
            executable_count += 1
    return planned


def execute_planned_call(call: PlannedToolCall) -> ToolExecution:
    """도구 1건 실행 — 어떤 실패도 챗을 죽이지 않고 ok=False 결과로 바꾼다."""
    try:
        return _EXECUTORS[call.name](call)
    except Exception:
        logger.warning("chat tool %s failed", call.name, exc_info=True)
        return ToolExecution(
            call=call,
            outcome=ToolCallOutcome(
                tool=call.name,
                label=call.label,
                ok=False,
                summary="조회 중 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요.",
                checked_at=_now_kst(),
            ),
        )


# -- 공통 헬퍼 -------------------------------------------------------------------

def _failed(call: PlannedToolCall, summary: str, label: str | None = None) -> ToolExecution:
    return ToolExecution(
        call=call,
        outcome=ToolCallOutcome(
            tool=call.name,
            label=label or call.label,
            ok=False,
            summary=summary,
            checked_at=_now_kst(),
        ),
    )


def _succeeded(
    call: PlannedToolCall,
    label: str,
    summary: str,
    url: str,
    snippet: str = "",
    emits_source: bool = True,
) -> ToolExecution:
    return ToolExecution(
        call=call,
        outcome=ToolCallOutcome(
            tool=call.name,
            label=label,
            ok=True,
            summary=summary,
            url=url,
            checked_at=_now_kst(),
            snippet=snippet,
            emits_source=emits_source,
        ),
    )


def _arg(call: PlannedToolCall, key: str) -> str:
    return str(call.arguments.get(key) or "").strip()


def _mean(items: list[dict], key: str) -> float | None:
    values = []
    for item in items:
        try:
            values.append(float(str(item.get(key) or "").strip()))
        except (TypeError, ValueError):
            continue
    return round(sum(values) / len(values), 2) if values else None


def _compact_jibun(text: str) -> str:
    compacted = re.sub(r"\s+", "", (text or "").replace("번지", ""))
    match = re.search(r"(산)?(\d+)(?:-(\d+))?$", compacted)
    if not match:
        return compacted
    mountain, main, sub = match.groups()
    return f"{'산' if mountain else ''}{int(main)}" + (f"-{int(sub)}" if sub is not None else "")


def _parcel_jibun(address: str) -> str:
    """공급자 주소 끝의 지번만 정규화해 부분문자열 오선택을 막는다."""
    match = re.search(r"(?:^|\s)((?:산\s*)?\d+(?:\s*-\s*\d+)?)\s*(?:번지)?\s*$", address or "")
    return _compact_jibun(match.group(1)) if match else ""


def _region_level_items(keyword: str) -> list[dict]:
    """법정동코드 검색에서 읍·면·동/리 수준 항목만 — 시도·시군구 행 제외."""
    result = search_address(keyword)
    return [
        item
        for item in (result.get("items") or [])
        if len(str(item.get("code") or "")) == 10 and str(item["code"])[5:8] != "000"
    ]


def _exact_region_candidate(candidates: list[dict], query: str, field: str) -> dict | None:
    """Return one exact administrative-level suffix match, never a ranked first child."""
    compact_query = re.sub(r"\s+", "", query or "")
    if not compact_query:
        return None
    exact = [
        item
        for item in candidates
        if re.sub(r"\s+", "", str(item.get(field) or "")).endswith(compact_query)
    ]
    return exact[0] if len(exact) == 1 else None


def _resolve_stdg_code(address: str) -> tuple[dict | None, list[dict]]:
    """주소 텍스트 → (법정동코드 항목, 후보 목록). 읍·면·동/리 수준만 인정.

    search_address는 연속 부분일치만 지원해 '나주시 옥산리'(중간 생략형)가
    비므로, 마지막 토큰으로 찾고 나머지 토큰 AND로 거르는 폴백을 둔다.
    전국에 동명 지역(예: 옥산리)이 흔하다 — 서로 다른 시군구 후보가 여럿이면
    첫 항목을 찍지 말고 (None, 후보들)을 돌려 실행기가 되묻게 한다.
    """
    candidates = _region_level_items(address)
    if not candidates:
        tokens = [token for token in re.split(r"\s+", address.strip()) if token]
        if len(tokens) >= 2:
            # 표준 주소와 공백 무시 비교 — "전주시완산구"처럼 시·구를 붙여 써도 매칭
            candidates = [
                item
                for item in _region_level_items(tokens[-1])
                if all(
                    token in re.sub(r"\s+", "", str(item.get("address") or ""))
                    for token in tokens[:-1]
                )
            ]
    if not candidates:
        return None, []
    if len(candidates) == 1:
        return candidates[0], candidates
    return _exact_region_candidate(candidates, address, "address"), candidates


def _ambiguous_region_message(address: str, candidate_addresses: list[str]) -> str:
    unique: list[str] = []
    for candidate in candidate_addresses:
        if candidate and candidate not in unique:
            unique.append(candidate)
    listed = " / ".join(unique[:5])
    return (
        f"'{address}'이(가) 여러 지역에 있습니다: {listed}"
        + (" 등" if len(unique) > 5 else "")
        + ". 어느 지역인지 시·군(구)까지 사용자에게 확인하세요."
    )


_MISSING_REGION_GUIDE = "지역을 찾지 못했습니다. 시·군과 읍·면·동(리)까지 알려주시면 조회할 수 있습니다 (예: 나주시 봉황면 옥산리)."


# -- 실행기: 기상 ---------------------------------------------------------------

def _format_weather_now(now: dict) -> str:
    data = now.get("data") or {}
    if not data:
        return ""
    bits = []
    if str(data.get("T1H") or "").strip():
        bits.append(f"기온 {data['T1H']}℃")
    if str(data.get("REH") or "").strip():
        bits.append(f"습도 {data['REH']}%")
    pty = str(data.get("PTY") or "").strip()
    if pty and pty != "없음":
        bits.append(f"강수형태 {pty}")
    rn1 = str(data.get("RN1") or "").strip()
    if rn1 and rn1 not in ("0", "0.0", "강수없음"):
        if rn1 in ("-", "자료 없음", "자료없음", "관측 없음", "관측없음", "미제공"):
            bits.append(f"1시간 강수 {rn1}")
        else:
            bits.append(f"1시간 강수 {rn1}" if ("mm" in rn1 or "㎜" in rn1) else f"1시간 강수 {rn1}mm")
    if str(data.get("WSD") or "").strip():
        bits.append(f"풍속 {data['WSD']}m/s")
    return " · ".join(bits)


def _format_weather_daily(daily: dict) -> list[str]:
    lines = []
    for day in (daily.get("days") or [])[:3]:
        date_raw = str(day.get("date") or "")
        date_label = f"{date_raw[4:6]}/{date_raw[6:8]}" if len(date_raw) == 8 else date_raw
        parts = []
        if day.get("tmn") not in (None, "") or day.get("tmx") not in (None, ""):
            parts.append(f"최저 {day.get('tmn', '-')}℃ / 최고 {day.get('tmx', '-')}℃")
        if day.get("pop_max") is not None:
            parts.append(f"강수확률 최대 {day['pop_max']}%")
        pcp_measurement = day.get("pcp_total_measurement") or {}
        pcp_label = str(day.get("pcp_total_label") or pcp_measurement.get("label") or "").strip()
        if pcp_measurement.get("is_missing"):
            lower_bound = pcp_measurement.get("lower_bound_mm")
            if isinstance(lower_bound, (int, float)):
                if not pcp_label or pcp_label == "자료 없음":
                    pcp_label = (
                        f"최소 {format_precipitation_mm_value(lower_bound)}mm 확인 · 일부 자료 없음"
                        if lower_bound > 0
                        else "일부 자료 없음"
                    )
                parts.append(f"예상 강수 {pcp_label}")
            else:
                parts.append("예상 강수 자료 없음")
        elif pcp_label and pcp_label != "강수없음":
            parts.append(f"예상 강수 {pcp_label}")
        elif day.get("pcp_total"):
            parts.append(f"예상 강수 {day['pcp_total']}mm")
        if day.get("wsd_max") is not None:
            parts.append(f"최대풍속 {day['wsd_max']}m/s")
        if parts:
            lines.append(f"- {date_label}: {', '.join(parts)}")
    return lines


_SLOT_HOURS = ("0600", "0900", "1200", "1500", "1800", "2100")


def _format_weather_slots(daily: dict, after: str, limit_days: int = 2) -> list[str]:
    """단기예보 시간 칸을 3시간 간격으로(오늘 남은 시간·내일) — '내일 오전 방제' 같은 질문용.

    after: 'YYYYMMDDHHMM' — 이 시각 이후 칸만. 6시간 초단기예보와 겹치는 앞부분은 빼지 않는다(간단히).
    """
    lines: list[str] = []
    for day in (daily.get("days") or [])[:limit_days + 1]:
        date_raw = str(day.get("date") or "")
        pieces = []
        for slot in day.get("slots") or []:
            time_raw = str(slot.get("time") or "")
            if time_raw not in _SLOT_HOURS or f"{date_raw}{time_raw}" <= after:
                continue
            bits = [f"{time_raw[:2]}시"]
            if slot.get("temp") not in (None, ""):
                bits.append(f"{slot['temp']}℃")
            pty = str(slot.get("pty") or "").strip()
            bits.append(pty if pty and pty != "없음" else str(slot.get("sky") or "").strip())
            if slot.get("pop") not in (None, ""):
                bits.append(f"강수확률 {slot['pop']}%")
            pcp = str(slot.get("pcp_label") or "").strip()
            if pcp and pcp != "강수없음":
                bits.append(f"비 {pcp}")
            if slot.get("wsd") not in (None, ""):
                bits.append(f"바람 {slot['wsd']}m/s")
            if slot.get("reh") not in (None, ""):
                bits.append(f"습도 {slot['reh']}%")
            pieces.append(" ".join(b for b in bits if b))
        if pieces and len(date_raw) == 8:
            lines.append(f"- {date_raw[4:6]}/{date_raw[6:8]}: " + " / ".join(pieces))
        if len(lines) >= limit_days:
            break
    return lines


def _resolve_weather_location(location: str) -> tuple[dict | None, list[dict]]:
    """지역명 → (기상 위치, 후보들). 동명 지역이 여러 시군구면 (None, 후보들).

    질문에 시군구가 함께 있으면 그 시군구와 일치하는 후보를 고른다 —
    첫 후보 고정 선택은 라이브에서 엉뚱한 지역(용인 옥산리) 오답을 냈다.
    """
    matches = search_grid(location, 5)
    if not matches:
        return None, []
    tokens = [token for token in re.split(r"\s+", location.strip()) if token]
    if len(tokens) >= 2:
        filtered = [
            item
            for item in matches
            if all(token in re.sub(r"\s+", "", str(item.get("label") or "")) for token in tokens)
        ]
        if filtered:
            matches = filtered
    if len(matches) == 1:
        return matches[0], matches
    return _exact_region_candidate(matches, location, "label"), matches


def _exec_weather_forecast(call: PlannedToolCall) -> ToolExecution:
    location = _arg(call, "location")
    if not location:
        return _failed(call, _MISSING_REGION_GUIDE)
    match, matches = _resolve_weather_location(location)
    if match is None:
        if matches:
            return _failed(
                call,
                _ambiguous_region_message(location, [str(m.get("label") or "") for m in matches]),
            )
        return _failed(call, f"'{location}' — {_MISSING_REGION_GUIDE}")
    grid = lookup_grid(
        match.get("sido", ""), match.get("sigungu", ""), match.get("dong", ""), match.get("ri", "")
    )
    if not grid or grid.get("grid_level") != "dong":
        return _failed(call, f"'{location}' — {_MISSING_REGION_GUIDE}")

    data = get_weather_all(
        grid["nx"],
        grid["ny"],
        label=grid.get("label", location),
        grid_level=grid.get("grid_level", "custom"),
        is_representative=bool(grid.get("is_representative", False)),
    )
    label_text = str(data.get("label") or location)
    now_line = _format_weather_now(data.get("now") or {})
    daily_lines = _format_weather_daily(data.get("daily") or {})
    hourly_items = ((data.get("hourly") or {}).get("items") or [])[:6]
    hourly_bits = []
    for slot in hourly_items:
        time_raw = str(slot.get("time") or "")
        piece = f"{time_raw[:2]}시" if len(time_raw) >= 2 else time_raw
        if slot.get("temp") not in (None, ""):
            piece += f" {slot['temp']}℃"
        sky = str(slot.get("pty") or "").strip()
        if not sky or sky == "없음":
            sky = str(slot.get("sky") or "").strip()
        if sky:
            piece += f" {sky}"
        hourly_bits.append(piece)

    lines = [f"지역: {label_text}"]
    if now_line:
        lines.append(f"[현재 실황] {now_line}")
    if hourly_bits:
        lines.append(f"[6시간 예보] {' / '.join(hourly_bits)}")
    slot_lines = _format_weather_slots(data.get("daily") or {}, datetime.now(_KST).strftime("%Y%m%d%H%M"))
    if slot_lines:
        lines.append("[3시간 간격 예보]")
        lines.extend(slot_lines)
    if daily_lines:
        lines.append("[3일 전망]")
        lines.extend(daily_lines)
    if len(lines) == 1:
        return _failed(call, f"'{label_text}' 기상 자료를 지금 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.")
    return _succeeded(
        call,
        label=f"기상 단기예보 · {label_text}",
        summary="\n".join(lines),
        url="/weather",
        snippet=now_line or (daily_lines[0].lstrip("- ") if daily_lines else ""),
    )


def _same_sigungu_candidate(matches: list[dict]) -> dict | None:
    """후보가 모두 같은 시·도+시군구면 그 시군구(읍면동 없이)를 돌려준다."""
    pairs = {(str(m.get("sido") or ""), str(m.get("sigungu") or "")) for m in matches}
    if len(pairs) != 1:
        return None
    sido, sigungu = next(iter(pairs))
    if not sido or not sigungu:
        return None
    return {"sido": sido, "sigungu": sigungu, "label": f"{sido} {sigungu}"}


def _exec_weather_warnings(call: PlannedToolCall) -> ToolExecution:
    location = _arg(call, "location")
    sido = sigungu = ""
    region_label = "전국"
    if location:
        match, matches = _resolve_weather_location(location)
        if match is None and matches:
            # 특보는 시군구 단위 — '가평군'처럼 후보가 모두 같은 시군구면 되묻지 않는다.
            # 앞 5개만 보면 '고성군'(강원·경남)이 한쪽으로 쏠리므로 넓게 다시 찾아 본다.
            match = _same_sigungu_candidate(search_grid(location, 500))
        if match is None and matches:
            return _failed(
                call,
                _ambiguous_region_message(location, [str(m.get("label") or "") for m in matches]),
            )
        if match:
            sido = match.get("sido", "")
            sigungu = match.get("sigungu", "")
            region_label = " ".join(part for part in (sido, sigungu) if part) or location
    provider_region = resolve_warning_region(sido, sigungu)
    result = get_weather_warnings(sido=provider_region["sido"], sigungu=provider_region["sigungu"])
    if result.get("status") != "ok":
        return _failed(call, str(result.get("message") or "특보 정보를 확인할 수 없습니다."))

    warnings = result.get("warnings") or []
    announced = str(result.get("announced_at") or "")
    if not warnings:
        summary = f"대상: {region_label}\n현재 발효 중인 기상특보가 없습니다."
        snippet = "현재 발효 중인 특보 없음"
    else:
        lines = [f"대상: {region_label}" + (f" (발표 {announced})" if announced else "")]
        for warning in warnings[:8]:
            title = str(warning.get("title") or "특보")
            matched = warning if "matched" in warning else (warning.get("match") or {})
            regions = ", ".join((matched.get("matched_regions") or [])[:4])
            line = f"- {title}"
            if location and matched.get("matched"):
                line += f" — 해당 지역 포함{f' ({regions})' if regions else ''}"
            elif location and matched.get("applicability") == "unknown":
                line += f" — 세부 권역 해당 여부 확인 필요{f' ({regions})' if regions else ''}"
            lines.append(line)
        has_match = bool((result.get("region") or {}).get("has_match"))
        has_unknown = bool((result.get("region") or {}).get("has_unknown"))
        if location:
            if has_match:
                lines.append("이 지역에 해당하는 특보가 있습니다.")
            elif has_unknown:
                lines.append("특보의 세부 권역과 행정구역 경계가 달라 기상청 상세구역 확인이 필요합니다.")
            else:
                lines.append("이 지역에 직접 해당하는 특보는 없습니다.")
        summary = "\n".join(lines)
        snippet = f"발효 특보 {len(warnings)}건"
    return _succeeded(
        call,
        label=f"기상특보 현황 · {region_label}",
        summary=summary,
        url="/weather",
        snippet=snippet,
    )


# -- 실행기: 토양·비료 -----------------------------------------------------------

def _exec_soil_exam(call: PlannedToolCall) -> ToolExecution:
    address = _arg(call, "address")
    if not address:
        return _failed(call, _MISSING_REGION_GUIDE)
    entry, region_candidates = _resolve_stdg_code(address)
    if not entry:
        if region_candidates:
            return _failed(
                call,
                _ambiguous_region_message(
                    address, [str(item.get("address") or "") for item in region_candidates]
                ),
            )
        return _failed(call, f"'{address}' — {_MISSING_REGION_GUIDE}")

    region_address = str(entry.get("address") or address)
    data = get_all_soil_by_region(str(entry["code"]))
    if data.get("status") != "ok":
        return _failed(call, str(data.get("message") or "토양검정 자료를 불러오지 못했습니다."))
    items = data.get("items") or []
    if not items:
        return _failed(call, f"{region_address}에 등록된 토양검정 자료가 없습니다.")

    jibun = _compact_jibun(_arg(call, "jibun"))
    if jibun:
        matched = [item for item in items if jibun == _parcel_jibun(str(item.get("address") or ""))]
        if not matched:
            samples = ", ".join(str(item.get("address") or "") for item in items[:5])
            return _failed(
                call,
                f"{region_address}에서 지번 '{_arg(call, 'jibun')}' 필지를 찾지 못했습니다. "
                f"등록 필지 예시: {samples}",
                label=f"토양검정 · {region_address}",
            )
        lines = [f"지역: {region_address} — 지번 일치 필지 {len(matched)}건"]
        for item in matched[:3]:
            lines.append(
                f"- {item.get('address', '')} ({item.get('year', '')}년 {item.get('exam_type', '')}): "
                f"pH {item.get('acid', '-')}, 유기물 {item.get('om', '-')} g/kg, "
                f"유효인산 {item.get('vldpha', '-')} mg/kg, 칼륨 {item.get('k', '-')} cmol+/kg, "
                f"칼슘 {item.get('ca', '-')} cmol+/kg, 마그네슘 {item.get('mg', '-')} cmol+/kg, "
                f"EC {item.get('elcd', '-')} dS/m"
                + (f", 유효규산 {item.get('vldsia')} mg/kg" if str(item.get("vldsia") or "").strip() else "")
            )
        summary = "\n".join(lines)
        snippet = f"필지 {len(matched)}건 · pH {matched[0].get('acid', '-')}"
    else:
        years = sorted({str(item.get("year") or "").strip() for item in items if str(item.get("year") or "").strip()})
        year_range = f"{years[0]}~{years[-1]}년" if years else "연도 미상"
        stats = [
            ("pH", _mean(items, "acid"), ""),
            ("유기물", _mean(items, "om"), " g/kg"),
            ("유효인산", _mean(items, "vldpha"), " mg/kg"),
            ("칼륨", _mean(items, "k"), " cmol+/kg"),
            ("EC", _mean(items, "elcd"), " dS/m"),
        ]
        stat_bits = [f"{name} 평균 {value}{unit}" for name, value, unit in stats if value is not None]
        lines = [
            f"지역: {region_address} — 토양검정 필지 {data.get('total', len(items))}건 ({year_range})",
        ]
        if stat_bits:
            lines.append("[화학성 평균] " + " · ".join(stat_bits))
        lines.append("[예시 필지]")
        for item in items[:3]:
            lines.append(
                f"- {item.get('address', '')} ({item.get('year', '')}년): pH {item.get('acid', '-')}, "
                f"유기물 {item.get('om', '-')} g/kg, 유효인산 {item.get('vldpha', '-')} mg/kg"
            )
        lines.append("특정 필지 수치가 필요하면 지번을 알려 달라고 안내하세요.")
        summary = "\n".join(lines)
        snippet = f"필지 {data.get('total', len(items))}건 · " + (stat_bits[0] if stat_bits else year_range)
    return _succeeded(
        call,
        label=f"토양검정(흙토람) · {region_address}",
        summary=summary,
        url="/soil",
        snippet=snippet,
    )


def _exec_fertilizer_prescription(call: PlannedToolCall) -> ToolExecution:
    address = _arg(call, "address")
    jibun_raw = _arg(call, "jibun")
    crop_name = _arg(call, "crop_name")
    if not address or not jibun_raw or not crop_name:
        return _failed(call, "비료 처방에는 주소(읍·면·동/리), 필지 지번, 작물명이 모두 필요합니다. 부족한 값을 사용자에게 물어보세요.")

    entry, region_candidates = _resolve_stdg_code(address)
    if not entry:
        if region_candidates:
            return _failed(
                call,
                _ambiguous_region_message(
                    address, [str(item.get("address") or "") for item in region_candidates]
                ),
            )
        return _failed(call, f"'{address}' — {_MISSING_REGION_GUIDE}")
    region_address = str(entry.get("address") or address)

    soil = get_all_soil_by_region(str(entry["code"]))
    items = soil.get("items") or []
    if soil.get("status") != "ok" or not items:
        return _failed(call, str(soil.get("message") or f"{region_address}에 등록된 토양검정 자료가 없습니다."))

    jibun = _compact_jibun(jibun_raw)
    parcel_matches = [
        item for item in items
        if jibun and jibun == _parcel_jibun(str(item.get("address") or ""))
    ]
    usable_parcels = [item for item in parcel_matches if str(item.get("pnu_code") or "").strip()]
    pnu_values = {str(item["pnu_code"]).strip() for item in usable_parcels}
    parcel = max(usable_parcels, key=lambda item: str(item.get("year") or ""), default=None)
    if len(pnu_values) > 1:
        return _failed(call, f"지번 '{jibun_raw}'에 서로 다른 토양검정 필지가 있어 하나를 자동 선택할 수 없습니다. 비료 페이지에서 필지를 직접 선택해 주세요.")
    if not parcel or not str(parcel.get("pnu_code") or "").strip():
        samples = ", ".join(str(item.get("address") or "") for item in items[:5])
        return _failed(
            call,
            f"{region_address}에서 지번 '{jibun_raw}' 토양검정 필지를 찾지 못했습니다. 등록 필지 예시: {samples}",
        )

    crops = (get_fertilizer_crop_list(keyword=crop_name).get("items") or [])
    wanted_crop = re.sub(r"\s+", "", crop_name).casefold()
    exact_crops = [
        crop for crop in crops
        if re.sub(r"\s+", "", str(crop.get("name") or "")).casefold() == wanted_crop
    ]
    crop = exact_crops[0] if len(exact_crops) == 1 else None
    if not crop or not str(crop.get("code") or "").strip():
        choices = list(dict.fromkeys(str(item.get("name") or "").strip() for item in crops if item.get("name")))[:6]
        guide = f" 가능한 작물 유형: {', '.join(choices)}" if choices else ""
        return _failed(call, f"작물 '{crop_name}'을 하나의 흙토람 처방 유형으로 확정할 수 없습니다.{guide}")

    rice_quality_code = _arg(call, "rice_quality_code")
    if str(crop["code"]) == RICE_CROP_CODE and rice_quality_code not in {"1", "2", "3"}:
        return _failed(call, "벼 비료처방에는 품질 기준을 골라야 합니다: 1=고품질쌀(9kg), 2=최고쌀(9kg), 3=최고쌀(8kg).")

    prescription = fetch_fertilizer_prescription(
        pnu_code=str(parcel["pnu_code"]),
        crop_code=str(crop["code"]),
        rice_qlt_code=rice_quality_code or "1",
    )
    if prescription.get("status") != "ok" or not prescription.get("item"):
        return _failed(call, str(prescription.get("message") or "비료 처방 자료를 불러오지 못했습니다."))

    item = prescription["item"]
    resolved_crop = str(item.get("crop_name") or crop.get("name") or crop_name)
    lines = [
        f"필지: {item.get('address') or parcel.get('address', '')} — 작물: {resolved_crop} (단위 kg/10a)",
        f"[밑거름 성분량] 질소(N) {item.get('pre_n', '-')} · 인산(P) {item.get('pre_p', '-')} · 칼리(K) {item.get('pre_k', '-')}",
        f"[웃거름 성분량] 질소(N) {item.get('post_n', '-')} · 인산(P) {item.get('post_p', '-')} · 칼리(K) {item.get('post_k', '-')}",
        (
            "[가축분퇴비 추천량] "
            f"우분 {item.get('compost_cattl', '-')} · 돈분 {item.get('compost_pig', '-')} · "
            f"계분 {item.get('compost_chick', '-')} · 혼합 {item.get('compost_mix', '-')}"
        ),
        "이 수치는 해당 필지 토양검정 결과 기반 성분량 처방입니다. 실제 비료 제품량 환산과 분시 방법은 제품 성분 함량에 따라 달라집니다.",
    ]
    return _succeeded(
        call,
        label=f"비료사용처방(흙토람) · {parcel.get('address', region_address)} {resolved_crop}",
        summary="\n".join(lines),
        url="/fertilizer",
        snippet=f"{resolved_crop} 밑거름 N {item.get('pre_n', '-')} kg/10a",
    )


# -- 실행기: 시세 ----------------------------------------------------------------

_PRICE_IDENTITY_FIELDS: tuple[str, ...] = ("name", "kind", "grade", "rank", "unit")
_PRICE_VALUE_FIELDS: tuple[tuple[str, str], ...] = (
    ("price_latest", "최근가"),
    ("price_avg", "평균가"),
    ("price_today", "당일"),
    ("price_yesterday", "전일"),
    ("price_week_ago", "1주전"),
)


def _format_price_row(row: dict) -> str:
    bits = [
        str(row.get(key) or "").strip()
        for key in _PRICE_IDENTITY_FIELDS
        if str(row.get(key) or "").strip()
    ]
    for key, label in _PRICE_VALUE_FIELDS:
        value = str(row.get(key) or "").strip()
        if value and value != "-":
            bits.append(f"{label} {value}원")
    latest_date = str(row.get("latest_date") or row.get("date") or "")[:10]
    if latest_date:
        bits.append(f"조사일 {latest_date}")
    return " · ".join(bits) if bits else json.dumps(row, ensure_ascii=False)[:120]


def _exec_agri_price(call: PlannedToolCall) -> ToolExecution:
    item_name = _arg(call, "item_name")
    price_type = _arg(call, "price_type") or "daily"
    if price_type == "eco":
        data = get_eco_price()
        type_label = "친환경 농산물 시세"
    else:
        data = get_daily_price(None)
        type_label = "농산물 일일 시세"
    if data.get("status") not in ("ok", "cached"):
        message = str(data.get("message") or "시세 자료를 지금 불러오지 못했습니다.")
        return _failed(call, message)

    rows = data.get("items") or []
    if item_name:
        needle = item_name.replace(" ", "").lower()
        rows = [
            row for row in rows
            if needle in str(row.get("name") or row.get("item_name") or "").replace(" ", "").lower()
        ]
    if not rows:
        target = f"'{item_name}' " if item_name else ""
        return _failed(call, f"{target}시세 자료를 찾지 못했습니다. 품목명을 다르게 표현해 보거나 팜나우 시세표(farmnow.tech)에서 확인해 주세요.")

    base_date = str(
        data.get("latest_date") or data.get("date") or data.get("snapshot_saved_at") or data.get("saved_at") or ""
    )[:10]
    lines = [f"{type_label}" + (f" (기준 {base_date})" if base_date else "")]
    freshness_status = str(data.get("freshness_status") or "")
    freshness_message = str(data.get("freshness_message") or "").strip()
    if freshness_status and freshness_status != "fresh" and freshness_message:
        lines.append(f"주의: {freshness_message}")
    for row in rows[:8]:
        lines.append(f"- {_format_price_row(row)}")
    if len(rows) > 8:
        lines.append(f"(외 {len(rows) - 8}건 — 전체는 팜나우 시세표(farmnow.tech)에서 확인)")
    label_suffix = item_name or ("친환경" if price_type == "eco" else "주요 품목")
    return _succeeded(
        call,
        label=f"농산물 시세 · {label_suffix}",
        summary="\n".join(lines),
        url="https://farmnow.tech/market.html",
        snippet=next((line.lstrip("- ") for line in lines if line.startswith("- ")), ""),
    )


# -- 실행기: 병해충·품종 -----------------------------------------------------------

def _summary_cut(value: object, limit: int = 160) -> str:
    flat = " ".join(str(value or "").split())
    return flat[:limit] + ("…" if len(flat) > limit else "")


def _exec_search_pest(call: PlannedToolCall) -> ToolExecution:
    crop_name = _arg(call, "crop_name")
    keyword = _arg(call, "keyword")
    if not crop_name and not keyword:
        return _failed(call, "병해충 검색에는 작물명 또는 병해충명이 필요합니다.")
    data = get_pest_list(crop=crop_name, query=keyword, page_size=_LIST_LIMIT)
    items = data.get("items") or []
    if not items:
        return _failed(call, f"'{crop_name or keyword}' 병해충 자료를 찾지 못했습니다.")
    lines = [
        f"검색 결과 {data.get('total', len(items))}건 중 상위 {len(items)}건",
        f"자료 기준: {data.get('data_date', '기준일 미상')} · 과거 공개자료(현재 현황은 최신 공식자료 재확인 필요)",
    ]
    for item in items:
        lines.append(f"- [{item.get('crop_name', '')}] {item.get('pest_name', '')}: {_summary_cut(item.get('summary'))}")
    query_label = " ".join(part for part in (crop_name, keyword) if part)
    return _succeeded(
        call,
        label=f"병해충 정보 · {query_label}",
        summary="\n".join(lines),
        url="/crop?tab=pest",
        snippet=f"{items[0].get('pest_name', '')} 외 {len(items) - 1}건" if len(items) > 1 else str(items[0].get("pest_name", "")),
    )


def _exec_search_crop_variety(call: PlannedToolCall) -> ToolExecution:
    crop_name = _arg(call, "crop_name")
    keyword = _arg(call, "keyword")
    if not crop_name and not keyword:
        return _failed(call, "품종 검색에는 작물명 또는 품종명이 필요합니다.")
    data = get_crop_variety_list(crop=crop_name, query=keyword, page_size=_LIST_LIMIT)
    items = data.get("items") or []
    if not items:
        return _failed(call, f"'{crop_name or keyword}' 품종 자료를 찾지 못했습니다.")
    lines = [
        f"검색 결과 {data.get('total', len(items))}건 중 상위 {len(items)}건",
        f"자료 기준: {data.get('data_date', '기준일 미상')} · 과거 공개자료(현재 현황은 최신 공식자료 재확인 필요)",
    ]
    for item in items:
        lines.append(
            f"- [{item.get('crop_name', '')}] {item.get('variety_name', '')}: {_summary_cut(item.get('summary'))}"
        )
    query_label = " ".join(part for part in (crop_name, keyword) if part)
    return _succeeded(
        call,
        label=f"품종 정보 · {query_label}",
        summary="\n".join(lines),
        url="/crop",
        snippet=f"{items[0].get('variety_name', '')} 외 {len(items) - 1}건" if len(items) > 1 else str(items[0].get("variety_name", "")),
    )


# -- 실행기: 농작업 일정 -----------------------------------------------------------

_FARM_WORK_GROUP_KEYWORDS = (
    ("논농사", ("논농사", "벼", "쌀", "논")),
    ("사료작물", ("사료작물", "사료용", "조사료")),
    ("밭농사", ("밭농사", "콩", "감자", "고구마", "옥수수", "보리", "밀", "잡곡", "땅콩")),
    ("버섯", ("버섯", "표고", "느타리", "양송이")),
    ("약초", ("약초", "인삼", "약용작물")),
    ("채소", ("채소", "고추", "배추", "무", "마늘", "양파", "오이", "토마토", "상추", "파", "가지")),
    ("과수", ("과수", "사과", "배", "포도", "복숭아", "감귤", "감", "자두", "매실")),
    ("화훼", ("화훼", "꽃", "장미", "국화")),
    ("축산", ("축산", "소사육", "한우", "육우", "젖소", "양돈", "돼지", "양계", "닭")),
)


def _normalize_farm_work_group(value: str) -> str:
    compact = re.sub(r"\s+", "", value or "")
    for group, keywords in _FARM_WORK_GROUP_KEYWORDS:
        if any(keyword in compact for keyword in keywords):
            return group
    return value.strip()

def _exec_farm_work_calendar(call: PlannedToolCall) -> ToolExecution:
    crop_query = _arg(call, "crop_group")
    if not crop_query:
        return _failed(call, "작목 분야(예: 벼, 채소)가 필요합니다.")
    crop_group = _normalize_farm_work_group(crop_query)
    schedule_keyword = _arg(call, "schedule")
    target_date = _arg(call, "date") or None

    schedules = get_farm_work_schedules(crop_group)
    if schedules.get("status") != "ok":
        return _failed(call, str(schedules.get("message") or "농사로 재배 일정을 불러오지 못했습니다."))
    titles = [str(item.get("title") or "") for item in (schedules.get("items") or []) if item.get("title")]
    if not titles:
        return _failed(call, f"'{crop_group}' 작목 분야의 재배 일정을 찾지 못했습니다.")

    selected = [title for title in titles if schedule_keyword and schedule_keyword in title] or titles
    lines = [f"작목 분야: {schedules.get('group', crop_group)} — 재배 일정 {len(titles)}종"]
    reference = ""
    for title in selected[:2]:
        recommendation = get_farm_work_recommendations(crop_group, title, target_date)
        if recommendation.get("status") != "ok":
            continue
        reference = str(recommendation.get("referenceDate") or reference)
        period = str(recommendation.get("currentPeriod") or "")
        tasks = recommendation.get("tasks") or []
        current = [task for task in tasks if task.get("isCurrent")] or tasks
        task_names = [str(task.get("workName") or task.get("name") or "").strip() for task in current[:6]]
        task_names = [name for name in task_names if name]
        if task_names:
            lines.append(f"- {title}" + (f" ({period} 기준)" if period else "") + f": {', '.join(task_names)}")
    if len(lines) == 1:
        lines.append(f"재배 일정 종류: {', '.join(titles[:8])}")
        lines.append("특정 일정의 시기별 작업이 필요하면 일정 이름을 지정해 주세요.")
    if reference:
        lines[0] += f" (기준일 {reference})"
    return _succeeded(
        call,
        label=f"농작업 일정(농사로) · {crop_group}",
        summary="\n".join(lines),
        url="/crop",
        snippet=lines[1].lstrip("- ") if len(lines) > 1 else "",
    )


# -- 실행기: 유기농업자재 ----------------------------------------------------------

_MATERIAL_LIST_LIMIT = 8
# 검색어에 섞여 오는 일반 낱말 — 자재 이름·원료·병해충이 아니라 그대로 두면 아무것도 안 맞는다
# ('제충국 기반 유기농업자재' → '제충국').
_MATERIAL_FILLER_WORDS = {
    "유기농업자재", "유기농자재", "친환경자재", "자재", "기반", "성분", "원료", "추천", "공시", "제품", "친환경",
    "유기농", "유기", "방제", "방제용", "약", "농약", "살충제", "살균제", "목록", "종류", "관련", "쓸", "수", "있는",
}


def _material_keywords(keyword: str) -> list[str]:
    """검색어 후보 — 원문, 그다음 일반 낱말을 뺀 것, 끝으로 낱말 하나씩."""
    words = [w for w in re.split(r"\s+", keyword.strip()) if w]
    core = [w for w in words if w not in _MATERIAL_FILLER_WORDS]
    out = [" ".join(words)]
    if core and core != words:
        out.append(" ".join(core))
    if len(core) > 1:
        out += core
    return list(dict.fromkeys(q for q in out if q))


def _material_usage_lines(detail: dict, terms: list[str], limit: int = 3) -> list[str]:
    """사용 방법 표에서 검색어(작물·병해충)와 맞는 줄을 먼저, 없으면 앞줄부터."""
    rows = [r for r in (detail.get("usage") or []) if isinstance(r, dict)]
    hits = [r for r in rows if any(t and (t in str(r.get("crops", "")) or t in str(r.get("pests", ""))) for t in terms)]
    out = []
    for row in (hits or rows)[:limit]:
        target = " ".join(x for x in (str(row.get("crops") or "").strip(), str(row.get("pests") or "").strip()) if x)
        how = " ".join(x for x in (str(row.get(k) or "").strip() for k in ("timing", "amount", "method")) if x)
        out.append(f"{target}: {how}" if how else target)
    return out


def _exec_search_materials(call: PlannedToolCall) -> ToolExecution:
    keyword = _arg(call, "keyword")
    if not keyword:
        return _failed(call, "자재명·상표명·주성분 또는 공시번호가 필요합니다.")
    from backend.routers.organic import _disclosure_key, _materials_details, browse_materials_catalog

    data: dict = {}
    used = keyword
    for candidate in _material_keywords(keyword):
        # FastAPI 경로 함수를 직접 부르므로 Query 기본값이 그대로 들어가지 않게 모든 인자를 넘긴다
        # (2026-10 kind 인자 추가 뒤 kind=Query 객체가 참으로 읽혀 채팅 자재 검색이 늘 0건이던 버그).
        data = browse_materials_catalog(
            q=candidate,
            valid_only=True,
            usage="all",
            kind="",
            offset=0,
            limit=40,
        )
        used = candidate
        if data.get("status") != "ok" or data.get("items"):
            break
    if data.get("status") != "ok":
        return _failed(call, str(data.get("message") or "유기농업자재 공시 자료를 불러오지 못했습니다."))
    items = data.get("items") or []
    if not items:
        return _failed(call, f"'{keyword}' 관련 유효한 유기농업자재 공시를 찾지 못했습니다.")
    details = _materials_details().get("items", {})
    terms = [w for w in used.split() if w]

    def _core_hit(item: dict) -> int:
        # 원료·자재명·사용 방법에 맞은 자재를 앞으로 — 업체 이름에만 맞은 것(예: 업체명 '달마시안 제충국')은 뒤로.
        detail = details.get(_disclosure_key(item.get("disclosure_no"))) or {}
        text = " ".join(
            [str(item.get("material_type") or ""), str(item.get("brand_name") or "")]
            + [str(x.get("name") or "") for x in detail.get("ingredients") or [] if isinstance(x, dict)]
            + [f"{r.get('crops', '')} {r.get('pests', '')}" for r in detail.get("usage") or [] if isinstance(r, dict)]
        )
        return 0 if all(t in text for t in terms) else 1

    items = sorted(items, key=_core_hit)[:_MATERIAL_LIST_LIMIT]
    data_date = str(data.get("data_date") or "")
    lines = [
        f"유기농업자재 유효 공시 '{used}' 검색 {data.get('matched', len(items))}건 중 {len(items)}건"
        + (f" (자료일 {data_date}, 국립농산물품질관리원 공시)" if data_date else "")
    ]
    for item in items:
        bits = [
            str(item.get("brand_name") or "").strip() or "(상표명 미상)",
            str(item.get("material_kind_label") or "").strip(),
            str(item.get("material_type") or "").strip(),
            str(item.get("producer") or "").strip(),
        ]
        notice = str(item.get("disclosure_no") or "").strip()
        line = " · ".join(bit for bit in bits if bit)
        if notice:
            line += f" (공시 {notice}, ~{str(item.get('valid_to') or '')[:4]}.{str(item.get('valid_to') or '')[4:6]})"
        detail = details.get(_disclosure_key(notice)) or {}
        ingredients = [
            f"{x.get('name')}{' ' + str(x.get('percent')) + '%' if x.get('percent') else ''}"
            for x in detail.get("ingredients") or []
            if isinstance(x, dict) and x.get("name")
        ]
        extra = []
        if ingredients:
            extra.append("주성분 " + ", ".join(ingredients[:4]))
        usage = _material_usage_lines(detail, terms)
        if usage:
            extra.append("사용 " + " / ".join(usage))
        prices = [p.strip() for p in str(item.get("price") or "").split(",") if p.strip()]
        if prices:
            extra.append("가격 " + ", ".join(prices[:2]) + (" 외" if len(prices) > 2 else ""))
        lines.append(f"- {line}" + (f"\n  {' | '.join(extra)}" if extra else ""))
    lines.append(
        "공시는 '유기농업에 써도 된다'는 확인이지 효과 순위가 아니다. 사용량·희석배수는 공시 내용이며, "
        "실제 구매·사용 전 제품 라벨의 공시번호·유효기간·사용 방법을 다시 확인해야 한다."
    )
    return _succeeded(
        call,
        label=f"유기농업자재 공시 · {used}",
        summary="\n".join(lines),
        url="/materials",
        snippet=lines[1].lstrip("- ").split("\n")[0] if len(lines) > 1 else "",
    )


# -- 실행기: 지원사업(지원모아) ------------------------------------------------------

_SUPPORT_LIST_LIMIT = 6


def _exec_support_programs(call: PlannedToolCall) -> ToolExecution:
    from backend.api import jiwonmoa

    keyword = _arg(call, "keyword")
    if not keyword:
        return _failed(call, "어떤 분야·작물의 지원사업인지 알려주시면 찾아보겠습니다.")
    region = jiwonmoa.detect_region(_arg(call, "region"))
    result = jiwonmoa.search_programs(keyword, region, limit=_SUPPORT_LIST_LIMIT)
    if not result["ok"]:
        return _failed(call, "지원모아 자료를 지금 불러오지 못했습니다. jiwonmoa.orfa.shop 에서 직접 확인해 주세요.")
    items = result["items"]
    where = f"{region}·전국 " if region else ""
    if not items:
        return _failed(
            call,
            f"지원모아에서 '{keyword}' {where}농업 지원사업을 찾지 못했습니다(마감 제외). 다른 낱말로 다시 물어봐 주세요.",
        )
    built = str(result.get("built_at") or "").replace("T", " ")
    lines = [
        f"지원모아 농업 지원사업 {where}'{keyword}' 검색 {result['matched']}건 중 상위 {len(items)}건"
        + (f" (지원모아 {built} 수집 자료)" if built else "")
    ]
    for item in items:
        lines.append("- " + jiwonmoa.item_line(item, result["today"]))
    lines.append(f"전체 목록: {jiwonmoa.list_url(keyword, region)}")
    lines.append("답변에서 사업을 소개할 때마다 그 줄의 '보기' 주소를 [사업명](주소) 링크로 붙이고, "
                 "신청 자격·기간·금액은 바뀔 수 있으니 링크한 원문 공고에서 꼭 확인하도록 안내하세요.")
    return _succeeded(
        call,
        label=f"지원모아 지원사업 · {keyword}" + (f" · {region}" if region else ""),
        summary="\n".join(lines),
        url=jiwonmoa.list_url(keyword, region),
        snippet=str(items[0].get("t") or ""),
    )


_EXECUTORS = {
    "get_weather_forecast": _exec_weather_forecast,
    "get_weather_warnings": _exec_weather_warnings,
    "get_soil_exam": _exec_soil_exam,
    "get_fertilizer_prescription": _exec_fertilizer_prescription,
    "get_agri_price": _exec_agri_price,
    "search_pest": _exec_search_pest,
    "search_crop_variety": _exec_search_crop_variety,
    "get_farm_work_calendar": _exec_farm_work_calendar,
    "search_organic_materials": _exec_search_materials,
    "search_support_programs": _exec_support_programs,
}
