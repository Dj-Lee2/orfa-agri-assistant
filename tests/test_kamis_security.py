from requests.adapters import HTTPAdapter

from backend.api import kamis


def test_kamis_tls_adapter_is_scoped_to_kamis_host():
    session = kamis._get_session()

    assert isinstance(session.adapters["https://www.kamis.or.kr/"], kamis._KamisSSLAdapter)
    assert not isinstance(session.adapters["https://"], kamis._KamisSSLAdapter)
    assert isinstance(session.adapters["https://"], HTTPAdapter)


def test_kamis_tls_adapter_keeps_certificate_verification(monkeypatch):
    captured = {}

    def fake_create_default_context():
        class FakeContext:
            check_hostname = True
            verify_mode = None
            minimum_version = None

            def set_ciphers(self, value):
                captured["ciphers"] = value

        context = FakeContext()
        captured["context"] = context
        return context

    class ProbeAdapter(kamis._KamisSSLAdapter):
        def init_poolmanager(self, *args, **kwargs):
            kamis._KamisSSLAdapter.init_poolmanager(self, *args, **kwargs)

    monkeypatch.setattr(kamis.ssl, "create_default_context", fake_create_default_context)
    monkeypatch.setattr(HTTPAdapter, "init_poolmanager", lambda self, *args, **kwargs: None)

    ProbeAdapter()

    context = captured["context"]
    assert captured["ciphers"] == "DEFAULT:@SECLEVEL=1"
    assert context.check_hostname is True
    assert context.verify_mode is None
    assert context.minimum_version == kamis.ssl.TLSVersion.TLSv1_2


def test_kamis_log_message_redacts_exception_urls_and_keys():
    exc = RuntimeError(
        "GET https://www.kamis.or.kr/service/price/xml.do?p_cert_key=secret&p_cert_id=owner failed"
    )

    message = kamis._safe_kamis_log_message(exc)

    assert message.startswith("RuntimeError: ")
    assert "upstream request failed" in message
    assert "p_cert_key" not in message
    assert "secret" not in message
    assert "https://" not in message
