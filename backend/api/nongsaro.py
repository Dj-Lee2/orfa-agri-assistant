"""
농촌진흥청 농사로 API 클라이언트
- 작물 재배법, 병해충 정보 조회
- 농작업일정(farmWorkingPlanNew) 조회
- API 문서: https://www.nongsaro.go.kr/portal/ps/psz/psza/openApiLst.ps
"""
from __future__ import annotations

import html
import os
import re
from datetime import date, datetime
from html.parser import HTMLParser
from typing import Any
from urllib.parse import unquote

from backend.api import safe_xml as ET
from backend.api.cache import crop_cache
from backend.api.external_http import get_with_retries
from backend.api.public_errors import safe_external_api_message


NONGSARO_BASE = "https://api.nongsaro.go.kr/service"
FARM_WORK_PLAN_BASE = f"{NONGSARO_BASE}/farmWorkingPlanNew"
NONGSARO_TIMEOUT = 10
ERA_ORDER = {"상": 1, "중": 2, "하": 3}
ERA_LABELS = {"상": "상순", "중": "중순", "하": "하순"}


class NongsaroApiError(RuntimeError):
    """농사로 응답 코드가 정상(00)이 아닐 때 내부에서만 쓰는 예외."""

    def __init__(self, result_code: str, result_message: str):
        super().__init__(result_message)
        self.result_code = result_code
        self.result_message = result_message


