"""주소 검색 낱말 다듬기 — 사람들이 흔히 쓰는 시도 줄임말·옛 이름도 지금 법정 시도 이름에 맞게 찾는다.

기상 지역 검색(weather_locations)과 토양·비료 주소 검색(address)이 같이 쓴다. 두 검색 모두 '띄어 쓴 낱말이
주소 안에 모두 들어 있으면 후보'라서, '충남 천안'·'전라남도 나주시'·'강원도 춘천시'·'세종시 조치원읍'처럼
지금 시도 이름(충청남도·전남광주통합특별시·강원특별자치도·세종특별자치시)과 글자가 다르면 하나도 안 나왔다.
낱말마다 원래 글자 또는 지금 시도 이름 중 하나가 들어 있으면 맞는 것으로 본다('대구'는 대구광역시와
강진군 대구면을 둘 다 찾는다). 번지(123, 123-4, 산12번지)는 지역을 고르는 데 쓰지 않으므로 뺀다.
"""
from __future__ import annotations

import re

SIDO_ALIASES: dict[str, str] = {
    "서울": "서울특별시", "서울시": "서울특별시",
    "부산": "부산광역시", "부산시": "부산광역시",
    "대구": "대구광역시", "대구시": "대구광역시",
    "인천": "인천광역시", "인천시": "인천광역시",
    "대전": "대전광역시", "대전시": "대전광역시",
    "울산": "울산광역시", "울산시": "울산광역시",
    "세종": "세종특별자치시", "세종시": "세종특별자치시",
    "광주광역시": "전남광주통합특별시",
    "전남": "전남광주통합특별시", "전라남도": "전남광주통합특별시",
    "전북": "전북특별자치도", "전라북도": "전북특별자치도",
    "강원": "강원특별자치도", "강원도": "강원특별자치도",
    "제주도": "제주특별자치도",
    "경기": "경기도",
    "충북": "충청북도", "충남": "충청남도",
    "경북": "경상북도", "경남": "경상남도",
}

_LOT_NUMBER = re.compile(r"^(산)?\d+(-\d+)?(번지)?$")


def search_tokens(query: str, compact=lambda s: s) -> list[tuple[str, ...]]:
    """검색어 → 낱말별 '이 중 하나가 들어 있으면 됨' 목록. 번지 낱말은 뺀다(모두 번지면 그대로 둔다)."""
    raw = [compact(t) for t in (query or "").split() if compact(t)]
    kept = [t for t in raw if not _LOT_NUMBER.match(t)] or raw
    return [(t, SIDO_ALIASES[t]) if t in SIDO_ALIASES else (t,) for t in kept]


def matches_all(tokens: list[tuple[str, ...]], name: str) -> bool:
    return bool(tokens) and all(any(alt in name for alt in alts) for alts in tokens)
