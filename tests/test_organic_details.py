"""유기농업자재 공시 상세(농관원 공시현황) — 수집기 파싱 + 카탈로그 연결."""

from __future__ import annotations

from datetime import datetime

from fastapi.testclient import TestClient

from backend.api.cache import materials_cache
from backend.main import app
from backend.routers import organic
from backend.scripts import collect_organic_details as cod

LIST_HTML = """
<form id="orfListVO" action="/hp/contents/orfList.do" method="POST">
<input type="hidden" name="menuId" value="MN50073"/><input name="status" type="radio" value="1" checked="checked"/>
<input name="status" type="radio" value="2"/><input type="text" name="productNm" value=""/>
</form>
<table><tbody>
<tr><td>1</td><td><a href="javascript:goView('RGT20141222150123695')"><span style="color: blue;">공시-3-3-466(공시-1-3-260)</span></a></td></tr>
<tr><td>2</td><td><a href="javascript:goView('RGT20261012101036720')"><span>공시-2-5-365</span></a></td></tr>
</tbody></table>
"""

EXCEL_HTML = """
<table><tr><th>번호</th><th>공시번호</th><th>상표명(자재명)</th><th>자재구분</th><th>사업자</th><th>사업자번호</th>
<th>유효기간</th><th>공시기관</th><th>주의사항</th><th>등재일자</th><th>가격</th><th>기타사항</th><th>농약/비료등록여부</th>
<th>연락처(사업장)</th><th>효능효과 표시여부</th><th>효능효과 표시구분</th><th>효능효과 세부내용</th><th>제조장주소</th></tr>
<tr><td>1</td><td>공시-2-5-365</td><td>바이모스(식물추출물)</td><td>충해관리용</td><td>케이지케미칼㈜</td><td>130-81-00000</td>
<td>2026.10.22 ~ 2029.10.21</td><td>강원대학교 산학협력단</td><td>- 혼용 금지<br>- 보관 주의</td><td>2026.10.22</td>
<td>45,000원/500mL</td><td></td><td>없음</td><td>052-000-0000</td><td>표시</td><td></td><td>벼(먹노린재)</td><td>대구광역시 달성군</td></tr>
</table>
"""

DETAIL_HTML = """
<table><caption>유기농업자재 공시정보 테이블 - …</caption><tbody>
<tr><th scope="row">공시번호</th><td>공시-2-5-365</td><th>자재구분</th><td>충해관리용</td></tr>
<tr><th>상표명</th><td>바이모스</td><th>자재명</th><td>식물추출물</td></tr>
<tr><th>주성분(원료)포함</th><td colspan="3"> 고삼추출물 35
 보조제 65</td></tr>
<tr><th>사업자등록번호</th><td>130-81-00000</td><th>연락처</th><td>052-000-0000</td></tr>
<tr><th>사업장 주소</th><td colspan="3">울산광역시 어딘가</td></tr>
<tr><th>제조장 주소</th><td colspan="3"> 대구광역시 달성군</td></tr>
<tr><th>책임보험 가입여부</th><td colspan="3">있음</td></tr>
<tr><th rowspan="3"><label for="apln_type">표시구분</label></th><td colspan="3">
<input type="radio" id="apln_type0" name="apln_type" value="%" onclick="return(false);" /><label for="apln_type0">없음 &nbsp;</label>
<input type="radio" id="apln_type5" name="apln_type" value="%" checked onclick="return(false);" /><label for="apln_type5">농약효과 &nbsp;</label>
</td></tr>
</tbody></table>
<table class="board_list_orf"><caption>사용방법 테이블 - 시험작물</caption>
<thead><tr><th>시험작물</th><th>적용병해충</th><th>사용시기(횟수)</th><th>사용량</th><th>처리방법</th><th>비고</th></tr></thead>
<tbody><tr><td>벼</td><td>-</td><td>생육기</td><td>10배 희석</td><td>ULV 경엽처리</td><td></td></tr>
<tr><td>벼</td><td>먹노린재, 벼멸구</td><td>생육기</td><td>1,000배 희석</td><td>경엽처리</td><td></td></tr></tbody></table>
"""


def test_parse_list_form_excel_detail():
    fields = cod.parse_form_fields(LIST_HTML)
    assert fields["status"] == "1" and fields["menuId"] == "MN50073"
    assert cod.parse_list_ids(LIST_HTML) == {"공시-3-3-466": "RGT20141222150123695", "공시-2-5-365": "RGT20261012101036720"}
    rows = cod.parse_excel_rows(EXCEL_HTML)
    assert len(rows) == 1 and rows[0]["주의사항"] == "- 혼용 금지\n- 보관 주의"
    detail = cod.parse_detail(DETAIL_HTML)
    assert detail["display"] == "농약효과"
    assert detail["usage"][0] == {"crops": "벼", "pests": "", "timing": "생육기", "amount": "10배 희석", "method": "ULV 경엽처리", "note": ""}
    assert detail["usage"][1]["pests"] == "먹노린재, 벼멸구"
    assert "사업장" not in str(detail) and "130-81" not in str(detail)


