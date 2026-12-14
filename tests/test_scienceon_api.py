import json

import pytest
import requests
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.api import scienceon as S
from backend.routers import scienceon as R


class _FakeResponse:
    def __init__(self, text: str, status_code: int = 200, headers: dict[str, str] | None = None):
        self.text = text
        self.status_code = status_code
        self.headers = headers or {}

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError("upstream request failed", response=self)


def _xml(records: str = "") -> str:
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<MetaData>
  <resultSummary>
    <TotalCount>2</TotalCount>
    <statusCode>200</statusCode>
  </resultSummary>
  <parameterData>
    <token>TOKEN_SENTINEL</token>
    <client_id>CLIENT_SENTINEL</client_id>
    <record><item metaCode="Title">파라미터 레코드 오인 금지</item></record>
  </parameterData>
  <recordList>{records}</recordList>
</MetaData>"""


@pytest.fixture(autouse=True)
def _clear_scienceon_cache():
    cache_names = (
        "scienceon_cache",
        "scienceon_link_cache",
        "scienceon_detail_ref_cache",
        "scienceon_browse_cache",
    )
    for name in cache_names:
        cache = getattr(S, name, None)
        if cache is not None:
            cache.clear()
    if hasattr(S, "reset_scienceon_provider_budget"):
        S.reset_scienceon_provider_budget()
    yield
    if hasattr(S, "reset_scienceon_provider_budget"):
        S.reset_scienceon_provider_budget()
    for name in cache_names:
        cache = getattr(S, name, None)
        if cache is not None:
            cache.clear()


def test_parse_search_xml_uses_record_list_only_and_redacts_sensitive_fields():
    payload = S.parse_search_xml(
        _xml(
            """
            <record>
              <item metaCode="CN">JAKO202600000000001</item>
              <item metaCode="DBCode">JAKO</item>
              <item metaCode="Title">유기농 벼 재배지 토양 특성</item>
              <item metaCode="Author">김연구; 이토양</item>
              <item metaCode="JournalName">유기농업연구</item>
              <item metaCode="Publisher">한국유기농업학회</item>
              <item metaCode="Pubyear">2026</item>
              <item metaCode="Pubdate">2026-01</item>
              <item metaCode="DOI">10.1234/orfa.2026.1</item>
              <item metaCode="Keyword">토양; 유기물</item>
              <item metaCode="Abstract">유기농 벼 재배지의 토양 특성을 비교했다.</item>
              <item metaCode="FulltextURL">https://scienceon.kisti.re.kr/fulltext?id=1</item>
              <item metaCode="ContentURL">https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?dbt=JAKO</item>
            </record>
            <record>
              <item metaCode="CN">JAKO202600000000002</item>
              <item metaCode="DBCode">JAFO</item>
              <item metaCode="Title">시설재배지 염류 관리</item>
              <item metaCode="ContentURL">http://click.ndsl.kr/servlet/OpenAPIDetailView?keyValue=provider-detail&amp;target=ARTI&amp;cn=JAKO202600000000002</item>
            </record>
            """
        ),
        query="토양",
        page=1,
        limit=10,
    )

    assert payload["status"] == "ok"
    assert payload["total_count"] == 2
    assert [item["title"] for item in payload["items"]] == [
        "유기농 벼 재배지 토양 특성",
        "시설재배지 염류 관리",
    ]
    first_item = payload["items"][0]
    first_public = {key: value for key, value in first_item.items() if not key.endswith("_open_url")}
    assert first_public == {
        "material_type": "article",
        "document_type": "domestic_article",
        "title": "유기농 벼 재배지 토양 특성",
        "authors": "김연구; 이토양",
        "journal": "유기농업연구",
        "publisher": "한국유기농업학회",
        "published_year": "2026",
        "published_date": "2026-01",
        "doi": "10.1234/orfa.2026.1",
        "keywords": "토양; 유기물",
        "abstract": "유기농 벼 재배지의 토양 특성을 비교했다.",
        "source_url": "",
        "fulltext_url": "",
        "detail_url": first_item["detail_url"],
    }
    assert payload["items"][1]["document_type"] == "international_article"
    assert payload["facets"] == {
        "scope": "page",
        "document_types": [
            {"value": "domestic_article", "count": 1},
            {"value": "international_article", "count": 1},
        ],
        "published_years": [{"value": "2026", "count": 1}],
        "sources": [
            {"value": "유기농업연구", "count": 1},
            {"value": "한국유기농업학회", "count": 1},
        ],
    }
    assert first_item["detail_url"].startswith("/api/scienceon/detail/")
    first_detail_id = first_item["detail_url"].rsplit("/", 1)[-1]
    assert S.resolve_scienceon_detail_ref(first_detail_id) == ("article", "JAKO202600000000001")
    assert first_item["source_open_url"].startswith("/api/scienceon/open/")
    assert first_item["fulltext_open_url"].startswith("/api/scienceon/open/")
    assert payload["items"][1]["source_url"] == ""
    assert payload["items"][1]["source_open_url"].startswith("/api/scienceon/open/")
    second_link_id = payload["items"][1]["source_open_url"].rsplit("/", 1)[-1]
    assert S.resolve_scienceon_open_url(second_link_id) == (
        "https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=JAKO202600000000002"
    )

    serialized = json.dumps(payload, ensure_ascii=False)
    assert "TOKEN_SENTINEL" not in serialized
    assert "CLIENT_SENTINEL" not in serialized
    assert "parameterData" not in serialized
    assert "DBCode" not in serialized
    assert "JAKO202600000000001" not in serialized
    assert "JAKO202600000000002" not in serialized
    assert "파라미터 레코드 오인 금지" not in serialized


def test_safe_source_url_only_allows_https_scienceon_without_internal_params():
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/detail")
    assert S.safe_scienceon_source_url("https://search.scienceon.kisti.re.kr/detail")
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/detail?id=1") == ""
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/JAKO202600000000001") == ""
    assert S.safe_scienceon_source_url("http://scienceon.kisti.re.kr/detail?id=1") == ""
    assert S.safe_scienceon_source_url("https://example.test/detail?id=1") == ""
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/detail?token=abc") == ""
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/detail?client_id=abc") == ""
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/detail?session_id=abc") == ""
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/detail?accounts=abc") == ""
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr:8443/detail?id=1") == ""
    assert S.safe_scienceon_source_url("https://user@scienceon.kisti.re.kr/detail?id=1") == ""
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/detail?id=1#token=abc") == ""
    assert S.safe_scienceon_source_url("https://scienceon.kisti.re.kr/detail?AccessToken=abc") == ""


def test_open_url_allows_content_number_without_exposing_it_in_public_json():
    open_url = S.make_scienceon_open_url("https://scienceon.kisti.re.kr/detail?cn=JAKO2026")
    assert open_url.startswith("/api/scienceon/open/")
    link_id = open_url.rsplit("/", 1)[-1]

    assert S.resolve_scienceon_open_url(link_id) == "https://scienceon.kisti.re.kr/detail?cn=JAKO2026"
    assert "JAKO2026" not in open_url
    assert S.make_scienceon_open_url("https://scienceon.kisti.re.kr/detail?token=abc") == ""
    assert S.resolve_scienceon_open_url("not-a-link-id") == ""


def test_search_filters_and_sort_are_normalized_for_provider_query():
    auth = S.ScienceOnRuntimeAuth("client", "access")
    params = S.build_provider_params(
        auth=auth,
        query="토양",
        field="publisher",
        year_from=2020,
        year_to=2026,
        sort="latest",
        page=1,
        limit=10,
    )

    assert json.loads(params["searchQuery"]) == {"PB": "토양", "PY": "2020~2026"}
    assert params["sortField"] == "pubyear"


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ("10.5660/wts.2021.10.4.427", "wts.2021.10.4.427"),
        ("doi:10.5660/wts.2021.10.4.427", "wts.2021.10.4.427"),
        ("https://doi.org/10.5660/wts.2021.10.4.427", "wts.2021.10.4.427"),
        ("https://doi.org/10.5660/wts.2021.10.4.427?utm_source=share#section", "wts.2021.10.4.427"),
        ("wts.2021.10.4.427", "wts.2021.10.4.427"),
    ],
)
def test_doi_queries_are_normalized_to_provider_verified_suffix(query, expected):
    params = S.build_provider_params(
        auth=S.ScienceOnRuntimeAuth("client", "access"),
        query=query,
        field="doi",
        page=1,
        limit=10,
    )

    assert json.loads(params["searchQuery"]) == {"DI": expected}


@pytest.mark.parametrize(
    "query",
    [
        "doi:",
        "https://doi.org/https://doi.org/10.5660/wts.2021.10.4.427",
        "doi:https://doi.org/10.5660/wts.2021.10.4.427",
    ],
)
def test_invalid_doi_query_is_rejected_before_provider_call(query):
    with pytest.raises(ValueError):
        S.build_provider_params(
            auth=S.ScienceOnRuntimeAuth("client", "access"),
            query=query,
            field="doi",
            page=1,
            limit=10,
        )


def test_report_search_uses_report_contract_and_public_type():
    params = S.build_provider_params(
        auth=S.ScienceOnRuntimeAuth("client", "access"),
        query="토양",
        field="publisher",
        page=1,
        limit=10,
        year_from=2020,
        year_to=2026,
        sort="author",
        material_type="report",
    )

    assert params["target"] == "REPORT"
    assert params["sortField"] == "author"
    assert "JournalName" not in str(params["include"])
    browse_params = S.build_browse_params(
        auth=S.ScienceOnRuntimeAuth("client", "access"),
        material_type="report",
        content_number="TRKO202600000001",
    )
    assert "SimilarDocumentInfo" not in str(browse_params["include"])
    assert json.loads(params["searchQuery"]) == {"PB": "토양", "PY": "2020~2026"}

    payload = S.parse_search_xml(
        _xml(
            """
            <record>
              <item metaCode="CN">TRKO202600000001</item>
              <item metaCode="DBCode">TRKO</item>
              <item metaCode="Title">친환경 농업 연구보고서</item>
              <item metaCode="Publisher">국립농업과학원</item>
              <item metaCode="Pubyear">2026</item>
              <item metaCode="PageInfo">120</item>
              <item metaCode="ContentURL">http://click.ndsl.kr/servlet/OpenAPIDetailView?target=REPORT&amp;cn=TRKO202600000001</item>
            </record>
            """
        ),
        query="토양",
        page=1,
        limit=10,
        material_type="report",
    )

    item = payload["items"][0]
    assert payload["material_type"] == "report"
    assert item["material_type"] == "report"
    assert item["document_type"] == "national_rd_report"
    assert item["pages"] == "120"
    assert item["source_open_url"].startswith("/api/scienceon/open/")
    link_id = item["source_open_url"].rsplit("/", 1)[-1]
    assert S.resolve_scienceon_open_url(link_id) == (
        "https://scienceon.kisti.re.kr/srch/selectPORSrchReport.do?cn=TRKO202600000001"
    )


def test_provider_markup_is_normalized_to_safe_plain_text():
    payload = S.parse_search_xml(
        _xml(
            """
            <record>
              <item metaCode="CN">TRKO202600000002</item>
              <item metaCode="Title"><![CDATA[친환경 <strong>토양</strong> 보고서]]></item>
              <item metaCode="Abstract"><![CDATA[요약<br />첫째&nbsp;항목<div>둘째 항목</div><script>SECRET_SCRIPT</script>pH < 5]]></item>
            </record>
            """
        ),
        query="토양",
        page=1,
        limit=10,
        material_type="report",
    )

    item = payload["items"][0]
    assert item["title"] == "친환경 토양 보고서"
    assert item["abstract"] == "요약 첫째 항목 둘째 항목 pH < 5"
    assert "<br" not in item["abstract"].lower()
    assert "SECRET_SCRIPT" not in json.dumps(payload, ensure_ascii=False)


def test_browse_xml_returns_only_public_bibliographic_detail():
    payload = S.parse_browse_xml(
        _xml(
            """
            <record>
              <item metaCode="CN">JAKO202600000000001</item>
              <item metaCode="Title">유기농 논 토양 상세</item>
              <item metaCode="Author">김연구</item>
              <item metaCode="Affiliation">국립농업과학원</item>
              <item metaCode="JournalName">한국토양비료학회지</item>
              <item metaCode="ISSN">;;</item>
              <item metaCode="ISBN"> ; | </item>
              <item metaCode="VolNo1">59</item>
              <item metaCode="VolNo2">4</item>
              <item metaCode="PageInfo">301-310</item>
              <item metaCode="Abstract">상세 초록</item>
              <item metaCode="ContentURL">https://scienceon.kisti.re.kr/detail?id=1</item>
            </record>
            """
        ),
        material_type="article",
    )
    assert payload["source_open_url"].startswith("/api/scienceon/open/")
    comparable_payload = {**payload, "source_open_url": ""}

    assert comparable_payload == {
        "status": "ok",
        "material_type": "article",
        "document_type": "other",
        "title": "유기농 논 토양 상세",
        "authors": "김연구",
        "affiliation": "국립농업과학원",
        "journal": "한국토양비료학회지",
        "publisher": "",
        "issn": "",
        "isbn": "",
        "volume": "59",
        "issue": "4",
        "pages": "301-310",
        "published_year": "",
        "published_date": "",
        "doi": "",
        "keywords": "",
        "abstract": "상세 초록",
        "source_url": "",
        "source_open_url": "",
        "fulltext_url": "",
        "fulltext_open_url": "",
        "related_documents": {"total_count": 0, "truncated": False, "items": []},
        "citing_documents": {"total_count": 0, "truncated": False, "items": []},
        "reference_documents": {"total_count": 0, "truncated": False, "items": []},
    }
    serialized = json.dumps(payload, ensure_ascii=False)
    assert "JAKO202600000000001" not in serialized


def test_article_browse_normalizes_bounded_related_citing_and_reference_documents():
    related_records = "".join(
        f"""
        <item>
          <item metaCode="SimilarTitle">관련 문헌 {index}</item>
          <item metaCode="SimilarCn">JAKO2026000000{index:04d}</item>
          <item metaCode="SimilarAuthor">김관련</item>
          <item metaCode="SimilarPubyear">2025</item>
        </item>
        """
        for index in range(25)
    )
    payload = S.parse_browse_xml(
        _xml(
            f"""
            <record>
              <item metaCode="CN">JAKO202600000000001</item>
              <item metaCode="Title">유기농 논 토양 상세</item>
              {related_records}
              <item>
                <item metaCode="CitingTitle"><![CDATA[인용 <b>문헌</b>]]></item>
                <item metaCode="CitingCn">NART202600000000002</item>
                <item metaCode="CitingAuthor">이인용</item>
                <item metaCode="CitingPubyear">2026</item>
                <item metaCode="CitingDOI">10.1234/citing.1</item>
                <item metaCode="CitingFulltextURL">https://scienceon.kisti.re.kr/fulltext?id=2</item>
              </item>
              <item>
                <item metaCode="CitedTitle">참고 문헌</item>
                <item metaCode="CitedCn">DIKO202400000000003</item>
                <item metaCode="CitedAuthor">박참고</item>
                <item metaCode="CitedJournalName">토양연구</item>
                <item metaCode="CitedPubyear">2024</item>
                <item metaCode="CitedContentURL">http://click.ndsl.kr/servlet/OpenAPIDetailView?target=ARTI&amp;cn=DIKO202400000000003</item>
              </item>
            </record>
            """
        ),
        material_type="article",
    )

    assert payload["related_documents"]["total_count"] == 25
    assert payload["related_documents"]["truncated"] is True
    assert len(payload["related_documents"]["items"]) == S.SCIENCEON_LINKED_DOCUMENT_LIMIT
    first_related = payload["related_documents"]["items"][0]
    assert first_related["title"] == "관련 문헌 0"
    assert first_related["source_open_url"].startswith("/api/scienceon/open/")

    citing = payload["citing_documents"]
    assert citing["total_count"] == 1
    assert citing["truncated"] is False
    assert citing["items"][0]["title"] == "인용 문헌"
    assert citing["items"][0]["doi"] == "10.1234/citing.1"
    assert citing["items"][0]["fulltext_url"] == ""
    assert citing["items"][0]["fulltext_open_url"].startswith("/api/scienceon/open/")

    reference = payload["reference_documents"]["items"][0]
    assert reference["title"] == "참고 문헌"
    assert reference["journal"] == "토양연구"
    assert reference["source_url"] == ""
    assert reference["source_open_url"].startswith("/api/scienceon/open/")

    serialized = json.dumps(payload, ensure_ascii=False)
    assert "JAKO20260000000000" not in serialized
    assert "NART202600000000002" not in serialized
    assert "DIKO202400000000003" not in serialized
    assert "SimilarCn" not in serialized


def test_article_browse_requests_relationship_containers_only_for_lazy_detail():
    params = S.build_browse_params(
        auth=S.ScienceOnRuntimeAuth("client", "access"),
        material_type="article",
        content_number="JAKO202600000000001",
    )

    assert "SimilarDocumentInfo" in str(params["include"])
    assert "CitingDocumentInfo" in str(params["include"])
    assert "CitedDocumentInfo" in str(params["include"])


def test_search_filter_normalizers_reject_unsupported_values():
    assert S.normalize_sort(None) == "relevance"
    assert S.normalize_year_range(None, None) == (None, None)
    with pytest.raises(ValueError):
        S.normalize_sort("random")
    with pytest.raises(ValueError):
        S.normalize_year_range(2026, 2020)
    with pytest.raises(ValueError):
        S.normalize_year(1800)


def test_runtime_auth_file_rejects_full_gateway_token_store(tmp_path):
    path = tmp_path / "runtime.json"
    path.write_text(
        json.dumps(
            {
                "client_id": "client",
                "access_token": "access",
                "refresh_token": "refresh",
            }
        ),
        encoding="utf-8",
    )

    with pytest.raises(S.ScienceOnConfigurationError):
        S.load_runtime_auth(str(path))


def test_runtime_auth_file_accepts_data_call_credentials_only(tmp_path):
    path = tmp_path / "runtime.json"
    path.write_text(
        json.dumps(
            {
                "client_id": "client",
                "access_token": "access",
                "access_token_expire": "2099-01-01 00:00:00.000",
            }
        ),
        encoding="utf-8",
    )

    auth = S.load_runtime_auth(str(path))

    assert auth.client_id == "client"
    assert auth.access_token == "access"


def test_runtime_auth_file_treats_expiring_token_as_auth_error(tmp_path):
    path = tmp_path / "runtime.json"
    path.write_text(
        json.dumps(
            {
                "client_id": "client",
                "access_token": "access",
                "access_token_expire": "2000-01-01 00:00:00.000",
            }
        ),
        encoding="utf-8",
    )

    with pytest.raises(S.ScienceOnAuthError):
        S.load_runtime_auth(str(path))


def test_search_builds_provider_request_and_logs_no_query_or_token(monkeypatch, caplog):
    captured = {}

    def fake_get_with_retries(url, **kwargs):
        captured["url"] = url
        captured["params"] = kwargs["params"]
        return _FakeResponse(
            _xml(
                """
                <record>
                  <item metaCode="Title">퇴비 처리 토양 미생물 변화</item>
                  <item metaCode="Author">김연구</item>
                  <item metaCode="Pubyear">2024</item>
                </record>
                """
            )
        )

    monkeypatch.setattr(S, "load_runtime_auth", lambda: S.ScienceOnRuntimeAuth("CLIENT_SENTINEL", "TOKEN_SENTINEL"))
    monkeypatch.setattr(S, "get_with_retries", fake_get_with_retries)

    with caplog.at_level("INFO"):
        result = S.search_scienceon(query="퇴비", field="title", year_from=2020, year_to=2026, sort="latest", page=2, limit=50)

    assert result["items"][0]["title"] == "퇴비 처리 토양 미생물 변화"
    assert captured["params"]["client_id"] == "CLIENT_SENTINEL"
    assert captured["params"]["token"] == "TOKEN_SENTINEL"
    assert captured["params"]["target"] == "ARTI"
    assert captured["params"]["curPage"] == 2
    assert captured["params"]["rowCount"] == 20
    assert captured["params"]["include"] == S.INCLUDE_FIELDS
    assert captured["params"]["sortField"] == "pubyear"
    assert json.loads(captured["params"]["searchQuery"]) == {"TI": "퇴비", "PY": "2020~2026"}

    assert "TOKEN_SENTINEL" not in caplog.text
    assert "CLIENT_SENTINEL" not in caplog.text
    assert "퇴비" not in caplog.text


def test_search_rejects_declared_oversized_provider_response(monkeypatch):
    monkeypatch.setattr(S, "load_runtime_auth", lambda: S.ScienceOnRuntimeAuth("client", "access"))
    monkeypatch.setattr(
        S,
        "get_with_retries",
        lambda *args, **kwargs: _FakeResponse(
            _xml('<record><item metaCode="Title">토양 자료</item></record>'),
            headers={"Content-Length": str(S.MAX_PROVIDER_XML_BYTES + 1)},
        ),
    )

    with pytest.raises(S.ScienceOnMalformedResponse):
        S.search_scienceon(query="토양", field="all")


def test_search_converts_timeout_to_safe_provider_error(monkeypatch):
    monkeypatch.setattr(S, "load_runtime_auth", lambda: S.ScienceOnRuntimeAuth("client", "access"))
    monkeypatch.setattr(S, "get_with_retries", lambda *args, **kwargs: (_ for _ in ()).throw(requests.Timeout()))

    with pytest.raises(S.ScienceOnProviderError):
        S.search_scienceon(query="토양", field="all")


def test_search_converts_provider_429_without_retrying(monkeypatch):
    captured = {}

    def fake_get_with_retries(url, **kwargs):
        captured.update(kwargs)
        return _FakeResponse("rate limited", status_code=429, headers={"Retry-After": "47"})

    monkeypatch.setattr(S, "load_runtime_auth", lambda: S.ScienceOnRuntimeAuth("client", "access"))
    monkeypatch.setattr(S, "get_with_retries", fake_get_with_retries)

    with pytest.raises(S.ScienceOnRateLimitError) as exc_info:
        S.search_scienceon(query="토양", field="all")

    assert exc_info.value.retry_after_seconds == 47
    assert 429 not in captured["retryable_status_codes"]


def test_uncached_calls_share_provider_budget_while_cache_hits_do_not(monkeypatch):
    calls = 0

    def fake_get_with_retries(url, **kwargs):
        nonlocal calls
        kwargs["before_attempt"]()
        calls += 1
        return _FakeResponse(_xml('<record><item metaCode="Title">토양 자료</item></record>'))

    monkeypatch.setattr(S.settings, "rate_limit_scienceon_global_per_minute", 1)
    monkeypatch.setattr(S, "load_runtime_auth", lambda: S.ScienceOnRuntimeAuth("client", "access"))
    monkeypatch.setattr(S, "get_with_retries", fake_get_with_retries)

    first = S.search_scienceon(query="토양", field="all")
    cached = S.search_scienceon(query="토양", field="all")

    assert first == cached
    assert calls == 1
    with pytest.raises(S.ScienceOnRateLimitError):
        S.search_scienceon(query="퇴비", field="all")
    assert calls == 1
    metrics = S.scienceon_observability.local_snapshot()
    assert metrics["requests:search:success"] == 1
    assert metrics["requests:search:cache_hit"] == 1
    assert metrics["requests:search:rate_limit"] == 1


def test_provider_endpoint_is_allowlisted_before_credentials_are_sent(monkeypatch):
    called = False

    def fake_get_with_retries(url, **kwargs):
        nonlocal called
        called = True
        return _FakeResponse(_xml())

    monkeypatch.setattr(S.settings, "scienceon_endpoint_url", "https://example.test/openapicall.do")
    monkeypatch.setattr(S, "load_runtime_auth", lambda: S.ScienceOnRuntimeAuth("client", "access"))
    monkeypatch.setattr(S, "get_with_retries", fake_get_with_retries)

    with pytest.raises(S.ScienceOnConfigurationError):
        S.search_scienceon(query="토양", field="all")
    assert called is False


def test_parse_search_xml_rejects_provider_and_auth_errors():
    with pytest.raises(S.ScienceOnProviderError):
        S.parse_search_xml(
            "<MetaData><resultSummary><statusCode>500</statusCode></resultSummary></MetaData>",
            query="토양",
            page=1,
            limit=10,
        )

    with pytest.raises(S.ScienceOnProviderError):
        S.parse_search_xml(
            "<MetaData><resultSummary><errorCode>E4003</errorCode></resultSummary></MetaData>",
            query="토양",
            page=1,
            limit=10,
        )

    with pytest.raises(S.ScienceOnAuthError):
        S.parse_search_xml(
            "<MetaData><resultSummary><errorCode>E4103</errorCode></resultSummary></MetaData>",
            query="토양",
            page=1,
            limit=10,
        )


def test_parse_search_xml_rejects_malformed_xml():
    with pytest.raises(S.ScienceOnMalformedResponse):
        S.parse_search_xml("<MetaData>", query="토양", page=1, limit=10)

    with pytest.raises(S.ScienceOnMalformedResponse):
        S.parse_search_xml(
            _xml('<record><item metaCode="Author">제목 없는 레코드</item></record>'),
            query="토양",
            page=1,
            limit=10,
        )


def test_provider_xml_rejects_wrong_root_declarations_and_resource_exhaustion():
    valid_record = '<record><item metaCode="Title">안전한 자료</item></record>'
    wrong_root = f'<NotMetaData><recordList>{valid_record}</recordList></NotMetaData>'
    declared_entity = (
        '<!DOCTYPE MetaData [<!ENTITY poison "확장값">]>'
        '<MetaData><resultSummary><statusCode>200</statusCode></resultSummary>'
        '<recordList><record><item metaCode="Title">&poison;</item></record></recordList></MetaData>'
    )
    oversized = _xml(valid_record).replace(
        "<recordList>",
        f"<padding>{'x' * (2 * 1024 * 1024)}</padding><recordList>",
        1,
    )
    oversized_leading_whitespace = (" " * (2 * 1024 * 1024 + 1)) + _xml(valid_record)
    too_deep = _xml(valid_record).replace(
        "<recordList>",
        f"{'<nested>' * 33}<marker />{'</nested>' * 33}<recordList>",
        1,
    )
    too_many_elements = _xml(valid_record).replace(
        "<recordList>",
        f"<padding>{'<item />' * 20_001}</padding><recordList>",
        1,
    )

    for payload in (
        wrong_root,
        declared_entity,
        oversized,
        oversized_leading_whitespace,
        too_deep,
        too_many_elements,
    ):
        with pytest.raises(S.ScienceOnMalformedResponse):
            S.parse_search_xml(payload, query="토양", page=1, limit=10)


def test_provider_status_is_scoped_to_provider_status_sections():
    payload = """<MetaData>
      <parameterData><statusCode>500</statusCode><errorMessage>PRIVATE_SENTINEL</errorMessage></parameterData>
      <resultSummary><statusCode>200</statusCode><TotalCount>1</TotalCount></resultSummary>
      <recordList><record>
        <item metaCode="Title">정상 자료</item>
        <resultSummary><statusCode>500</statusCode><errorMessage>RECORD_SENTINEL</errorMessage></resultSummary>
      </record></recordList>
    </MetaData>"""

    parsed = S.parse_search_xml(payload, query="토양", page=1, limit=10)

    assert parsed["items"][0]["title"] == "정상 자료"


def test_provider_envelope_requires_top_level_status_code():
    missing_status = """<MetaData>
      <recordList><record><item metaCode="Title">상태 없음</item></record></recordList>
    </MetaData>"""
    message_only_error = """<MetaData>
      <errorDetail><errorMessage>provider failure</errorMessage></errorDetail>
      <recordList />
    </MetaData>"""

    with pytest.raises(S.ScienceOnMalformedResponse):
        S.parse_search_xml(missing_status, query="토양", page=1, limit=10)
    with pytest.raises(S.ScienceOnProviderError):
        S.parse_search_xml(message_only_error, query="토양", page=1, limit=10)


def test_record_list_and_total_count_are_scoped_to_top_level_envelope():
    payload = """<MetaData>
      <parameterData>
        <TotalCount>999</TotalCount>
        <recordList><record><item metaCode="Title">파라미터 레코드</item></record></recordList>
      </parameterData>
      <resultSummary><statusCode>200</statusCode><TotalCount>1</TotalCount></resultSummary>
      <recordList><record><item metaCode="Title">정상 레코드</item></record></recordList>
    </MetaData>"""

    parsed = S.parse_search_xml(payload, query="토양", page=1, limit=10)

    assert parsed["total_count"] == 1
    assert [item["title"] for item in parsed["items"]] == ["정상 레코드"]


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(R.router)
    return TestClient(app)


def test_scienceon_router_validates_input(monkeypatch):
    client = _client()
    monkeypatch.setattr(R, "search_scienceon", lambda **kwargs: {"status": "ok", "query": "x", "page": 1, "limit": 10, "total_count": 0, "items": []})

    assert client.get("/api/scienceon/search").status_code == 400
    invalid_field = client.get("/api/scienceon/search?q=토양&field=raw")
    invalid_year = client.get("/api/scienceon/search?q=토양&year_from=2026&year_to=2020")
    invalid_sort = client.get("/api/scienceon/search?q=토양&sort=random")

    assert invalid_field.status_code == 400
    assert "raw" not in invalid_field.text
    assert invalid_year.status_code == 400
    assert invalid_sort.status_code == 400
    assert "random" not in invalid_sort.text


def test_scienceon_router_rejects_article_only_field_for_report(monkeypatch):
    client = _client()
    called = False

    def should_not_call(**kwargs):
        nonlocal called
        called = True
        return {}

    monkeypatch.setattr(R, "search_scienceon", should_not_call)
    response = client.get("/api/scienceon/search?q=토양&material_type=report&field=doi")

    assert response.status_code == 400
    assert called is False


def test_scienceon_router_maps_invalid_doi_syntax_to_safe_400(monkeypatch):
    client = _client()
    monkeypatch.setattr(
        R,
        "search_scienceon",
        lambda **kwargs: (_ for _ in ()).throw(ValueError("invalid scienceon doi query")),
    )

    response = client.get("/api/scienceon/search?q=doi%3A&field=doi")

    assert response.status_code == 400
    assert response.json()["message"] == "검색 조건을 확인해 주세요."


def test_scienceon_router_returns_public_schema(monkeypatch):
    client = _client()

    def fake_search(**kwargs):
        assert kwargs["field"] == "keyword"
        assert kwargs["year_from"] == 2020
        assert kwargs["year_to"] == 2026
        assert kwargs["sort"] == "latest"
        return {
            "status": "ok",
            "query": kwargs["query"],
            "page": kwargs["page"],
            "limit": kwargs["limit"],
            "total_count": 0,
            "items": [],
        }

    monkeypatch.setattr(R, "search_scienceon", fake_search)

    response = client.get("/api/scienceon/search?q=%20%ED%86%A0%EC%96%91%20&field=keyword&year_from=2020&year_to=2026&sort=latest&page=0&limit=99")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "query": "토양",
        "page": 1,
        "limit": 20,
        "total_count": 0,
        "items": [],
    }


def test_scienceon_router_passes_material_type_and_report_sort(monkeypatch):
    client = _client()

    def fake_search(**kwargs):
        assert kwargs["material_type"] == "report"
        assert kwargs["sort"] == "author"
        return {
            "status": "ok",
            "material_type": "report",
            "query": kwargs["query"],
            "page": 1,
            "limit": 10,
            "total_count": 0,
            "items": [],
        }

    monkeypatch.setattr(R, "search_scienceon", fake_search)
    response = client.get("/api/scienceon/search?q=토양&material_type=report&sort=author")

    assert response.status_code == 200
    assert response.json()["material_type"] == "report"


def test_scienceon_open_route_redirects_only_for_cached_links():
    client = _client()
    open_url = S.make_scienceon_open_url("https://scienceon.kisti.re.kr/detail?cn=JAKO2026")

    redirected = client.get(open_url, follow_redirects=False)
    missing = client.get("/api/scienceon/open/00000000000000000000000000000000", follow_redirects=False)

    assert redirected.status_code == 302
    assert redirected.headers["location"] == "https://scienceon.kisti.re.kr/detail?cn=JAKO2026"
    assert missing.status_code == 404
    assert "JAKO2026" not in missing.text


def test_scienceon_router_maps_provider_errors_to_safe_messages(monkeypatch):
    client = _client()
    monkeypatch.setattr(R, "search_scienceon", lambda **kwargs: (_ for _ in ()).throw(S.ScienceOnProviderError("E5001 TOKEN_SENTINEL")))

    response = client.get("/api/scienceon/search?q=토양")

    assert response.status_code == 502
    assert response.json()["message"] == S.SCIENCEON_SEARCH_ERROR_MESSAGE
    assert "E5001" not in response.text
    assert "TOKEN_SENTINEL" not in response.text


def test_scienceon_router_maps_auth_errors_to_refresh_message(monkeypatch):
    client = _client()
    monkeypatch.setattr(R, "search_scienceon", lambda **kwargs: (_ for _ in ()).throw(S.ScienceOnAuthError("expired")))

    response = client.get("/api/scienceon/search?q=토양")

    assert response.status_code == 503
    assert response.json()["message"] == S.SCIENCEON_AUTH_REFRESH_MESSAGE
    assert "expired" not in response.text


def test_scienceon_router_maps_provider_rate_limit_and_retry_after(monkeypatch):
    client = _client()
    monkeypatch.setattr(
        R,
        "search_scienceon",
        lambda **kwargs: (_ for _ in ()).throw(S.ScienceOnRateLimitError(retry_after_seconds=47)),
    )

    response = client.get("/api/scienceon/search?q=토양")

    assert response.status_code == 429
    assert response.headers["Retry-After"] == "47"
    assert response.json()["message"] == S.SCIENCEON_RATE_LIMIT_MESSAGE


def test_scienceon_detail_route_returns_lazy_browse_payload(monkeypatch):
    client = _client()
    detail_id = "0123456789abcdef0123456789abcdef"
    monkeypatch.setattr(
        R,
        "get_scienceon_detail",
        lambda value: {
            "status": "ok",
            "material_type": "article",
            "title": "상세 자료",
            "authors": "",
            "affiliation": "",
            "journal": "",
            "publisher": "",
            "issn": "",
            "isbn": "",
            "volume": "",
            "issue": "",
            "pages": "",
            "published_year": "",
            "published_date": "",
            "doi": "",
            "keywords": "",
            "abstract": "",
            "source_url": "",
            "source_open_url": "",
            "fulltext_url": "",
            "fulltext_open_url": "",
        } if value == detail_id else None,
    )

    response = client.get(f"/api/scienceon/detail/{detail_id}")
    expired = client.get("/api/scienceon/detail/ffffffffffffffffffffffffffffffff")

    assert response.status_code == 200
    assert response.json()["title"] == "상세 자료"
    assert expired.status_code == 404
