"""한국어 질문 → 어휘 검색 낱말 배열 (RRF 하이브리드 검색의 어휘 쪽 입력).

Postgres FTS 는 'simple' 사전이라 조사·어미를 못 뗀다. 그래서 낱말마다 흔한 조사·어미를
한 번 떼고(어근 2자 이상 남을 때만) 접두 일치(term:*)로 찾는다 — '진딧물이' → '진딧물'
→ '진딧물', '진딧물을', '진딧물류' 모두 일치. 의문사·상투어는 버린다.
"""

from __future__ import annotations

import re

MAX_TERMS = 12

_JOSA = sorted(
    """이라도 에서는 에게서 으로는 으로도 이라는 이라고 까지는 부터는 처럼 보다는 이나 에서 에게 한테 으로 로는 로도
    까지 부터 마다 조차 이랑 하고 라는 라고 이란 란 은 는 이 가 을 를 에 의 와 과 도 로 만 나 랑 야 께""".split(),
    key=len,
    reverse=True,
)
_ENDINGS = sorted(
    """하려면 으려면 려면 하는데 했는데 해야 하나요 하면 해요 하고 합니다 하기 되나요 되는 되면 됩니다 할까요 하는 한다 했어요 하세요
    인가요 인데 이에요 예요 입니까 일까요 었는데 았는데 는데 었어요 았어요 어요 아요 나요 가요""".split(),
    key=len,
    reverse=True,
)
_STOPWORDS = frozenset(
    """어떻게 어떤 무엇 뭐 뭘 뭔가 왜 언제 어디 얼마나 몇 좀 잘 더 꼭 그냥 이거 그거 저거 이것 그것 혹시 정말 너무 많이
    뭔가요 무엇인가요 있나요 없나요 있어요 없어요 있는 없는 있을까요 하나요 되나요 좋나요 좋을까요 알려줘 알려주세요 알려 주세요 궁금해요 궁금합니다
    방법 경우 때 것 수 등 및 또는 그리고 하는데 했는데 생겼어요 생겼는데 해야 해요 하면 하는 하고 같은 같아요 요즘 지금 우리 저희 제""".split()
)
# 숫자는 붙은 단위까지 한 낱말로 잡아 버린다('2024년에' → 버림, '년에'가 남지 않게).
_TOKEN_RE = re.compile(r"\d+(?:\.\d+)?[가-힣A-Za-z%]*|[가-힣]+|[A-Za-z][A-Za-z0-9]*")
_HANGUL_RE = re.compile(r"[가-힣]")


def _strip_korean(token: str) -> str:
    for ending in _ENDINGS:
        if token.endswith(ending) and len(token) - len(ending) >= 2:
            return token[: -len(ending)]
    for josa in _JOSA:
        if token.endswith(josa) and len(token) - len(josa) >= 2:
            return token[: -len(josa)]
    return token


def lexical_terms(text: str, max_terms: int = MAX_TERMS) -> list[str]:
    """질문에서 어휘 검색 낱말을 순서대로(중복 없이) 뽑는다.

    숫자만인 낱말은 버린다(쪽 번호·연도와 마구 일치). 영문은 소문자로 맞춘다.
    SQL 함수가 `^[0-9A-Za-z가-힣]{2,30}$` 만 받으므로 여기서도 같은 모양만 낸다.
    """
    terms: list[str] = []
    for raw in _TOKEN_RE.findall(text or ""):
        if raw in _STOPWORDS:
            continue
        if _HANGUL_RE.match(raw):
            token = _strip_korean(raw)
            if token in _STOPWORDS:
                continue
        elif raw[0].isdigit():
            continue
        else:
            token = raw.lower()
        if not 2 <= len(token) <= 30:
            continue
        if token not in terms:
            terms.append(token)
        if len(terms) >= max_terms:
            break
    return terms