def test_build_item_drops_business_number_and_splits_name():
    row = cod.parse_excel_rows(EXCEL_HTML)[0]
    item = cod.build_item(row, "RGT1", cod.parse_detail(DETAIL_HTML), "20261109")
    assert item["key"] == "공시-2-5-365"
    assert (item["brand_name"], item["material_name"]) == ("바이모스", "식물추출물")
    assert (item["valid_from"], item["valid_to"], item["registered_at"]) == ("20261022", "20291021", "20261022")
    assert item["ingredients"] == [{"name": "고삼추출물", "percent": "35"}, {"name": "보조제", "percent": "65"}]
    assert "130-81" not in str(item) and "울산" not in str(item)


def test_disclosure_key_and_ingredients():
    assert cod.disclosure_key("공시-3-3-466(공시-1-3-260)") == "공시-3-3-466"
    assert cod.parse_ingredients("미생물(Bacillus 1 x 10^6 cfu/g) 22.86\n랑베나이트 100\n해조류") == [
        {"name": "미생물(Bacillus 1 x 10^6 cfu/g)", "percent": "22.86"},
        {"name": "랑베나이트", "percent": "100"},
        {"name": "해조류", "percent": ""},
    ]


def test_pick_detail_targets_new_changed_then_stale():
    items = [
        {"key": "A", "regt_id": "R1", "signature": "s1", "registered_at": "20261001"},
        {"key": "B", "regt_id": "R2", "signature": "s2", "registered_at": "20261101"},
        {"key": "C", "regt_id": "R3", "signature": "s3", "registered_at": "20250101"},
        {"key": "D", "regt_id": "R4", "signature": "s4", "registered_at": "20250101"},
    ]
    prev = {
        "A": {"regt_id": "R1", "signature": "old", "usage": [], "detail_at": "20261108"},
        "C": {"regt_id": "R3", "signature": "s3", "usage": [], "detail_at": "20260901"},
        "D": {"regt_id": "R4", "signature": "s4", "usage": [], "detail_at": "20261108"},
    }
    assert cod.pick_detail_targets(items, prev, "20261109", 10) == ["B", "A", "C"]
    assert cod.pick_detail_targets(items, prev, "20261109", 1) == ["B"]


def _details_fixture(data_date: str) -> dict:
    detail = {
        "key": "공시-2-5-365", "disclosure_no": "공시-2-5-365", "brand_name": "바이모스", "material_name": "식물추출물",
        "ingredients": [{"name": "고삼추출물", "percent": "35"}],
        "usage": [{"crops": "고추", "pests": "탄저병", "timing": "생육기", "amount": "1,000배 희석", "method": "경엽처리", "note": ""}],
        "signature": "x", "regt_id": "RGT1",
    }
    return {"data_date": data_date, "source": "농관원", "items": {detail["key"]: detail}, "withdrawn": {"공시-2-3-681"}, "active": {detail["key"]}}


def _catalog():
    base = {"category": "병해충 관리용", "usage_type": "pest", "valid_from": "20250101", "valid_to": "20291231", "price": "", "producer": "업체", "agency": ""}
    return {"data_date": "2026-11-09", "source": "grid", "items": [
        {**base, "disclosure_id": "RGT1", "disclosure_no": "공시-2-5-365", "material_type": "식물추출물", "brand_name": "바이모스", "registered_at": "20261022"},
        {**base, "disclosure_id": "RGT2", "disclosure_no": "공시-2-3-681", "material_type": "미생물", "brand_name": "흙살이", "registered_at": "20240101", "category": "토양개량 및 작물생육용", "usage_type": "soil"},
        {**base, "disclosure_id": "RGT3", "disclosure_no": "공시-2-3-231", "material_type": "붕소", "brand_name": "보락스", "registered_at": "20240101", "category": "토양개량 및 작물생육용", "usage_type": "soil"},
        {**base, "disclosure_id": "RGT4", "disclosure_no": "공시-2-3-999", "material_type": "유박", "brand_name": "새자재", "registered_at": datetime.now(organic.KST).strftime("%Y%m%d"), "category": "토양개량 및 작물생육용", "usage_type": "soil"},
    ]}


