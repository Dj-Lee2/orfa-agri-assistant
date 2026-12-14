"""calendar_engine 순수 파이썬 이식본 ↔ 원본 polars 엔진 골든 대조.

golden_baseline.json 은 인계 패키지에서 원본 farmdurecore(polars 0.18.0)를
sample.csv(2040-2069 시나리오) 기상으로 실구동해 고정한 17작물 산출값이다.
이 테스트는 이식본이 schedules / warnings / events 전 항목에서 원본과
완전히 일치함을 강제한다. sample.csv 는 테스트 픽스처 전용이며 서빙 경로에서
절대 사용하지 않는다(전용 테스트로 가드).
"""

import json
from pathlib import Path

import pytest

from backend.calendar_engine.engine import (
    CropModelByKey,
    CropModels,
    get_default_crop_params,
    load_weather_csv,
)

FIXTURE_DIR = Path(__file__).parent / "fixtures" / "farmdure"
GOLDEN = json.loads((FIXTURE_DIR / "golden_baseline.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def sample_weather():
    return load_weather_csv(FIXTURE_DIR / "sample.csv")


def run_crop(crop_key: str, sample_weather):
    model_cls = CropModelByKey[crop_key]
    params = get_default_crop_params(crop_key)
    model = model_cls()
    model.set_parameters(params)
    model.set_weather_data(sample_weather)
    model.set_start_doy(params["start_doy"])
    return model


def normalize(items):
    # 원본 verify.py 와 동일하게 JSON 직렬화 왕복으로 형 정규화
    return json.loads(json.dumps(items, ensure_ascii=False))


def test_golden_covers_all_17_crops():
    assert sorted(GOLDEN.keys()) == sorted(m.key for m in CropModels)
    assert len(CropModels) == 17


@pytest.mark.parametrize("crop_key", sorted(GOLDEN.keys()))
def test_engine_matches_golden(crop_key, sample_weather):
    golden = GOLDEN[crop_key]
    model = run_crop(crop_key, sample_weather)

    assert model.start_doy == golden["start_doy"], "start_doy 불일치"
    assert normalize(model.schedules) == golden["schedules"], "schedules 불일치"
    assert normalize(model.events) == golden["events"], "events 불일치"
    assert normalize(model.warnings) == golden["warnings"], "warnings 불일치"


RICE_KEYS = ["earlyMatureRice", "middleMatureRice", "middleLateMatureRice"]

# HANDOFF §2.6: 벼 9단계 수심(cm). 조생종만 이앙전 물대기가 8cm.
EXPECTED_STAGE_DEPTHS = {
    "earlyMatureRice": {
        "이앙전 물대기": 8,
        "이앙기": 2,
        "활착기": 6,
        "분얼성기": 6,
        "중간물떼기": 0,
        "배동받이때(유수형성기)": 8,
        "출수기": 8,
        "등숙기": 8,
        "완전물떼기": 0,
    },
    "middleMatureRice": {
        "이앙전 물대기": 6,
        "이앙기": 2.5,
        "활착기": 6,
        "분얼성기": 6,
        "중간물떼기": 0,
        "배동받이때(유수형성기)": 8,
        "출수기": 8,
        "등숙기": 8,
        "완전물떼기": 0,
    },
    "middleLateMatureRice": {
        "이앙전 물대기": 6,
        "이앙기": 2.5,
        "활착기": 6,
        "분얼성기": 6,
        "중간물떼기": 0,
        "배동받이때(유수형성기)": 8,
        "출수기": 8,
        "등숙기": 8,
        "완전물떼기": 0,
    },
}


@pytest.mark.parametrize("crop_key", RICE_KEYS)
def test_rice_water_level_has_name_and_expected_depths(crop_key, sample_weather):
    """HANDOFF §4 체크리스트: 벼 3종 water_level 산출 + 'name' 키 포함 확인."""
    model = run_crop(crop_key, sample_weather)
    water = model.water_level

    assert water, "벼 water_level 이 비어 있음"
    for entry in water:
        assert set(entry.keys()) == {"doy", "waterLevel", "name"}

    # doy 오름차순 정렬 보장 (원본 sorted_ret 동작)
    doys = [entry["doy"] for entry in water]
    assert doys == sorted(doys)

    # 9단계 전부 등장 + 단계별 수심 일치
    by_name = {}
    for entry in water:
        by_name.setdefault(entry["name"], set()).add(entry["waterLevel"])
    expected = EXPECTED_STAGE_DEPTHS[crop_key]
    assert set(by_name.keys()) == set(expected.keys())
    for name, depth in expected.items():
        assert by_name[name] == {depth}, f"{name} 수심 불일치: {by_name[name]}"


@pytest.mark.parametrize("crop_key", [k for k in GOLDEN if k not in RICE_KEYS])
def test_non_rice_water_level_empty(crop_key, sample_weather):
    model = run_crop(crop_key, sample_weather)
    assert model.water_level == []