def _configured_key(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value or "여기에" in value or "YOUR_" in value.upper():
        return ""
    return value


def _get_nongsaro_api_key() -> str:
    """농사로 호출용 API 키를 결정한다.

    농사로(nongsaro.go.kr)는 공공데이터포털(data.go.kr)과 별개로 자체 키를
    발급한다. 다른 공급자의 키를 이 도메인에 보내지 않도록 전용 env
    `NONGSARO_API_KEY`만 읽는다. query parameter 이름은 문서상 `apiKey`.
    """

    return unquote(_configured_key("NONGSARO_API_KEY"))


def get_farm_work_groups() -> dict[str, Any]:
    """농민 화면용 작목 분야 목록."""
    api_key = _get_nongsaro_api_key()
    if not api_key:
        return {"status": "error", "message": "농사로 일정이 연결되지 않았습니다.", "items": []}

    try:
        groups = _fetch_farm_work_groups_raw(api_key)
        return {"status": "ok", "items": _public_groups(groups)}
    except NongsaroApiError as exc:
        return {"status": "error", "message": _nongsaro_error_message(exc), "items": []}
    except Exception as exc:
        return {
            "status": "error",
            "message": safe_external_api_message(exc, fallback="농사로 작목 분야를 불러오지 못했습니다."),
            "items": [],
        }


def get_farm_work_schedules(group_name: str) -> dict[str, Any]:
    """작목 분야별 재배 일정 제목 목록."""
    group_name = group_name.strip()
    if not group_name:
        return {"status": "error", "message": "작목 분야를 먼저 선택해 주세요.", "items": []}

    api_key = _get_nongsaro_api_key()
    if not api_key:
        return {"status": "error", "message": "농사로 일정이 연결되지 않았습니다.", "items": []}

    try:
        group = _resolve_group(api_key, group_name)
        if not group:
            return {"status": "error", "message": "선택한 작목 분야의 일정을 찾지 못했습니다.", "items": []}
        schedules = _fetch_farm_work_schedules_raw(api_key, group["code"])
        return {"status": "ok", "group": group["name"], "items": _public_schedules(schedules)}
    except NongsaroApiError as exc:
        return {"status": "error", "message": _nongsaro_error_message(exc), "items": []}
    except Exception as exc:
        return {
            "status": "error",
            "message": safe_external_api_message(exc, fallback="농사로 재배 일정을 불러오지 못했습니다."),
            "items": [],
        }


def get_farm_work_recommendations(
    group_name: str,
    schedule_title: str,
    target_date: str | None = None,
) -> dict[str, Any]:
    """작목 분야·재배 일정·날짜 기준 작업 시기 데이터를 농민용 필드로 정리한다."""
    group_name = group_name.strip()
    schedule_title = schedule_title.strip()
    if not group_name:
        return {"status": "error", "message": "작목 분야를 먼저 선택해 주세요.", "tasks": []}
    if not schedule_title:
        return {"status": "error", "message": "재배 일정을 먼저 선택해 주세요.", "tasks": []}

    selected_date = _parse_target_date(target_date)
    api_key = _get_nongsaro_api_key()

    if not api_key:
        return {
            "status": "error",
            "message": "농사로 일정이 연결되지 않았습니다.",
            "referenceDate": selected_date.isoformat(),
            "currentPeriod": _current_period_label(selected_date),
            "tasks": [],
        }

    try:
        group = _resolve_group(api_key, group_name)
        if not group:
            return {"status": "error", "message": "선택한 작목 분야의 일정을 찾지 못했습니다.", "tasks": []}

        schedule = _resolve_schedule(api_key, group["code"], schedule_title)
        if not schedule:
            return {"status": "error", "message": "선택한 재배 일정의 작업 정보를 찾지 못했습니다.", "tasks": []}

        raw_tasks = _fetch_farm_work_tasks_raw(api_key, schedule["content_no"])
        tasks = _normalize_farm_work_tasks(raw_tasks, selected_date, fallback_schedule=schedule["title"])
        return {
            "status": "ok",
            "group": group["name"],
            "schedule": schedule["title"],
            "referenceDate": selected_date.isoformat(),
            "currentPeriod": _current_period_label(selected_date),
            "tasks": tasks,
        }
    except NongsaroApiError as exc:
        return {"status": "error", "message": _nongsaro_error_message(exc), "tasks": []}
    except Exception as exc:
        return {
            "status": "error",
            "message": safe_external_api_message(exc, fallback="농사로 작업 일정을 불러오지 못했습니다."),
            "tasks": [],
        }


def _request_farm_work_xml(api_key: str, operation: str, params: dict[str, str] | None = None) -> ET.Element:
    url = f"{FARM_WORK_PLAN_BASE}/{operation}"
    query_params = {"apiKey": api_key}
    if params:
        query_params.update(params)
    response = get_with_retries(
        url,
        params=query_params,
        timeout=NONGSARO_TIMEOUT,
        headers={"User-Agent": "ORFA/1.0"},
    )
    response.raise_for_status()
    root = ET.fromstring(response.text)
    result_code = _get_text(root.find("header") or root, "resultCode")
    if result_code and result_code != "00":
        raise NongsaroApiError(result_code, _get_text(root.find("header") or root, "resultMsg"))
    return root


def _fetch_farm_work_groups_raw(api_key: str) -> list[dict[str, str]]:
    cache_key = "farm_work:groups"
    cached = crop_cache.get(cache_key)
    if cached:
        return cached

    root = _request_farm_work_xml(api_key, "workScheduleGrpList")
    groups: list[dict[str, str]] = []
    for item in root.findall(".//item"):
        name = _get_text(item, "codeNm")
        code = _get_text(item, "kidofcomdtySeCode")
        if name and code:
            groups.append({"name": name, "code": code, "sort": _get_text(item, "sort")})
    groups.sort(key=lambda item: _to_int(item.get("sort"), 999))
    crop_cache.set(cache_key, groups)
    return groups


def _fetch_farm_work_schedules_raw(api_key: str, group_code: str) -> list[dict[str, str]]:
    cache_key = f"farm_work:schedules:{group_code}"
    cached = crop_cache.get(cache_key)
    if cached:
        return cached

    root = _request_farm_work_xml(api_key, "workScheduleLst", {"kidofcomdtySeCode": group_code})
    schedules: list[dict[str, str]] = []
    for item in root.findall(".//item"):
        title = _clean_html_text(_get_text(item, "sj"))
        content_no = _get_text(item, "cntntsNo")
        if title and content_no:
            schedules.append({"title": title, "content_no": content_no})
    crop_cache.set(cache_key, schedules)
    return schedules


_HTML_TAG_RE = re.compile(r"<[^>]+>")
_HTML_BR_RE = re.compile(r"(?i)<br\s*/?\s*>")


def _clean_html_text(value: str) -> str:
    """농사로 원문 텍스트에 섞여 오는 HTML 조각을 평문으로 정리한다.

    실측: 녹두·들깨 등의 opertNm 에 `<br/>`가, 사료작물엔 `<div class=...>` 통짜
    마크업이 섞여 온다. <br>은 ' · ' 구분자로 바꾸고 나머지 태그는 제거, 엔티티는
    복원, 불릿용 '- ' 접두는 걷어낸 뒤 공백을 정돈한다.
    """
    if not value:
        return value
    text = _HTML_BR_RE.sub(" · ", value)
    text = _HTML_TAG_RE.sub(" ", text)
    text = html.unescape(text)
    text = re.sub(r"(^|· )\s*-\s*", r"\1", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip(" ·").strip()


def _fetch_farm_work_tasks_raw(api_key: str, content_no: str) -> list[dict[str, str]]:
    cache_key = f"farm_work:tasks:{content_no}"
    cached = crop_cache.get(cache_key)
    if cached:
        return cached

    root = _request_farm_work_xml(api_key, "workScheduleEraInfoJsonLst", {"cntntsNo": content_no})
    tasks: list[dict[str, str]] = []
    for item in root.findall(".//item"):
        work_name = _clean_html_text(_get_text(item, "opertNm"))
        begin_mon = _get_text(item, "beginMon")
        begin_era = _normalize_era(_get_text(item, "beginEra"))
        end_mon = _get_text(item, "endMon")
        end_era = _normalize_era(_get_text(item, "endEra"))
        if not work_name or not begin_mon or not begin_era or not end_mon or not end_era:
            continue
        tasks.append({
            "crop": _clean_html_text(_get_text(item, "kidofcomdtySeCodeNm")),
            "schedule": _clean_html_text(_get_text(item, "farmWorkFlag")),
            "category": _clean_html_text(_get_text(item, "infoSeCodeNm")),
            "work_name": work_name,
            "begin_month": begin_mon,
            "begin_era": begin_era,
            "end_month": end_mon,
            "end_era": end_era,
            "video_url": _get_text(item, "vodUrl"),
        })
    crop_cache.set(cache_key, tasks)
    return tasks


def _resolve_group(api_key: str, group_name: str) -> dict[str, str] | None:
    groups = _fetch_farm_work_groups_raw(api_key)
    normalized = group_name.strip()
    for group in groups:
        if group["name"] == normalized:
            return group
    for group in groups:
        if normalized in group["name"] or group["name"] in normalized:
            return group
    return None


def _resolve_schedule(api_key: str, group_code: str, schedule_title: str) -> dict[str, str] | None:
    schedules = _fetch_farm_work_schedules_raw(api_key, group_code)
    normalized = schedule_title.strip()
    for schedule in schedules:
        if schedule["title"] == normalized:
            return schedule
    for schedule in schedules:
        if normalized in schedule["title"] or schedule["title"] in normalized:
            return schedule
    return None


def _public_groups(groups: list[dict[str, str]]) -> list[dict[str, str]]:
    return [{"name": group["name"]} for group in groups if group.get("name")]


def _public_schedules(schedules: list[dict[str, str]]) -> list[dict[str, str]]:
    return [{"title": schedule["title"]} for schedule in schedules if schedule.get("title")]


def _normalize_farm_work_tasks(
    raw_tasks: list[dict[str, str]],
    selected_date: date,
    fallback_schedule: str,
) -> list[dict[str, Any]]:
    current_index = _period_index(selected_date.month, _era_from_day(selected_date.day))
    tasks: list[dict[str, Any]] = []
    for raw in raw_tasks:
        begin_month = _to_int(raw.get("begin_month"), 0)
        end_month = _to_int(raw.get("end_month"), 0)
        begin_era = _normalize_era(raw.get("begin_era", ""))
        end_era = _normalize_era(raw.get("end_era", ""))
        if not begin_month or not end_month or not begin_era or not end_era:
            continue

        begin_index = _period_index(begin_month, begin_era)
        end_index = _period_index(end_month, end_era)
        work_name = (raw.get("work_name") or "").strip()
        if not work_name:
            continue

        tasks.append({
            "workName": work_name,
            "crop": (raw.get("crop") or "").strip(),
            "schedule": (raw.get("schedule") or fallback_schedule).strip(),
            "category": _friendly_category(raw.get("category", "")),
            "period": _period_label(begin_month, begin_era, end_month, end_era),
            "beginLabel": _era_label(begin_month, begin_era),
            "endLabel": _era_label(end_month, end_era),
            "videoUrl": _safe_video_url(raw.get("video_url", "")),
            "isCurrent": _contains_period(begin_index, end_index, current_index),
        })

    tasks.sort(key=lambda task: (not task["isCurrent"], task["beginLabel"], task["workName"]))
    return tasks


def _period_index(month: int, era: str) -> int:
    return (month - 1) * 3 + ERA_ORDER.get(era, 1)


def _contains_period(begin_index: int, end_index: int, current_index: int) -> bool:
    if begin_index <= end_index:
        return begin_index <= current_index <= end_index
    return current_index >= begin_index or current_index <= end_index


def _period_label(begin_month: int, begin_era: str, end_month: int, end_era: str) -> str:
    begin = _era_label(begin_month, begin_era)
    end = _era_label(end_month, end_era)
    if begin == end:
        return begin
    return f"{begin}~{end}"


def _era_label(month: int, era: str) -> str:
    return f"{month}월 {ERA_LABELS.get(era, era)}"


def _current_period_label(selected_date: date) -> str:
    return _era_label(selected_date.month, _era_from_day(selected_date.day))


def _era_from_day(day: int) -> str:
    if day <= 10:
        return "상"
    if day <= 20:
        return "중"
    return "하"


def _normalize_era(value: str) -> str:
    stripped = (value or "").strip()
    if stripped.startswith("상"):
        return "상"
    if stripped.startswith("중"):
        return "중"
    if stripped.startswith("하"):
        return "하"
    return stripped[:1]


def _friendly_category(value: str) -> str:
    text = (value or "").strip()
    if not text:
        return "주요 농작업"
    return text.replace("(주요농작업)", "").strip() or "주요 농작업"


def _safe_video_url(value: str) -> str:
    text = (value or "").strip()
    if text.startswith("https://www.nongsaro.go.kr/") or text.startswith("http://www.nongsaro.go.kr/"):
        return text
    return ""


def _parse_target_date(value: str | None) -> date:
    if not value:
        return date.today()
    try:
        return datetime.strptime(value[:10], "%Y-%m-%d").date()
    except ValueError:
        return date.today()


def _to_int(value: Any, default: int = 0) -> int:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return default


def _get_text(element: ET.Element | None, tag: str) -> str:
    """XML 요소에서 텍스트 추출"""
    if element is None:
        return ""
    el = element.find(tag)
    return el.text.strip() if el is not None and el.text else ""


def _nongsaro_error_message(exc: NongsaroApiError) -> str:
    if exc.result_code in {"11", "12", "15"} or "인증" in exc.result_message:
        return "농사로 일정 연결을 확인해야 합니다. 서버에 설정된 공공데이터 키가 이 서비스에 승인되어 있는지 확인해 주세요."
    if exc.result_code == "13":
        return "농사로 일정 주소를 확인해야 합니다. 잠시 뒤 다시 시도해 주세요."
    return "농사로 작업 일정을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요."


# ---------------------------------------------------------------------------
# 농작업일정 기본 상세(workScheduleDtl) — cn HTML 파싱
# ---------------------------------------------------------------------------


def _normalize_detail_text(value: str) -> str:
    """상세 HTML 조각을 평문으로 정돈한다(엔티티 복원·공백 축약·양끝 정리)."""
    if not value:
        return ""
    text = html.unescape(value)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


class _WorkScheduleDetailParser(HTMLParser):
    """농사로 workScheduleDtl 의 cn HTML을 섹션 구조로 파싱한다.

    bs4/lxml 미설치 환경이라 stdlib html.parser 만 사용한다. h3 를 만나면 새
    섹션을 열고, h3 직후에 나오는 span 은 note(예: '(10a당)')로, li 는 현재
    섹션의 불릿으로, table 은 caption/헤더/행으로 모은다. 중첩 ul/li 도 현재
    섹션 불릿으로 평탄화한다. summary 속성과 colgroup 은 무시한다.
    """

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.sections: list[dict[str, Any]] = []
        self._current: dict[str, Any] | None = None
        # 첫 h3 이전의 의미 있는 텍스트를 담는 '일반' 섹션(필요 시에만 생성)
        self._preamble: list[str] = []

        # 텍스트 수집 대상 추적
        self._h3_depth = 0
        self._h3_text: list[str] = []
        self._li_depth = 0
        self._li_text: list[str] = []
        self._span_after_h3 = False
        self._span_depth = 0
        self._span_text: list[str] = []

        # 표 파싱 상태
        self._table: dict[str, Any] | None = None
        self._in_caption = False
        self._caption_text: list[str] = []
        self._in_thead = False
        self._header_captured = False
        self._in_row = False
        self._row_cells: list[str] = []
        self._in_cell = False
        self._cell_is_header = False
        self._cell_text: list[str] = []

    # -- 섹션 헬퍼 -----------------------------------------------------------

    def _new_section(self, title: str) -> None:
        self._current = {"title": title, "note": None, "bullets": [], "tables": []}
        self.sections.append(self._current)

    def _ensure_section(self) -> dict[str, Any]:
        """불릿/표를 담을 섹션을 보장한다(첫 h3 이전이면 '일반' 섹션 생성)."""
        if self._current is None:
            self._new_section("일반")
        return self._current

    # -- 태그 핸들러 ---------------------------------------------------------

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "h3":
            self._h3_depth += 1
            if self._h3_depth == 1:
                self._h3_text = []
            return
        if tag == "span":
            self._span_depth += 1
            if self._span_depth == 1:
                self._span_text = []
            return
        if tag == "li":
            self._li_depth += 1
            if self._li_depth == 1:
                self._li_text = []
            # li 콘텐츠가 시작되면 h3 직후 span 대기 상태는 종료
            self._span_after_h3 = False
            return
        if tag == "table":
            self._ensure_section()
            self._table = {"caption": None, "headers": [], "rows": []}
            self._header_captured = False
            self._span_after_h3 = False
            return
        if self._table is not None:
            if tag == "caption":
                self._in_caption = True
                self._caption_text = []
            elif tag == "thead":
                self._in_thead = True
            elif tag == "tr":
                self._in_row = True
                self._row_cells = []
            elif tag in ("td", "th"):
                self._in_cell = True
                self._cell_is_header = tag == "th"
                self._cell_text = []

    def handle_endtag(self, tag: str) -> None:
        if tag == "h3":
            if self._h3_depth == 1:
                title = _normalize_detail_text("".join(self._h3_text))
                self._new_section(title or "일반")
                # 새 섹션 직후의 span 은 note 후보
                self._span_after_h3 = True
            if self._h3_depth > 0:
                self._h3_depth -= 1
            return
        if tag == "span":
            if self._span_depth == 1:
                text = _normalize_detail_text("".join(self._span_text))
                if self._span_after_h3 and self._current is not None and text:
                    if self._current.get("note"):
                        self._current["note"] = f"{self._current['note']} {text}"
                    else:
                        self._current["note"] = text
                self._span_text = []
            if self._span_depth > 0:
                self._span_depth -= 1
            return
        if tag == "li":
            if self._li_depth == 1:
                text = _normalize_detail_text("".join(self._li_text))
                if text:
                    self._ensure_section()["bullets"].append(text)
                self._li_text = []
            if self._li_depth > 0:
                self._li_depth -= 1
            return
        if self._table is not None:
            if tag == "caption" and self._in_caption:
                self._table["caption"] = _normalize_detail_text("".join(self._caption_text)) or None
                self._in_caption = False
            elif tag == "thead":
                self._in_thead = False
            elif tag in ("td", "th") and self._in_cell:
                self._row_cells.append(_normalize_detail_text("".join(self._cell_text)))
                self._in_cell = False
            elif tag == "tr" and self._in_row:
                self._finish_row()
                self._in_row = False
            elif tag == "table":
                self._finish_table()
            return

    def handle_data(self, data: str) -> None:
        # h3 제목 텍스트(중첩 태그가 있어도 depth>=1이면 수집) — 여기서 종료
        if self._h3_depth > 0:
            self._h3_text.append(data)
            return
        # 표 셀/캡션 텍스트는 li/span 보다 우선 처리
        if self._table is not None:
            if self._in_cell:
                self._cell_text.append(data)
            elif self._in_caption:
                self._caption_text.append(data)
            return
        if self._li_depth > 0:
            self._li_text.append(data)
            return
        if self._span_depth > 0:
            self._span_text.append(data)
            return
        # 첫 h3 이전의 자유 텍스트는 preamble 로 모은다
        if self._current is None:
            stripped = data.strip()
            if stripped:
                self._preamble.append(stripped)

    # -- 표 마무리 -----------------------------------------------------------

    def _finish_row(self) -> None:
        cells = [c for c in self._row_cells]
        if not any(cell for cell in cells):
            return
        if self._table is None:
            return
        # thead 의 첫 행을 헤더로 사용(그 외 thead 행은 버림)
        if self._in_thead and not self._header_captured:
            self._table["headers"] = [c for c in cells if c]
            self._header_captured = True
            return
        if self._in_thead:
            return
        # thead 없이 tbody/자유 tr 만 있는 경우 첫 행을 헤더로 폴백
        if not self._header_captured and not self._table["headers"]:
            self._table["headers"] = [c for c in cells if c]
            self._header_captured = True
            return
        self._table["rows"].append(cells)

    def _finish_table(self) -> None:
        table = self._table
        self._table = None
        self._in_caption = False
        self._in_thead = False
        self._in_row = False
        self._in_cell = False
        if table is None:
            return
        if not table["headers"] and not table["rows"]:
            return
        self._ensure_section()["tables"].append(table)

    # -- 결과 산출 -----------------------------------------------------------

    def result(self) -> list[dict[str, Any]]:
        # preamble 텍스트가 있으면 '일반' 섹션 note 로 흡수(첫 섹션이 h3로 생성됐을 때)
        if self._preamble:
            preamble = _normalize_detail_text(" ".join(self._preamble))
            if preamble:
                if self.sections and self.sections[0]["title"] == "일반":
                    target = self.sections[0]
                    if target.get("note"):
                        target["note"] = f"{preamble} {target['note']}"
                    else:
                        target["note"] = preamble
                else:
                    general = {"title": "일반", "note": preamble, "bullets": [], "tables": []}
                    self.sections.insert(0, general)
        cleaned: list[dict[str, Any]] = []
        for section in self.sections:
            title = _normalize_detail_text(section.get("title") or "")
            note = section.get("note") or None
            bullets = [b for b in section.get("bullets", []) if b]
            tables = section.get("tables", [])
            if not bullets and not tables and not note:
                continue
            cleaned.append({
                "title": title or "일반",
                "note": note,
                "bullets": bullets,
                "tables": tables,
            })
        return cleaned


def _parse_work_schedule_detail_html(cn_html: str) -> list[dict[str, Any]]:
    """농사로 상세(cn) HTML을 섹션 리스트로 변환한다.

    반환 형식:
        [{"title": str, "note": str|None,
          "bullets": [str],
          "tables": [{"caption": str|None, "headers": [str], "rows": [[str]]}]}]
    """
    if not cn_html or not cn_html.strip():
        return []
    parser = _WorkScheduleDetailParser()
    try:
        parser.feed(cn_html)
        parser.close()
    except Exception:
        # 깨진 마크업이 와도 지금까지 모은 섹션은 최대한 반환한다
        pass
    return parser.result()


def _fetch_work_schedule_detail_raw(api_key: str, content_no: str) -> dict[str, Any]:
    """workScheduleDtl 를 호출해 제목·품목·섹션을 담은 원본 dict 를 만든다."""
    cache_key = f"farm_work:detail:{content_no}"
    cached = crop_cache.get(cache_key)
    if cached:
        return cached

    root = _request_farm_work_xml(api_key, "workScheduleDtl", {"cntntsNo": content_no})
    item = root.find(".//item")

    title = ""
    crop = ""
    cn_html = ""
    if item is not None:
        title = _clean_html_text(_get_text(item, "cntntsSj"))
        crop = _clean_html_text(_get_text(item, "kidofcomdtySeCodeNm"))
        cn_elem = item.find("cn")
        if cn_elem is not None:
            # cn 은 여러 CDATA 로 쪼개져 올 수 있어 .text 대신 itertext 를 이어붙인다
            cn_html = "".join(cn_elem.itertext())

    detail = {
        "title": title,
        "crop": crop,
        "sections": _parse_work_schedule_detail_html(cn_html),
    }
    crop_cache.set(cache_key, detail)
    return detail


def get_farm_work_detail(group_name: str, schedule_title: str) -> dict[str, Any]:
    """작목 분야·재배 일정 기준 재배 상세 정보를 섹션 구조로 반환한다."""
    group_name = group_name.strip()
    schedule_title = schedule_title.strip()
    if not group_name:
        return {"status": "error", "message": "작목 분야를 먼저 선택해 주세요.", "sections": []}
    if not schedule_title:
        return {"status": "error", "message": "재배 일정을 먼저 선택해 주세요.", "sections": []}

    api_key = _get_nongsaro_api_key()
    if not api_key:
        return {"status": "error", "message": "농사로 일정이 연결되지 않았습니다.", "sections": []}

    try:
        group = _resolve_group(api_key, group_name)
        if not group:
            return {
                "status": "error",
                "message": "선택한 재배 일정의 상세 정보를 찾지 못했습니다.",
                "sections": [],
            }

        schedule = _resolve_schedule(api_key, group["code"], schedule_title)
        if not schedule:
            return {
                "status": "error",
                "message": "선택한 재배 일정의 상세 정보를 찾지 못했습니다.",
                "sections": [],
            }

        detail = _fetch_work_schedule_detail_raw(api_key, schedule["content_no"])
        return {
            "status": "ok",
            "group": group["name"],
            "schedule": schedule["title"],
            "title": detail.get("title") or schedule["title"],
            "crop": detail.get("crop") or group["name"],
            "sections": detail.get("sections", []),
        }
    except NongsaroApiError as exc:
        return {"status": "error", "message": _nongsaro_error_message(exc), "sections": []}
    except Exception as exc:
        return {
            "status": "error",
            "message": safe_external_api_message(exc, fallback="농사로 재배 상세 정보를 불러오지 못했습니다."),
            "sections": [],
        }
