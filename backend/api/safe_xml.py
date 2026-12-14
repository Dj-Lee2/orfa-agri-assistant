"""외부 API가 보낸 XML을 읽는 공용 도구.

표준 xml.etree 대신 defusedxml로 파싱해 외부 엔티티(XXE)와 XML 폭탄을 막는다.
기존 코드가 `ET.fromstring`, `ET.ParseError`, `ET.Element`를 그대로 쓰도록 같은 이름을 둔다.
"""

from defusedxml.ElementTree import ParseError, fromstring

# defusedxml은 Element 클래스를 내보내지 않으므로 파싱 결과에서 형을 얻는다(타입 표기용).
Element = type(fromstring("<_/>"))

__all__ = ["Element", "ParseError", "fromstring"]
