"""문헌 구분: 유기농업 매뉴얼(organic) / 일반 재배기술 자료(general, 관행 농법 포함).

2026-10 보강으로 농촌진흥청 「농업기술길잡이」 등 관행 재배 자료가 문헌 검색에 함께
들어왔다. 작물 생리·재배 시기·품종·증상 진단에는 쓸모가 있지만, 그 안의 합성농약·
화학비료 처방을 유기 재배 방법처럼 권하면 안 된다. 문헌마다 구분을 붙여
리랭커·답변 생성·사이트 안내 목록이 같은 기준을 쓰게 한다.

판정 순서: 명시 목록(_OVERRIDES) → 농업기술길잡이(유기 주제 몇 권 제외) → 제목 낱말.
새 문헌을 넣을 때 제목만으로 애매하면 _OVERRIDES에 적는다.
"""

from __future__ import annotations

import re
from typing import Literal

DocKind = Literal["organic", "general"]

ORGANIC: DocKind = "organic"
GENERAL: DocKind = "general"

KIND_LABELS: dict[DocKind, str] = {
    ORGANIC: "유기농업 매뉴얼",
    GENERAL: "일반 재배기술 자료(관행 농법 포함)",
}

# 제목 낱말만으로는 틀리게 갈리는 문헌.
_OVERRIDES: dict[str, DocKind] = {
    # '유기농약'이 든 제목이지만 잔류 농약 정화 기술 연구서.
    "재배지의 난분해성 잔류유기농약에 대한 생물학적 복원기술 개발 및 실용화_2007.PDF": GENERAL,
    # '자원절감'이 든 제목이지만 양액 수경재배 매뉴얼.
    "(환경보전과 자원절감이 가능한) 순환식 수경재배 매뉴얼;딸기,토마토,파프리카,멜론_2023.PDF": GENERAL,
}

# 농업기술길잡이 중 유기·친환경 재배의 핵심 주제인 권.
_ORGANIC_GUIDE_TOPICS = ("퇴비제조와 이용", "헤어리베치")

_ORGANIC_TITLE = re.compile(
    r"유기(?!농약)|친환경|천적|녹비|헤어리베치|퇴비|액비|가축분뇨|자재|전통농업|동반식물|"
    r"미생물|클로렐라|바닷물|텃밭|PLS|천연 작물 보호|생태|양분|종자소독|절감대책"
)


def doc_kind(source_title: str | None) -> DocKind:
    title = (source_title or "").strip()
    if title in _OVERRIDES:
        return _OVERRIDES[title]
    if title.startswith("농업기술길잡이"):
        return ORGANIC if any(topic in title for topic in _ORGANIC_GUIDE_TOPICS) else GENERAL
    return ORGANIC if _ORGANIC_TITLE.search(title) else GENERAL


def chunk_doc_kind(chunk: dict) -> DocKind:
    return doc_kind(str(chunk.get("source_title") or chunk.get("title") or chunk.get("filename") or ""))
