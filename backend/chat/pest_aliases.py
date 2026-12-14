"""병해충 옛 이름 ↔ 새 이름(표준명) 짝 — 어휘 검색 낱말을 서로 채워 준다.

농촌진흥청 병명 순화(한자어 → 우리말)로 문헌 연대에 따라 같은 병이 두 이름으로 적혀 있다.
예: 사용자는 '적성병'(옛 이름)을 묻는데 최근 매뉴얼은 '붉은별무늬병'으로만 적는다(2026-10-06 실사용 질문 공백).
운영 코퍼스에 두 이름이 실제로 모두 나오는 짝만 넣었다(2026-10-06 집계: 옛 이름 조각 수 / 새 이름 조각 수).
같은 이름이 여러 작물에서 다른 병을 가리킬 수 있는 짝(예: '반점병')은 넣지 않는다.
"""

from __future__ import annotations

# (옛 이름, 새 이름) — 코퍼스 조각 수(옛/새)
PEST_NAME_PAIRS: tuple[tuple[str, str], ...] = (
    ("적성병", "붉은별무늬병"),      # 15 / 51
    ("갈반병", "갈색무늬병"),        # 40 / 84
    ("흑성병", "검은별무늬병"),      # 29 / 101
    ("흑반병", "검은무늬병"),        # 26 / 65
    ("흑점병", "검은점무늬병"),      # 4 / 73
    ("흑부병", "검은썩음병"),        # 10 / 15
    ("흑색썩음병", "검은썩음병"),    # 3 / 15
    ("백분병", "흰가루병"),          # 0 / 672 — 사용자 옛 표현 대비
    ("엽고병", "잎마름병"),          # 49 / 309
    ("근부병", "뿌리썩음병"),        # 26 / 131
    ("위조병", "시들음병"),          # 9 / 245
    ("청고병", "풋마름병"),          # 41 / 118
    ("입고병", "잘록병"),            # 62 / 170
    ("모잘록병", "잘록병"),          # 61 / 170
    ("회색곰팡이병", "잿빛곰팡이병"),  # 5 / 275
    ("흰녹병", "흰녹가루병"),        # 2 / 7
)

_ALIASES: dict[str, tuple[str, ...]] = {}
for _old, _new in PEST_NAME_PAIRS:
    _ALIASES[_old] = tuple(dict.fromkeys(_ALIASES.get(_old, ()) + (_new,)))
    _ALIASES[_new] = tuple(dict.fromkeys(_ALIASES.get(_new, ()) + (_old,)))


def pest_aliases(text: str) -> list[str]:
    """글에 든 병명의 다른 이름들(입력에 이미 있는 이름은 뺀다).

    긴 이름부터 찾고 찾은 자리를 지워 짧은 이름이 그 안에서 다시 잡히지 않게 한다
    ('모잘록병' 안의 '잘록병', '흑색썩음병' 안의 '썩음병' 등).
    """
    rest = text or ""
    present: list[str] = []
    for name in sorted(_ALIASES, key=len, reverse=True):
        if name in rest:
            present.append(name)
            rest = rest.replace(name, " ")
    found: list[str] = []
    for name in present:
        for alias in _ALIASES[name]:
            if alias not in present and alias not in found:
                found.append(alias)
    return found
