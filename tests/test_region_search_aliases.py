from backend.api.address import search_address
from backend.api.region_aliases import matches_all, search_tokens
from backend.api.weather_locations import search_locations


def test_search_tokens_aliases_and_lot_numbers():
    assert search_tokens("충남 천안") == [("충남", "충청남도"), ("천안",)]
    assert search_tokens("이서면 은교리 123-4") == [("이서면",), ("은교리",)]
    assert search_tokens("산12번지") == [("산12번지",)]  # 번지뿐이면 그대로
    # '대구'는 대구광역시와 강진군 대구면을 둘 다 찾는다
    assert matches_all(search_tokens("대구"), "전남광주통합특별시 강진군 대구면")
    assert matches_all(search_tokens("대구"), "대구광역시 동구 신암동")


def test_weather_and_address_search_accept_common_province_names():
    cases = {
        "전라남도 나주시": "나주시",
        "광주광역시 북구": "북구",
        "충남 천안": "천안시",
        "세종시 조치원읍": "조치원읍",
        "강원도 춘천시 신북읍": "신북읍",
        "경남 진주시 문산읍": "문산읍",
        "전라북도 완주군 이서면": "이서면",
    }
    for query, part in cases.items():
        weather = search_locations(query, 12)
        address = search_address(query, leaf_only=True)["items"]
        assert weather and part in weather[0]["label"], (query, weather[:1])
        assert address and part in address[0]["address"], (query, address[:1])


def test_lot_number_is_ignored():
    assert search_locations("완주군 이서면 은교리 12-3번지", 12)[0]["label"] == "전북특별자치도 완주군 이서면 은교리"
    assert search_address("이서면 은교리 123", leaf_only=True)["items"][0]["address"] == "전북특별자치도 완주군 이서면 은교리"
