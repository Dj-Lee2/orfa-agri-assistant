from backend.api.public_errors import safe_external_api_message


def test_safe_external_api_message_never_returns_url_or_secret_value():
    raw_error = (
        "404 Client Error: Not Found for url: "
        "https://api.example.test/data?serviceKey=SECRET-KEY&PNU_Code=4617043038103360001"
    )

    message = safe_external_api_message(raw_error, fallback="외부 자료 조회 중 오류가 발생했습니다.")

    assert message == "외부 자료 조회 중 오류가 발생했습니다."
    assert "SECRET" not in message
    assert "serviceKey" not in message
    assert "PNU" not in message
    assert "https://" not in message


def test_safe_external_api_message_rejects_common_secret_header_and_param_names():
    fallback = "외부 자료 조회 중 오류가 발생했습니다."
    unsafe_messages = [
        "service_key=abc123",
        "access_key=abc123",
        "client_secret=abc123",
        "Authorization: Bearer abc123",
        "service%255Fkey%253Dabc123",
        "service%2525255Fkey%2525253Dabc123",
    ]

    for raw_error in unsafe_messages:
        assert safe_external_api_message(raw_error, fallback=fallback) == fallback


def test_safe_external_api_message_allows_small_known_status_messages():
    message = safe_external_api_message("일별 API 트래픽 제한 초과 (자정 이후 초기화)")

    assert message == "일별 API 트래픽 제한 초과 (자정 이후 초기화)"
