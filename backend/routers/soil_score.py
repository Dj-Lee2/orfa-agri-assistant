"""토양 점수화 API 라우터."""

from typing import Annotated

from fastapi import APIRouter, Query

from backend.api.soil import get_all_soil_by_region, get_soil_by_region
from backend.api.soil_scoring import score_soil_items

router = APIRouter(prefix="/api", tags=["soil-score"])


@router.get("/soil/score")
def api_soil_score(
    stdg_cd: Annotated[str, Query(pattern=r"^(?:\d{10})?$")] = "",
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
    page_no: Annotated[int, Query(ge=1, le=100)] = 1,
    fetch_all: bool = False,
):
    """토양검정 데이터를 조회하고 점수를 산출한다."""
    if not stdg_cd:
        return {"status": "error", "message": "법정동코드(stdg_cd)를 입력하세요"}

    soil_data = get_all_soil_by_region(stdg_cd) if fetch_all else get_soil_by_region(stdg_cd, page_size, page_no)

    if soil_data.get("status") == "error":
        return soil_data

    items = soil_data.get("items", [])
    if not items:
        return {**soil_data, "scores": [], "summary": None}

    scored_items, summary = score_soil_items(items)

    return {
        **soil_data,
        "items": scored_items,
        "summary": summary,
    }
