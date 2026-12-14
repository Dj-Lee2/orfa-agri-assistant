from backend.api.soil import SOIL_API_PAGE_SIZE_MAX, get_all_soil_by_region


def make_soil_items(start: int, count: int) -> list[dict]:
    return [
        {
            "address": f"테스트시 테스트면 테스트리 {index}",
            "year": "2026",
            "exam_day": "20260501",
            "exam_type": "밭",
            "acid": "6.5",
            "vldpha": "100",
            "vldsia": "70",
            "om": "20",
            "mg": "2.0",
            "k": "0.4",
            "ca": "5.0",
            "elcd": "0.5",
        }
        for index in range(start, start + count)
    ]


def test_get_all_soil_by_region_uses_200_row_pages_until_total(monkeypatch):
    calls: list[tuple[int, int]] = []

    def fake_get_soil_by_region(stdg_cd: str, page_size: int = 50, page_no: int = 1):
        calls.append((page_size, page_no))
        pages = {
            1: make_soil_items(1, 200),
            2: make_soil_items(201, 200),
            3: make_soil_items(401, 50),
        }
        return {
            "status": "ok",
            "stdg_cd": stdg_cd,
            "total": 450,
            "page_no": page_no,
            "items": pages.get(page_no, []),
        }

    monkeypatch.setattr("backend.api.soil.get_soil_by_region", fake_get_soil_by_region)

    result = get_all_soil_by_region("4146134029")

    assert result["status"] == "ok"
    assert result["stdg_cd"] == "4146134029"
    assert result["total"] == 450
    assert result["page_no"] == 1
    assert result["page_size"] == SOIL_API_PAGE_SIZE_MAX
    assert result["pages_fetched"] == 3
    assert result["fetched_count"] == 450
    assert result["partial"] is False
    assert result["has_more"] is False
    assert len(result["items"]) == 450
    assert calls == [
        (SOIL_API_PAGE_SIZE_MAX, 1),
        (SOIL_API_PAGE_SIZE_MAX, 2),
        (SOIL_API_PAGE_SIZE_MAX, 3),
    ]


def test_get_all_soil_by_region_marks_safety_cap_as_partial(monkeypatch):
    def fake_get_soil_by_region(stdg_cd: str, page_size: int = 50, page_no: int = 1):
        return {
            "status": "ok",
            "stdg_cd": stdg_cd,
            "total": 401,
            "page_no": page_no,
            "items": make_soil_items((page_no - 1) * page_size + 1, page_size),
        }

    monkeypatch.setattr("backend.api.soil.get_soil_by_region", fake_get_soil_by_region)

    result = get_all_soil_by_region("9999999998", page_size=200, max_pages=2)

    assert result["status"] == "partial"
    assert result["total"] == 401
    assert result["fetched_count"] == 400
    assert result["partial"] is True
    assert result["has_more"] is True
    assert "400건" in result["message"]
