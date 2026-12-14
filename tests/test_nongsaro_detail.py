"""농사로 workScheduleDtl cn HTML 파서(오프라인) 단위 테스트."""

from pathlib import Path

from backend.api.nongsaro import _parse_work_schedule_detail_html

FIXTURE = Path(__file__).parent / "fixtures" / "nongsaro_dtl_cn_sample.html"


def _load_sample_sections():
    cn_html = FIXTURE.read_text(encoding="utf-8")
    return _parse_work_schedule_detail_html(cn_html)


def test_parser_returns_expected_sections_from_fixture():
    sections = _load_sample_sections()

    # 팥 재배 상세: 파종 시기 / 파종량 / 시기별 재식밀도 / 표준 시비량 / 수확 등
    assert len(sections) >= 4

    titles = [section["title"] for section in sections]
    assert "파종 시기" in titles
    assert "표준 시비량" in titles


def test_parser_extracts_table_headers_and_rows():
    sections = _load_sample_sections()

    tables = [table for section in sections for table in section["tables"]]
    assert tables, "적어도 하나의 표가 파싱되어야 한다"

    assert any(table["headers"] and table["rows"] for table in tables), (
        "헤더가 비어있지 않고 최소 1개 이상의 행을 가진 표가 있어야 한다"
    )


def test_parser_has_bullets_for_at_least_one_section():
    sections = _load_sample_sections()

    assert any(section["bullets"] for section in sections), (
        "적어도 한 섹션은 불릿을 가져야 한다"
    )


def test_parser_strings_are_plain_text_without_markup():
    sections = _load_sample_sections()

    for section in sections:
        assert "<" not in section["title"]
        if section["note"]:
            assert "<" not in section["note"]
        for bullet in section["bullets"]:
            assert "<" not in bullet
        for table in section["tables"]:
            if table["caption"]:
                assert "<" not in table["caption"]
            for header in table["headers"]:
                assert "<" not in header
            for row in table["rows"]:
                for cell in row:
                    assert "<" not in cell


def test_parser_returns_empty_list_for_empty_input():
    assert _parse_work_schedule_detail_html("") == []
