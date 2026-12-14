from backend.api import fertilizer, soil, weather


def test_public_data_clients_use_https_for_service_keys():
    assert weather.BASE_URL.startswith("https://apis.data.go.kr/")
    assert soil.BASE_URL.startswith("https://apis.data.go.kr/")
    assert fertilizer.PRESCRIPTION_BASE_URL.startswith("https://apis.data.go.kr/")
