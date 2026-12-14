"""Provenance for the fixed legacy Agri-EDU crop/pest CSV datasets."""
from __future__ import annotations

LEGACY_AGRI_SOURCE = "농림수산식품교육문화정보원 작물농업 공개데이터"
LEGACY_AGRI_DATA_DATE = "2019-09-25"
LEGACY_AGRI_NOTICE = (
    "2019-09-25 공개자료 기반의 참고정보입니다. 현재 품종 등록·병해충 발생·방제 등록 현황은 "
    "국립종자원·농촌진흥청·농약안전정보시스템의 최신 자료를 별도로 확인하세요."
)


def legacy_agri_metadata() -> dict[str, object]:
    return {
        "source": LEGACY_AGRI_SOURCE,
        "data_date": LEGACY_AGRI_DATA_DATE,
        "is_historical": True,
        "notice": LEGACY_AGRI_NOTICE,
    }