def _setup(monkeypatch, data_date: str):
    materials_cache.clear() if hasattr(materials_cache, "clear") else None
    monkeypatch.setattr(organic, "_materials_catalog", _catalog)
    monkeypatch.setattr(organic, "_materials_details", lambda: _details_fixture(data_date))
    return TestClient(app)


def test_catalog_hides_withdrawn_and_searches_detail(monkeypatch):
    today = datetime.now(organic.KST).strftime("%Y-%m-%d")
    client = _setup(monkeypatch, today)
    data = client.get("/api/organic/materials/catalog", params={"usage": "all"}).json()
    names = [item["brand_name"] for item in data["items"]]
    # 기타 상태(681)·목록에 없는 오래된 공시(231)는 숨기고, 오늘 등재된 새 자재(999)는 봐준다.
    assert names == ["새자재", "바이모스"]
    assert data["items"][1]["has_detail"] is True and data["items"][1]["ingredients_summary"] == "고삼추출물"
    hit = client.get("/api/organic/materials/catalog", params={"usage": "all", "q": "고추 탄저병"}).json()
    assert [item["brand_name"] for item in hit["items"]] == ["바이모스"]
    # 고추 줄에 없는 병해충과 묶이면 빠진다
    assert client.get("/api/organic/materials/catalog", params={"usage": "all", "q": "벼 탄저병"}).json()["items"] == []
    assert [i["brand_name"] for i in client.get("/api/organic/materials/catalog", params={"usage": "all", "q": "고삼 고추"}).json()["items"]] == ["바이모스"]
    everything = client.get("/api/organic/materials/catalog", params={"usage": "all", "valid_only": "false"}).json()
    withdrawn = {item["brand_name"]: item["withdrawn"] for item in everything["items"]}
    assert withdrawn == {"새자재": False, "바이모스": False, "흙살이": True, "보락스": True}


def test_stale_details_do_not_hide_materials(monkeypatch):
    client = _setup(monkeypatch, "2026-01-01")
    data = client.get("/api/organic/materials/catalog", params={"usage": "all"}).json()
    assert len(data["items"]) == 4


def test_detail_endpoint(monkeypatch):
    client = _setup(monkeypatch, "2026-11-09")
    ok = client.get("/api/organic/materials/detail", params={"key": "공시-2-5-365(공시-1-5-001)"}).json()
    assert ok["status"] == "ok" and ok["item"]["usage"][0]["pests"] == "탄저병"
    assert "signature" not in ok["item"] and "regt_id" not in ok["item"]
    missing = client.get("/api/organic/materials/detail", params={"key": "공시-9-9-999"}).json()
    assert missing["status"] == "not_found"


def test_chat_material_search_uses_ingredients_and_drops_filler(monkeypatch):
    """채팅 자재 검색 — '제충국 기반 유기농업자재 추천'도 주성분으로 찾고 사용 방법을 붙인다.

    회귀: 경로 함수를 직접 부르며 kind를 안 넘겨 Query 기본값 객체가 참으로 읽혀 늘 0건이었다(2026-10~11).
    """
    from backend.chat.tools import PlannedToolCall, execute_planned_call

    today = datetime.now(organic.KST).strftime("%Y-%m-%d")
    details = _details_fixture(today)
    pyre = {
        "key": "공시-2-5-300", "disclosure_no": "공시-2-5-300", "brand_name": "충박멸", "material_name": "제충국추출물",
        "ingredients": [{"name": "제충국추출물", "percent": "5"}],
        "usage": [{"crops": "배추", "pests": "진딧물", "timing": "발생 초기", "amount": "500배 희석", "method": "경엽처리", "note": ""}],
    }
    details["items"][pyre["key"]] = pyre
    details["active"].add(pyre["key"])
    catalog = _catalog()
    catalog["items"].append({**catalog["items"][0], "disclosure_id": "RGT9", "disclosure_no": "공시-2-5-300",
                             "material_type": "식물추출물", "brand_name": "충박멸", "price": "20,000원/1L"})
    monkeypatch.setattr(organic, "_materials_catalog", lambda: catalog)
    monkeypatch.setattr(organic, "_materials_details", lambda: details)

    outcome = execute_planned_call(PlannedToolCall("search_organic_materials", {"keyword": "제충국 기반 유기농업자재"}, "자재")).outcome
    assert outcome.ok is True
    assert "충박멸" in outcome.summary and "제충국추출물 5%" in outcome.summary
    assert "배추 진딧물: 발생 초기 500배 희석 경엽처리" in outcome.summary
    assert "바이모스" not in outcome.summary
    pest = execute_planned_call(PlannedToolCall("search_organic_materials", {"keyword": "진딧물"}, "자재")).outcome
    assert pest.ok is True and "충박멸" in pest.summary