# 한 글자 작물 — 위 낱말 추출은 2자 미만을 버려 '조 병해충'·'감 탄저병' 질문에서 작물이 어휘 검색에서 빠졌다(10-06 점검).
# 낱말 하나만 접두 일치(조:*)로 넣으면 조사·조건·조절 등과 마구 맞으므로, 문헌에 실제로 쓰이는 조사 붙은 꼴만 넣는다.
# 고른 기준: 운영 코퍼스에서 정확 일치와 접두 일치 수가 거의 같은 꼴(다른 낱말의 앞부분이 아님).
# 뺀 꼴: 파는(판매)·무가(무가온)·조가(조가비)·콩과(콩과식물 전반)·감은/감이(감다·감이 오다).
ONE_CHAR_CROP_FORMS: dict[str, tuple[str, ...]] = {
    "조": ("조는", "조의", "조를", "조와"),
    "감": ("감나무", "단감", "감의", "감을"),
    "파": ("파의", "파를", "파가"),
    "팥": ("팥은", "팥의", "팥을"),
    "무": ("무는", "무의", "무를"),
    "배": ("배나무", "배는", "배의", "배를"),
    "콩": ("콩은", "콩의", "콩을"),
    "밀": ("밀은", "밀의", "밀을"),
    "벼": ("벼는", "벼의", "벼를", "벼가"),
    "귤": ("감귤",),
}
_ONE_CHAR_CROP_RE = re.compile(
    r"(?<![가-힣])(" + "|".join(ONE_CHAR_CROP_FORMS) + r")(?:은|는|이|가|을|를|에|의|도|만|과|와|나무)?(?![가-힣])"
)
# 질문 속 '파는'(판매)·'감은'(감다)·'조가'·'무가' 처럼 동사·다른 낱말과 겹치는 꼴은 작물로 보지 않는다
_AMBIGUOUS_SURFACE = {"파는", "감은", "감이", "조가", "무가", "배가", "밀도", "조도", "배도", "감도", "무도"}


def one_char_crop_forms(text: str) -> list[str]:
    """질문에 홀로 쓰인 한 글자 작물(조·감·파·팥·무·배·콩·밀·벼·귤)이 있으면 문헌에서 찾을 꼴들을 돌려준다."""
    forms: list[str] = []
    for m in _ONE_CHAR_CROP_RE.finditer(text or ""):
        if m.group(0) in _AMBIGUOUS_SURFACE:
            continue
        for form in ONE_CHAR_CROP_FORMS[m.group(1)]:
            if form not in forms:
                forms.append(form)
    return forms


def one_char_crops(text: str) -> list[str]:
    """질문에 홀로 쓰인 한 글자 작물 이름 자체(조·감·배…) — 작물 일치 후보 앞당기기용(동사 꼴은 뺌)."""
    found: list[str] = []
    for m in _ONE_CHAR_CROP_RE.finditer(text or ""):
        if m.group(0) not in _AMBIGUOUS_SURFACE and m.group(1) not in found:
            found.append(m.group(1))
    return found


# 입말 → 문헌 용어 — 농가는 '거름 주는 양'·'심는 시기'라고 묻는데 길잡이·매뉴얼은 '시비량'·'정식'으로 쓴다.
# 입말만으로는 어휘 검색이 해당 장을 못 찾아 리랭크 후보 40에 들지 못했다(10-06 점검: 감귤·잇꽃 거름 질문 근거 0~3점).
# 질문에 입말 꼴이 있을 때만 문헌 용어를 덧붙인다(벡터 쪽 글은 그대로). 접두 일치라 '시비'는 시비량·시비법도 찾는다.
COLLOQUIAL_TERMS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("웃거름", ("추비",)),
    ("밑거름", ("기비",)),
    ("거름", ("시비", "비료")),
    ("옮겨심", ("정식", "이식")),
    ("아주심", ("정식",)),
    ("심는", ("정식", "파종", "재식")),
    ("심기", ("정식", "파종", "재식")),
    ("심을", ("정식", "파종", "재식")),
    ("씨뿌", ("파종",)),
    ("씨앗", ("파종", "종자")),
    ("물주", ("관수",)),
    ("물 주", ("관수",)),
    ("가지치기", ("전정",)),
    ("순지르기", ("적심",)),
    ("열매솎", ("적과",)),
    ("꽃솎", ("적화",)),
    ("풀 관리", ("잡초",)),
    ("김매", ("제초", "잡초")),
)


def colloquial_aliases(text: str) -> list[str]:
    """질문 속 입말(거름·심는·물주기·가지치기…)에 맞는 문헌 용어를 순서대로(중복 없이) 돌려준다."""
    out: list[str] = []
    rest = text or ""
    for surface, terms in COLLOQUIAL_TERMS:
        if surface in rest:
            rest = rest.replace(surface, " ")  # '웃거름'을 '거름'으로 한 번 더 잡지 않게
            for term in terms:
                if term not in out:
                    out.append(term)
    return out
