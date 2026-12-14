from backend.api.soil import derive_pnu_code


def test_derive_pnu_code_builds_normal_and_mountain_lot_codes():
    assert (
        derive_pnu_code("4617043038", "전라남도 나주시 산포면 등수리 336-1")
        == "4617043038103360001"
    )
    assert (
        derive_pnu_code("4617043038", "전라남도 나주시 산포면 등수리 산 12-3")
        == "4617043038200120003"
    )
    assert (
        derive_pnu_code("4617043038", "전라남도 나주시 산포면 등수리 산12-3")
        == "4617043038200120003"
    )


def test_derive_pnu_code_accepts_common_beonji_suffix():
    assert (
        derive_pnu_code("4617043038", "전라남도 나주시 산포면 등수리 336-1번지")
        == "4617043038103360001"
    )


def test_derive_pnu_code_rejects_invalid_inputs_instead_of_returning_malformed_pnu():
    assert derive_pnu_code("461704303", "전라남도 나주시 산포면 등수리 336-1") == ""
    assert derive_pnu_code("461704303X", "전라남도 나주시 산포면 등수리 336-1") == ""
    assert derive_pnu_code("4617043038", "전라남도 나주시 산포면 등수리 본번 없음") == ""
    assert derive_pnu_code("4617043038", "전라남도 나주시 산포면 등수리 12345-1") == ""
    assert derive_pnu_code("4617043038", "전라남도 나주시 산포면 등수리 336-12345") == ""
