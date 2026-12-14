"""비료사용처방 V2 전환 검증 (2026-07-23).

2026-07 흙토람 개편으로 작물코드 체계가 전면 교체됐다(구 252종 → 현행 496종,
구 코드 재사용 사례: 00001 벼→보리(중북부), 01001 맥주보리→포도(샤인머스캣)).
- 작물코드표: 하드코딩 대신 원천 동기화 파일(frtlzr_crop_codes.json) 사용
- 처방 조회: SoilEnviron_FrtlzrUse_V2 (벼=00000만 전용 오퍼레이션, 톱밥 비율 추가)
"""
from backend.api import fertilizer as F


# ── 작물코드표 (원천 동기화 파일) ──────────────────────────────────────────

def test_crop_table_loaded_from_synced_source():
    total = sum(len(crops) for crops in F.CROP_CATEGORIES.values())
    assert total == 496, "원천 작물코드표(getCropInfo total_Count=496)와 개수가 일치해야 한다"
    assert len(F.CROP_CATEGORIES) == 14
    assert F._find_crop_name("01103") == "벼(사료용)"


def test_rice_code_is_v2_00000():
    # 구 체계 00001=벼(일반답)는 현행 표에서 보리(중북부)다. 벼는 00000.
    assert F.RICE_CROP_CODE == "00000"
    assert F._find_crop_name("00000") == "벼(일반답)"
    assert F._find_crop_name("00001") == "보리(중북부)"


def test_f1_stale_code_01005_is_gone():
    # F1 사고 코드: 구 표에서 01005='콩' → 현행 표에는 존재하지 않는다(콩=00003).
    assert F._find_crop_name("01005") == "01005"  # 미등재 → 코드 원문 반환
    assert F._find_crop_name("00003") == "콩"


# ── V2 요청 URL ────────────────────────────────────────────────────────────

def test_prescription_url_uses_v2_base():
    url = F._build_prescription_url("4617043038103360001", "00003")
    assert url.startswith("https://apis.data.go.kr/1390802/SoilEnviron_FrtlzrUse_V2/")


def test_rice_uses_dedicated_operation_with_quality_code():
    url = F._build_prescription_url("4617043038103360001", F.RICE_CROP_CODE, rice_qlt_code="2")
    assert "/getSoilFrtlzrExamRiceInfo?" in url
    assert "rice_Qlt_Code=2" in url


def test_non_rice_uses_general_operation_without_quality_code():
    url = F._build_prescription_url("4617043038103360001", "00003")
    assert "/getSoilFrtlzrExamInfo?" in url
    assert "rice_Qlt_Code" not in url


def test_sawdust_ratio_is_sent_with_v2_defaults():
    # V2 기술명세서 Default: 우분25/돈분14/계분26/톱밥21
    url = F._build_prescription_url("4617043038103360001", "00003")
    assert "animix_Ratio_Cattl=25" in url
    assert "animix_Ratio_Pig=14" in url
    assert "animix_Ratio_Chick=26" in url
    assert "animix_Ratio_Sawdust=21" in url


def test_sawdust_ratio_validation():
    result = F.get_fertilizer_prescription(
        "4617043038103360001", "00003", animix_ratio_sawdust=100,
    )
    assert result["status"] == "error"
    assert "혼합비율" in result["message"]
