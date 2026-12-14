"""
행정구역 주소 데이터 서비스
- 법정동코드 전체자료 txt 파일 기반 (API 의존 없음)
- 서버 시작 시 한 번만 로드하여 메모리에서 조회
"""
from pathlib import Path

from backend.api.region_aliases import matches_all, search_tokens

DATA_PATH = Path(__file__).parent / "data" / "법정동코드.txt"

# 서버 시작 시 한 번만 파싱
_entries: list[dict] = []
_sido_list: list[dict] = []
_sigungu_map: dict[str, list[dict]] = {}
_dong_map: dict[str, list[dict]] = {}
_ri_map: dict[str, list[dict]] = {}
_loaded = False


def _load():
    global _entries, _sido_list, _sigungu_map, _dong_map, _ri_map, _loaded
    if _loaded:
        return
    _loaded = True

    with open(DATA_PATH, encoding="utf-8") as f:
        next(f)  # 헤더 스킵
        for line in f:
            parts = line.strip().split("\t")
            if len(parts) < 3:
                continue
            code, name, status = parts[0], parts[1], parts[2]
            if status != "존재":
                continue
            _entries.append({"code": code, "name": name})

    entry_by_code = {entry["code"]: entry for entry in _entries}

    def child_name(full_name: str, parent_name: str) -> str:
        if full_name == parent_name:
            return full_name
        prefix = f"{parent_name} "
        return full_name[len(prefix):] if full_name.startswith(prefix) else full_name.split()[-1]

    for entry in _entries:
        code, name = entry["code"], entry["name"]
        # 코드 구조: SSGGGUUURRR (시도2 + 시군구3 + 읍면동3 + 리2)
        sido_cd = code[:2]
        sigungu_cd = code[2:5]
        umd_cd = code[5:8]
        ri_cd = code[8:10]
        sido_code = f"{sido_cd}00000000"
        sido_entry = entry_by_code.get(sido_code)
        sido_name = sido_entry["name"] if sido_entry else name.split()[0]

        if sigungu_cd == "000" and umd_cd == "000" and ri_cd == "00":
            _sido_list.append({
                "code": sido_cd,
                "name": name,
                "region_cd": code,
            })
        elif sigungu_cd != "000" and umd_cd == "000" and ri_cd == "00":
            _sigungu_map.setdefault(sido_name, []).append({
                "code": code[:5],
                "name": child_name(name, sido_name),
                "region_cd": code,
                "full_address": name,
            })
        elif umd_cd != "000" and ri_cd == "00":
            sigungu_code = f"{code[:5]}00000"
            parent = entry_by_code.get(sigungu_code) or sido_entry
            parent_name = parent["name"] if parent else " ".join(name.split()[:-1])
            _dong_map.setdefault(parent_name, []).append({
                "code": code,
                "name": child_name(name, parent_name),
                "full_address": name,
            })
        elif ri_cd != "00":
            dong_code = f"{code[:8]}00"
            parent = entry_by_code.get(dong_code)
            parent_name = parent["name"] if parent else " ".join(name.split()[:-1])
            _ri_map.setdefault(parent_name, []).append({
                "code": code,
                "name": child_name(name, parent_name),
                "full_address": name,
            })

    # 법정동 자식이 없는 출장기관·상위 시 헤더(예: 수원시)는 실제 주소 선택지가
    # 아니다. 일반구/실제 시군구만 공개해 빈 다음 단계가 생기지 않게 한다.
    for sido_name, items in _sigungu_map.items():
        _sigungu_map[sido_name] = [item for item in items if _dong_map.get(item["full_address"])]


# ── 시도 ──

def get_sido_list() -> dict:
    _load()
    return {"status": "ok", "items": _sido_list}


# ── 시군구 ──

def get_sigungu_list(sido_name: str) -> dict:
    _load()
    items = _sigungu_map.get(sido_name, [])
    return {"status": "ok", "items": items}


# ── 읍면동 ──

def get_dong_list(address: str) -> dict:
    _load()
    items = _dong_map.get(address, [])
    return {"status": "ok", "items": items}


# ── 리 ──

def get_ri_list(address: str) -> dict:
    _load()
    items = _ri_map.get(address, [])
    return {"status": "ok", "items": items}


# ── 주소 검색 ──

def _is_lookup_leaf(entry: dict) -> bool:
    """토양검정을 바로 조회할 수 있는 단위인지 — 동, 또는 리 아래가 없는 읍·면, 또는 리.

    토양 자료는 리(읍·면 지역)나 동 단위로만 나온다. 시도·시군구나 리가 딸린
    읍·면을 고르면 늘 '자료 없음'이 되므로 검색 후보에서 뺀다.
    """
    code = entry["code"]
    if code[5:8] == "000":
        return False
    if code[8:10] != "00":
        return True
    return not _ri_map.get(entry["name"])


def search_address(keyword: str, leaf_only: bool = False) -> dict:
    _load()
    if not keyword:
        return {"status": "ok", "items": []}

    # 기상 지역 검색과 같은 규칙: 띄어 쓴 낱말이 모두 들어 있으면 후보로 보고
    # ('화성시 서신면'처럼 중간의 구 이름을 빼고 써도 찾는다), 마지막 낱말이
    # 주소 끝(읍·면·동·리 이름)과 맞을수록 앞에 둔다.
    # 시도 줄임말·옛 이름('충남', '전라남도', '강원도', '세종시')도 지금 이름으로 찾고, 번지 낱말은 뺀다
    tokens = search_tokens(keyword)
    if not tokens:
        return {"status": "ok", "query": keyword, "total": 0, "items": []}
    last = tokens[-1][0]
    ranked: list[tuple[int, int, dict]] = []
    for index, entry in enumerate(_entries):
        name = entry["name"]
        if not matches_all(tokens, name):
            continue
        if leaf_only and not _is_lookup_leaf(entry):
            continue
        local = name.rsplit(" ", 1)[-1]
        if local == last:
            score = 0
        elif local.startswith(last):
            score = 1
        elif last in local:
            score = 2
        else:
            score = 3
        ranked.append((score, index, entry))
    ranked.sort(key=lambda row: (row[0], row[1]))
    items = [{"code": entry["code"], "address": entry["name"]} for _, _, entry in ranked[:20]]

    return {"status": "ok", "query": keyword, "total": len(items), "items": items}
