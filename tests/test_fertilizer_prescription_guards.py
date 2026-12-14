"""비료처방 데이터 품질 가드 (2026-07-22 API 감사 F1/F2).

실증 배경: 흙토람 작물코드 개편으로 구 crop_Code=01005(구 표 '콩')가 원천에서
'노니' 0.0kg 처방(정상코드 200)으로 반환됐다. 잘못된 작물 처방과 0kg 처방서가
농가에 노출되지 않도록 차단한다. V2 전환(2026-07-23) 후에도 같은 가드를
V2 응답 구조(필드명 동일)에 그대로 적용한다 — 코드는 현행 표(콩=00003) 기준.
"""
import pytest

from backend.api import fertilizer as F


class _FakeResponse:
    def __init__(self, text: str):
        self.text = text

    def raise_for_status(self):
        return None


def _xml(crop_nm: str, n: str = "9.5") -> str:
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<response><body><result_Code>200</result_Code><result_Msg>OK</result_Msg>
<items><item>
<pnu_Code>4617043038103360001</pnu_Code><addr>전남 나주시</addr>
<crop_Code>00003</crop_Code><crop_Nm>{crop_nm}</crop_Nm>
<pre_Fert_N>{n}</pre_Fert_N><pre_Fert_P>4.5</pre_Fert_P><pre_Fert_K>5.7</pre_Fert_K>
<post_Fert_N>3.0</post_Fert_N><post_Fert_P>0.0</post_Fert_P><post_Fert_K>2.0</post_Fert_K>
<pre_Compost_Cattl>1200</pre_Compost_Cattl><pre_Compost_Pig>900</pre_Compost_Pig>
<pre_Compost_Chick>700</pre_Compost_Chick><pre_Compost_Mix>1000</pre_Compost_Mix>
</item></items></body></response>"""


def _zero_xml(crop_nm: str) -> str:
    xml = _xml(crop_nm)
    for tag in ("pre_Fert_N", "pre_Fert_P", "pre_Fert_K", "post_Fert_N", "post_Fert_P", "post_Fert_K"):
        import re
        xml = re.sub(f"<{tag}>[^<]*</{tag}>", f"<{tag}>0.0</{tag}>", xml)
    return xml


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "test-key")
    F.fertilizer_cache.clear()
    yield
    F.fertilizer_cache.clear()


PNU = "4617043038103360001"


def _call(monkeypatch, xml: str):
    monkeypatch.setattr(F, "get_with_retries", lambda *a, **k: _FakeResponse(xml))
    return F.get_fertilizer_prescription(PNU, "00003")


def test_crop_name_mismatch_is_blocked(monkeypatch):
    # 로컬 표 00003='콩' vs 원천 '노니' → 노출 차단 (F1 실증 재현 케이스)
    result = _call(monkeypatch, _xml("노니"))
    assert result["status"] == "unsupported"
    assert result["code"] == "crop_name_mismatch"
    assert "노니" in result["message"]
    assert result["item"] is None


def test_paren_and_space_variants_still_match(monkeypatch):
    # '콩(일반)' 같은 괄호·공백 표기 차이는 정상 처방으로 인정
    result = _call(monkeypatch, _xml("콩 (일반)"))
    assert result["status"] == "ok"
    assert result["item"]["crop_name"].startswith("콩")


def test_all_zero_prescription_is_reported_as_no_data(monkeypatch):
    result = _call(monkeypatch, _zero_xml("콩"))
    assert result["status"] == "unsupported"
    assert result["code"] == "all_zero_prescription"
    assert result["item"] is None


def test_partial_zero_is_normal(monkeypatch):
    # 일부 항목 0.0은 정상 (post_Fert_P=0.0 포함 픽스처)
    result = _call(monkeypatch, _xml("콩"))
    assert result["status"] == "ok"
    assert result["item"]["pre_n"] == "9.5"
