"""API 키가 없을 때 가짜(예시) 값을 정상 응답처럼 내보내지 않는다(2026-11 점검)."""
from backend.api import fertilizer, nongsaro, soil
from backend.api.cache import fertilizer_cache, soil_cache


def test_soil_without_key_is_error_with_no_items(monkeypatch):
    soil_cache.clear()
    monkeypatch.delenv("DATA_GO_KR_API_KEY", raising=False)

    result = soil.get_soil_by_region("4182031023")

    assert result["status"] == "error"
    assert result["items"] == []
    assert result["total"] == 0


def test_fertilizer_without_key_is_error_with_no_item(monkeypatch):
    fertilizer_cache.clear()
    monkeypatch.delenv("DATA_GO_KR_API_KEY", raising=False)

    result = fertilizer.get_fertilizer_prescription("4182031023105760000", "04020")

    assert result["status"] == "error"
    assert result["item"] is None


def test_farm_work_without_key_is_error_with_no_examples(monkeypatch):
    monkeypatch.delenv("NONGSARO_API_KEY", raising=False)

    assert nongsaro.get_farm_work_groups() == {"status": "error", "message": "농사로 일정이 연결되지 않았습니다.", "items": []}
    assert nongsaro.get_farm_work_schedules("밭농사")["items"] == []
    recommendations = nongsaro.get_farm_work_recommendations("밭농사", "고추", "2026-11-16")
    assert recommendations["status"] == "error"
    assert recommendations["tasks"] == []
    detail = nongsaro.get_farm_work_detail("밭농사", "고추")
    assert detail["status"] == "error"
    assert detail["sections"] == []
