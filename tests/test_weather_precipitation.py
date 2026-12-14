import json

from fastapi.encoders import jsonable_encoder
from starlette.responses import JSONResponse

from backend.api import weather


def test_precipitation_parser_keeps_exact_zero_and_exact_amounts():
    dry = weather.parse_precipitation("강수없음")
    assert dry == {
        "label": "강수없음",
        "value_mm": 0.0,
        "lower_bound_mm": 0.0,
        "upper_bound_mm": 0.0,
        "qualifier": "none",
        "is_missing": False,
    }

    exact = weather.parse_precipitation("3.0mm")
    assert exact["value_mm"] == 3.0
    assert exact["lower_bound_mm"] == 3.0
    assert exact["upper_bound_mm"] == 3.0
    assert exact["qualifier"] == "exact"
    assert exact["is_missing"] is False

    for numeric in (1e-7, 1e-12, 5e-324, 0.000000123456, 2**53 - 1):
        parsed_numeric = weather.parse_precipitation(numeric)
        assert parsed_numeric["value_mm"] == numeric
        assert parsed_numeric["lower_bound_mm"] == numeric
        assert parsed_numeric["upper_bound_mm"] == numeric
        assert parsed_numeric["qualifier"] == "exact"
        assert parsed_numeric["is_missing"] is False

    for invalid_numeric in (True, False, float("nan"), float("inf"), -1.0, 2**53, 1e20, 10**1000):
        parsed_invalid = weather.parse_precipitation(invalid_numeric)
        assert parsed_invalid["value_mm"] is None
        assert parsed_invalid["lower_bound_mm"] is None
        assert parsed_invalid["upper_bound_mm"] is None
        assert parsed_invalid["qualifier"] == "invalid"
        assert parsed_invalid["is_missing"] is True


def test_precipitation_parser_preserves_less_than_range_and_at_least():
    less_than = weather.parse_precipitation("1.0mm 미만")
    assert less_than["label"] == "1.0mm 미만"
    assert less_than["value_mm"] is None
    assert less_than["lower_bound_mm"] == 0.0
    assert less_than["upper_bound_mm"] == 1.0
    assert less_than["qualifier"] == "less_than"
    assert less_than["is_missing"] is False

    ranged = weather.parse_precipitation("30.0~50.0mm")
    assert ranged["label"] == "30.0~50.0mm"
    assert ranged["value_mm"] is None
    assert ranged["lower_bound_mm"] == 30.0
    assert ranged["upper_bound_mm"] == 50.0
    assert ranged["qualifier"] == "range"
    assert ranged["is_missing"] is False

    at_least = weather.parse_precipitation("50.0mm 이상")
    assert at_least["label"] == "50.0mm 이상"
    assert at_least["value_mm"] is None
    assert at_least["lower_bound_mm"] == 50.0
    assert at_least["upper_bound_mm"] is None
    assert at_least["qualifier"] == "at_least"
    assert at_least["is_missing"] is False


def test_precipitation_parser_never_turns_missing_or_invalid_into_zero():
    missing = weather.parse_precipitation(None)
    assert missing["value_mm"] is None
    assert missing["qualifier"] == "missing"
    assert missing["is_missing"] is True

    unavailable = weather.parse_precipitation("자료 없음")
    assert unavailable["value_mm"] is None
    assert unavailable["qualifier"] == "missing"
    assert unavailable["is_missing"] is True

    numeric_zero = weather.parse_precipitation("0mm")
    assert numeric_zero["value_mm"] == 0.0
    assert numeric_zero["qualifier"] == "none"
    assert numeric_zero["is_missing"] is False

    assert weather.parse_precipitation(-0.0) == {
        "label": "0mm",
        "value_mm": 0.0,
        "lower_bound_mm": 0.0,
        "upper_bound_mm": 0.0,
        "qualifier": "none",
        "is_missing": False,
    }
    huge_integer = weather.parse_precipitation(10**5000)
    assert huge_integer["label"] == "숫자 범위 초과"
    assert huge_integer["qualifier"] == "invalid"
    assert huge_integer["is_missing"] is True

    invalid = weather.parse_precipitation("확인 필요")
    assert invalid["value_mm"] is None
    assert invalid["qualifier"] == "invalid"
    assert invalid["is_missing"] is True

    oversized = "9" * 1000
    for raw in (
        f"{oversized}mm",
        f"{oversized}mm 미만",
        f"{oversized}~{oversized}mm",
        f"{oversized}mm 이상",
    ):
        non_finite = weather.parse_precipitation(raw)
        assert non_finite["value_mm"] is None
        assert non_finite["lower_bound_mm"] is None
        assert non_finite["upper_bound_mm"] is None
        assert non_finite["qualifier"] == "invalid"
        assert non_finite["is_missing"] is True

    positive_underflow = weather.parse_precipitation(f"0.{'0' * 400}1mm")
    assert positive_underflow["value_mm"] is None
    assert positive_underflow["qualifier"] == "invalid"
    assert positive_underflow["is_missing"] is True

    reversed_ranges = (
        weather.parse_precipitation("0.50000000000000004~0.5mm"),
        weather._sanitize_precipitation_measurement({
            "label": "0.50000000000000004~0.5mm",
            "value_mm": None,
            "lower_bound_mm": 0.5,
            "upper_bound_mm": 0.5,
            "qualifier": "range",
            "is_missing": False,
        }),
    )
    for reversed_range in reversed_ranges:
        assert reversed_range["value_mm"] is None
        assert reversed_range["lower_bound_mm"] is None
        assert reversed_range["upper_bound_mm"] is None
        assert reversed_range["qualifier"] == "invalid"
        assert reversed_range["is_missing"] is True

    reversed_aggregate = weather.aggregate_precipitation(list(reversed_ranges))
    assert reversed_aggregate["value_mm"] is None
    assert reversed_aggregate["lower_bound_mm"] is None
    assert reversed_aggregate["upper_bound_mm"] is None
    assert reversed_aggregate["qualifier"] == "missing"
    assert reversed_aggregate["is_missing"] is True


def test_precipitation_aggregate_sums_only_fully_exact_values():
    exact = weather.aggregate_precipitation(
        [weather.parse_precipitation("강수없음"), weather.parse_precipitation("3.0mm")]
    )
    assert exact["value_mm"] == 3.0
    assert exact["qualifier"] == "exact"
    assert exact["label"] == "3mm"

    tiny_exact = weather.aggregate_precipitation(
        [weather.parse_precipitation("0.04mm"), weather.parse_precipitation("0.04mm")]
    )
    assert tiny_exact["value_mm"] == 0.08
    assert tiny_exact["lower_bound_mm"] == 0.08
    assert tiny_exact["upper_bound_mm"] == 0.08
    assert tiny_exact["qualifier"] == "exact"
    assert tiny_exact["label"] == "0.08mm"

    decimal_exact = weather.aggregate_precipitation(
        [weather.parse_precipitation("0.1mm"), weather.parse_precipitation("0.2mm")]
    )
    assert decimal_exact["value_mm"] == 0.3
    assert decimal_exact["label"] == "0.3mm"

    microscopic_exact = weather.aggregate_precipitation(
        [weather.parse_precipitation("0.000000123456mm")]
    )
    assert microscopic_exact["value_mm"] == 0.000000123456
    assert microscopic_exact["label"] == "0.000000123456mm"

    precise_range = weather.aggregate_precipitation(
        [weather.parse_precipitation("0.123456789~0.234567891mm")]
    )
    assert precise_range["lower_bound_mm"] == 0.123456789
    assert precise_range["upper_bound_mm"] == 0.234567891
    assert precise_range["label"] == "0.123456789~0.234567891mm"

    bounded = weather.aggregate_precipitation(
        [weather.parse_precipitation("3.0mm"), weather.parse_precipitation("30.0~50.0mm")]
    )
    assert bounded["value_mm"] is None
    assert bounded["lower_bound_mm"] == 33.0
    assert bounded["upper_bound_mm"] == 53.0
    assert bounded["qualifier"] == "range"

    incomplete = weather.aggregate_precipitation(
        [weather.parse_precipitation("3.0mm"), weather.parse_precipitation("자료 없음")]
    )
    assert incomplete["value_mm"] is None
    assert incomplete["lower_bound_mm"] == 3.0
    assert incomplete["upper_bound_mm"] is None
    assert incomplete["qualifier"] == "missing"
    assert incomplete["is_missing"] is True
    assert incomplete["label"] == "최소 3mm 확인 · 일부 자료 없음"

    nested_incomplete = weather.aggregate_precipitation(
        [incomplete, weather.parse_precipitation("강수없음")]
    )
    assert nested_incomplete["value_mm"] is None
    assert nested_incomplete["lower_bound_mm"] == 3.0
    assert nested_incomplete["upper_bound_mm"] is None
    assert nested_incomplete["qualifier"] == "missing"
    assert nested_incomplete["is_missing"] is True
    assert nested_incomplete["label"] == "최소 3mm 확인 · 일부 자료 없음"

    fully_missing = weather.aggregate_precipitation(
        [weather.parse_precipitation("자료 없음"), weather.parse_precipitation(None)]
    )
    assert fully_missing["lower_bound_mm"] is None
    assert fully_missing["upper_bound_mm"] is None
    assert fully_missing["label"] == "자료 없음"

    partial_cases = [
        ("강수없음", 0.0, "일부 자료 없음"),
        ("0.04mm", 0.04, "최소 0.04mm 확인 · 일부 자료 없음"),
        ("1.0mm 미만", 0.0, "일부 자료 없음"),
        ("30.0~50.0mm", 30.0, "최소 30mm 확인 · 일부 자료 없음"),
        ("50.0mm 이상", 50.0, "최소 50mm 확인 · 일부 자료 없음"),
    ]
    for known_value, expected_lower, expected_label in partial_cases:
        partial = weather.aggregate_precipitation(
            [weather.parse_precipitation(known_value), weather.parse_precipitation("자료 없음")]
        )
        assert partial["value_mm"] is None
        assert partial["lower_bound_mm"] == expected_lower
        assert partial["upper_bound_mm"] is None
        assert partial["qualifier"] == "missing"
        assert partial["is_missing"] is True
        assert partial["label"] == expected_label

    precise_sum = weather.aggregate_precipitation(
        [
            weather.parse_precipitation("0.04mm"),
            weather.parse_precipitation("0.04mm"),
            weather.parse_precipitation("자료 없음"),
        ]
    )
    assert precise_sum["lower_bound_mm"] == 0.08
    assert precise_sum["label"] == "최소 0.08mm 확인 · 일부 자료 없음"


def test_precipitation_aggregate_keeps_boundary_lower_composable():
    measurements = [
        weather.parse_precipitation("0.499999999999mm"),
        weather.parse_precipitation("0.0000000000004mm"),
        weather.parse_precipitation("자료 없음"),
        weather.parse_precipitation("0.0000000000012mm"),
    ]

    flat = weather.aggregate_precipitation(measurements)
    nested = weather.aggregate_precipitation(
        [weather.aggregate_precipitation(measurements[:2]), *measurements[2:]]
    )

    assert flat["lower_bound_mm"] == nested["lower_bound_mm"]
    assert flat["label"] == nested["label"]
    assert flat["lower_bound_mm"] > 0.5

    stress = [
        weather.parse_precipitation(value)
        for value in [
            "0.3mm",
            "99999999999.4mm",
            "99999999999.4mm",
            "0.000000123456mm",
            "자료 없음",
            "99999999999.4mm",
            "자료 없음",
            "50mm 이상",
        ]
    ]
    stress_flat = weather.aggregate_precipitation(stress)
    stress_nested = weather.aggregate_precipitation(
        [weather.aggregate_precipitation(stress[:4]), *stress[4:]]
    )
    assert stress_flat == stress_nested
    assert stress_flat["lower_bound_mm"] == 300000000048.500000123456

    public_keys = {
        "label",
        "value_mm",
        "lower_bound_mm",
        "upper_bound_mm",
        "qualifier",
        "is_missing",
    }
    assert set(flat) == public_keys
    assert jsonable_encoder(flat) == dict(flat)
    assert json.loads(bytes(JSONResponse(flat).body)) == dict(flat)

    serialized_boundary = [
        weather.parse_precipitation("1.8945903005591132mm"),
        weather.parse_precipitation("2.4595495194885393mm"),
        weather.parse_precipitation("0.6458601799523482mm"),
    ]
    serialized_flat = weather.aggregate_precipitation(serialized_boundary)
    serialized_intermediate = weather.aggregate_precipitation(serialized_boundary[:2])
    serialized_intermediate = json.loads(bytes(JSONResponse(serialized_intermediate).body))
    serialized_nested = weather.aggregate_precipitation(
        [serialized_intermediate, serialized_boundary[2]]
    )
    assert serialized_nested == serialized_flat
    assert (serialized_nested["lower_bound_mm"] > 5) is (
        serialized_flat["lower_bound_mm"] > 5
    )


def test_precipitation_aggregate_outputs_remain_parseable_after_decimal_carry():
    atom = "900719925474099." + ("0" * 496) + "1"
    assert sum(character.isdigit() for character in atom) == 512

    cases = {
        "exact": f"{atom}mm",
        "less_than": f"{atom}mm 미만",
        "range": f"0~{atom}mm",
        "at_least": f"{atom}mm 이상",
    }
    for expected_qualifier, raw in cases.items():
        parsed = weather.parse_precipitation(raw)
        assert parsed["qualifier"] == expected_qualifier

        aggregated = weather.aggregate_precipitation([parsed, parsed])
        assert aggregated["qualifier"] == expected_qualifier
        assert sum(character.isdigit() for character in aggregated["label"]) > 512

        roundtripped = weather.aggregate_precipitation([
            json.loads(json.dumps(aggregated, ensure_ascii=False))
        ])
        assert roundtripped == aggregated

    max_structured_label = f"9007199254740990.{'0' * 1023}1mm"
    max_structured = weather._sanitize_precipitation_measurement({
        "label": max_structured_label,
        "value_mm": 9007199254740990.0,
        "lower_bound_mm": 9007199254740990.0,
        "upper_bound_mm": 9007199254740990.0,
        "qualifier": "exact",
        "is_missing": False,
    })
    assert max_structured["qualifier"] == "exact"
    assert weather.aggregate_precipitation([max_structured]) == max_structured

    too_wide_structured = weather._sanitize_precipitation_measurement({
        **max_structured,
        "label": f"0{max_structured_label}",
    })
    assert too_wide_structured["qualifier"] == "invalid"
    assert too_wide_structured["is_missing"] is True


def test_precipitation_aggregate_rejects_malformed_structured_measurements():
    for value in (float("nan"), float("inf"), float("-inf"), True, "7"):
        result = weather.aggregate_precipitation(
            [{
                "label": "bad",
                "value_mm": value,
                "lower_bound_mm": value,
                "upper_bound_mm": value,
                "qualifier": "exact",
                "is_missing": False,
            }]
        )
        assert result == {
            "label": "자료 없음",
            "value_mm": None,
            "lower_bound_mm": None,
            "upper_bound_mm": None,
            "qualifier": "missing",
            "is_missing": True,
        }

    invalid_flag = weather.aggregate_precipitation(
        [{
            "label": "bad flag",
            "value_mm": 7.0,
            "lower_bound_mm": 7.0,
            "upper_bound_mm": 7.0,
            "qualifier": "exact",
            "is_missing": "false",
        }]
    )
    assert invalid_flag["value_mm"] is None
    assert invalid_flag["lower_bound_mm"] is None
    assert invalid_flag["upper_bound_mm"] is None
    assert invalid_flag["qualifier"] == "missing"
    assert invalid_flag["is_missing"] is True

    missing_qualifier = weather.aggregate_precipitation(
        [{
            "label": "최소 8mm 확인 · 일부 자료 없음",
            "value_mm": None,
            "lower_bound_mm": 8.0,
            "upper_bound_mm": None,
            "is_missing": True,
        }]
    )
    assert missing_qualifier["value_mm"] is None
    assert missing_qualifier["lower_bound_mm"] == 8.0
    assert missing_qualifier["upper_bound_mm"] is None
    assert missing_qualifier["qualifier"] == "missing"
    assert missing_qualifier["is_missing"] is True

    partial = weather.aggregate_precipitation(
        [{
            "label": "최소 8mm 확인 · 일부 자료 없음",
            "value_mm": float("nan"),
            "lower_bound_mm": 8.0,
            "upper_bound_mm": float("inf"),
            "qualifier": "missing",
            "is_missing": True,
        }]
    )
    assert partial["value_mm"] is None
    assert partial["lower_bound_mm"] == 8.0
    assert partial["upper_bound_mm"] is None
    assert partial["qualifier"] == "missing"
    assert partial["is_missing"] is True

    for spoofed in (
        {
            "label": "100000000000000000001mm",
            "value_mm": 1e20,
            "lower_bound_mm": 1e20,
            "upper_bound_mm": 1e20,
            "qualifier": "exact",
            "is_missing": False,
        },
        {
            "label": "9007199254740993mm",
            "value_mm": float(2**53),
            "lower_bound_mm": float(2**53),
            "upper_bound_mm": float(2**53),
            "qualifier": "exact",
            "is_missing": False,
        },
        {
            "label": "9007199254740991.00000000000000004mm",
            "value_mm": float((2**53) - 1),
            "lower_bound_mm": float((2**53) - 1),
            "upper_bound_mm": float((2**53) - 1),
            "qualifier": "exact",
            "is_missing": False,
        },
        {
            "label": "bad exact label",
            "value_mm": 7.0,
            "lower_bound_mm": 7.0,
            "upper_bound_mm": 7.0,
            "qualifier": "exact",
            "is_missing": False,
        },
    ):
        sanitized_spoof = weather._sanitize_precipitation_measurement(spoofed)
        assert sanitized_spoof["qualifier"] == "invalid"
        assert sanitized_spoof["is_missing"] is True
        assert weather.aggregate_precipitation([spoofed])["qualifier"] == "missing"

    max_safe = str(2**53 - 1)
    max_safe_exact = weather.parse_precipitation(f"{max_safe}mm")
    assert max_safe_exact["qualifier"] == "exact"
    unsafe_text = weather.parse_precipitation(f"{2**53}mm")
    assert unsafe_text["qualifier"] == "invalid"
    unsafe_alias = weather.parse_precipitation(f"{max_safe}.00000000000000004mm")
    assert unsafe_alias["qualifier"] == "invalid"

    over_domain_flat = weather.aggregate_precipitation([
        max_safe_exact,
        weather.parse_precipitation("1mm"),
    ])
    over_domain_nested = weather.aggregate_precipitation([
        weather.aggregate_precipitation([max_safe_exact]),
        weather.parse_precipitation("1mm"),
    ])
    expected_overflow = {
        "label": "강수량 집계 범위 초과",
        "value_mm": None,
        "lower_bound_mm": None,
        "upper_bound_mm": None,
        "qualifier": "missing",
        "is_missing": True,
    }
    assert over_domain_flat == expected_overflow
    assert over_domain_nested == expected_overflow

    overflow_inputs = [
        max_safe_exact,
        weather.parse_precipitation("0.08mm"),
        weather.parse_precipitation("자료 없음"),
    ]
    overflow_flat = weather.aggregate_precipitation(overflow_inputs)
    overflow_left = weather.aggregate_precipitation([
        weather.aggregate_precipitation(overflow_inputs[:2]),
        overflow_inputs[2],
    ])
    overflow_right = weather.aggregate_precipitation([
        overflow_inputs[0],
        weather.aggregate_precipitation(overflow_inputs[1:]),
    ])
    overflow_serialized = json.loads(bytes(JSONResponse(overflow_left).body))
    overflow_roundtrip = weather.aggregate_precipitation([
        overflow_serialized,
        weather.parse_precipitation("0.04mm"),
    ])
    assert overflow_flat == expected_overflow
    assert overflow_left == expected_overflow
    assert overflow_right == expected_overflow
    assert overflow_roundtrip == expected_overflow

    forged_overflow = {
        **expected_overflow,
        "extra": "forged",
    }
    assert weather.aggregate_precipitation([
        forged_overflow,
        weather.parse_precipitation("0.08mm"),
    ]) == {
        "label": "최소 0.08mm 확인 · 일부 자료 없음",
        "value_mm": None,
        "lower_bound_mm": 0.08,
        "upper_bound_mm": None,
        "qualifier": "missing",
        "is_missing": True,
    }

    bounded_safe_cap_overflow = weather.aggregate_precipitation([
        weather.parse_precipitation(f"1~{max_safe}mm"),
        weather.parse_precipitation("1~1mm"),
    ])
    expected_upper_overflow = {
        "label": "강수량 집계 상한 범위 초과 · 최소 2mm 확인",
        "value_mm": None,
        "lower_bound_mm": None,
        "upper_bound_mm": None,
        "qualifier": "missing",
        "is_missing": True,
    }
    assert bounded_safe_cap_overflow == expected_upper_overflow

    unbounded = weather.parse_precipitation("6mm 이상")
    missing = weather.parse_precipitation("자료 없음")
    flat_unbounded = weather.aggregate_precipitation([
        weather.parse_precipitation(f"1~{max_safe}mm"),
        weather.parse_precipitation("1~1mm"),
        unbounded,
    ])
    grouped_unbounded = weather.aggregate_precipitation([bounded_safe_cap_overflow, unbounded])
    assert grouped_unbounded == flat_unbounded == {
        "label": "8mm 이상",
        "value_mm": None,
        "lower_bound_mm": 8.0,
        "upper_bound_mm": None,
        "qualifier": "at_least",
        "is_missing": False,
    }
    flat_missing = weather.aggregate_precipitation([
        weather.parse_precipitation(f"1~{max_safe}mm"),
        weather.parse_precipitation("1~1mm"),
        missing,
    ])
    grouped_missing = weather.aggregate_precipitation([bounded_safe_cap_overflow, missing])
    assert grouped_missing == flat_missing == {
        "label": "최소 2mm 확인 · 일부 자료 없음",
        "value_mm": None,
        "lower_bound_mm": 2.0,
        "upper_bound_mm": None,
        "qualifier": "missing",
        "is_missing": True,
    }
    upper_overflow_roundtrip = json.loads(bytes(JSONResponse(bounded_safe_cap_overflow).body))
    assert weather.aggregate_precipitation([upper_overflow_roundtrip, unbounded]) == flat_unbounded

    for injected in (
        weather.parse_precipitation("강수량 집계 범위 초과"),
        weather.parse_precipitation("강수량 집계 상한 범위 초과 · 최소 2mm 확인"),
    ):
        assert weather.aggregate_precipitation([injected]) == {
            "label": "자료 없음",
            "value_mm": None,
            "lower_bound_mm": None,
            "upper_bound_mm": None,
            "qualifier": "missing",
            "is_missing": True,
        }

    non_string_label = weather._sanitize_precipitation_measurement({
        "label": 7,
        "value_mm": 7.0,
        "lower_bound_mm": 7.0,
        "upper_bound_mm": 7.0,
        "qualifier": "exact",
        "is_missing": False,
    })
    assert non_string_label["label"] == ""
    assert non_string_label["qualifier"] == "invalid"
    assert non_string_label["is_missing"] is True

    malformed_sentinel = weather.aggregate_precipitation([{
        "label": "강수량 집계 범위 초과",
        "value_mm": 0.0,
        "lower_bound_mm": 0.0,
        "upper_bound_mm": 0.0,
        "qualifier": "missing",
        "is_missing": True,
    }])
    assert malformed_sentinel == {
        "label": "일부 자료 없음",
        "value_mm": None,
        "lower_bound_mm": 0.0,
        "upper_bound_mm": None,
        "qualifier": "missing",
        "is_missing": True,
    }

    huge = "1" + "0" * 308
    tiny = "0." + "0" * 323 + "5"
    huge_exact = weather.parse_precipitation(f"{huge}mm")
    tiny_exact = weather.parse_precipitation(f"{tiny}mm")
    huge_flat = weather.aggregate_precipitation([huge_exact, tiny_exact])
    huge_nested = weather.aggregate_precipitation([
        weather.aggregate_precipitation([huge_exact]),
        tiny_exact,
    ])
    assert huge_flat == huge_nested
    assert huge_flat["value_mm"] is None
    assert huge_flat["lower_bound_mm"] == 5e-324
    assert huge_flat["upper_bound_mm"] is None
    assert huge_flat["qualifier"] == "missing"
    assert huge_flat["is_missing"] is True

    overflowing = weather.aggregate_precipitation(
        [weather.parse_precipitation("1" + "0" * 308 + "mm")] * 2
    )
    assert overflowing["value_mm"] is None
    assert overflowing["lower_bound_mm"] is None
    assert overflowing["upper_bound_mm"] is None
    assert overflowing["qualifier"] == "missing"
    assert overflowing["is_missing"] is True

    huge = "1" + "0" * 308
    for bounded_inputs in (
        [weather.parse_precipitation(f"1~{huge}mm")] * 2,
        [weather.parse_precipitation(f"{huge}mm 미만")] * 2,
    ):
        bounded_overflow = weather.aggregate_precipitation(bounded_inputs)
        assert bounded_overflow == {
            "label": "자료 없음",
            "value_mm": None,
            "lower_bound_mm": None,
            "upper_bound_mm": None,
            "qualifier": "missing",
            "is_missing": True,
        }


def _daily_items(pcp_values: list[tuple[str, str]]) -> list[dict]:
    items: list[dict] = []
    for time, value in pcp_values:
        items.extend(
            [
                {"category": "TMP", "fcstDate": "20260814", "fcstTime": time, "fcstValue": "31"},
                {"category": "POP", "fcstDate": "20260814", "fcstTime": time, "fcstValue": "60"},
                {"category": "PTY", "fcstDate": "20260814", "fcstTime": time, "fcstValue": "4"},
                {"category": "PCP", "fcstDate": "20260814", "fcstTime": time, "fcstValue": value},
            ]
        )
    return items


def test_daily_payload_preserves_golden_three_mm_slot(monkeypatch):
    monkeypatch.setattr(weather.weather_cache, "get", lambda key: None)
    monkeypatch.setattr(weather.weather_cache, "set", lambda key, value: None)
    monkeypatch.setattr(weather, "_fetch", lambda endpoint, params: _daily_items([("1800", "3.0mm")]))

    result = weather.get_daily(56, 71)
    day = result["days"][0]
    slot = day["slots"][0]

    assert slot["time"] == "1800"
    assert slot["temp"] == "31"
    assert slot["pop"] == "60"
    assert slot["pty"] == "소나기"
    assert slot["pcp_label"] == "3.0mm"
    assert slot["pcp"] == 3.0
    assert slot["pcp_measurement"]["value_mm"] == 3.0
    assert day["pcp_total"] == 3.0
    assert day["pcp_total_measurement"]["value_mm"] == 3.0


def test_daily_payload_does_not_publish_partial_pcp_as_exact_total(monkeypatch):
    monkeypatch.setattr(weather.weather_cache, "get", lambda key: None)
    monkeypatch.setattr(weather.weather_cache, "set", lambda key, value: None)
    items = _daily_items([("1800", "3.0mm")])
    items.extend(
        [
            {"category": "TMP", "fcstDate": "20260814", "fcstTime": "2100", "fcstValue": "28"},
            {"category": "POP", "fcstDate": "20260814", "fcstTime": "2100", "fcstValue": "20"},
        ]
    )
    monkeypatch.setattr(weather, "_fetch", lambda endpoint, params: items)

    result = weather.get_daily(56, 71)
    day = result["days"][0]
    assert day["slots"][0]["pcp"] == 3.0
    assert day["slots"][1]["pcp"] is None
    assert day["slots"][1]["pcp_measurement"]["qualifier"] == "missing"
    assert day["pcp_total"] is None
    assert day["pcp_total_measurement"]["qualifier"] == "missing"
    assert day["pcp_total_measurement"]["is_missing"] is True
    assert day["pcp_total_measurement"]["lower_bound_mm"] == 3.0
    assert day["pcp_total_measurement"]["upper_bound_mm"] is None
    assert day["pcp_total_label"] == "최소 3mm 확인 · 일부 자료 없음"


def test_daily_payload_hides_internal_upper_overflow_label(monkeypatch):
    monkeypatch.setattr(weather.weather_cache, "get", lambda key: None)
    monkeypatch.setattr(weather.weather_cache, "set", lambda key, value: None)
    max_safe = str(2**53 - 1)
    monkeypatch.setattr(
        weather,
        "_fetch",
        lambda endpoint, params: _daily_items([
            ("0900", f"1~{max_safe}mm"),
            ("1200", "1~1mm"),
        ]),
    )

    day = weather.get_daily(56, 71)["days"][0]
    assert day["pcp_total"] is None
    assert day["pcp_total_label"] == "자료 없음"
    assert day["pcp_total_measurement"] == {
        "label": "강수량 집계 상한 범위 초과 · 최소 2mm 확인",
        "value_mm": None,
        "lower_bound_mm": None,
        "upper_bound_mm": None,
        "qualifier": "missing",
        "is_missing": True,
    }


def test_hourly_payload_marks_missing_rn1_as_missing(monkeypatch):
    monkeypatch.setattr(weather.weather_cache, "get", lambda key: None)
    monkeypatch.setattr(weather.weather_cache, "set", lambda key, value: None)
    monkeypatch.setattr(
        weather,
        "_fetch",
        lambda endpoint, params: [
            {"category": "T1H", "fcstDate": "20260814", "fcstTime": "1800", "fcstValue": "31"}
        ],
    )

    slot = weather.get_hourly(56, 71)["items"][0]
    assert slot["rain1h"] is None
    assert slot["rain1h_measurement"]["value_mm"] is None
    assert slot["rain1h_measurement"]["qualifier"] == "missing"
    assert slot["rain1h_measurement"]["is_missing"] is True


def test_chat_weather_format_preserves_single_unit_and_uncertain_label():
    from backend.chat.tools import _format_weather_daily, _format_weather_now

    now_text = _format_weather_now({"data": {"RN1": "3.0mm", "T1H": "28"}})
    assert "1시간 강수 3.0mm" in now_text
    assert "mmmm" not in now_text

    missing_now_text = _format_weather_now({"data": {"RN1": "자료 없음", "T1H": "28"}})
    assert "1시간 강수 자료 없음" in missing_now_text
    assert "자료 없음mm" not in missing_now_text

    lines = _format_weather_daily(
        {
            "days": [
                {
                    "date": "20260814",
                    "pcp_total": None,
                    "pcp_total_label": "30~50mm",
                    "pcp_total_measurement": {
                        "label": "30~50mm",
                        "value_mm": None,
                        "lower_bound_mm": 30.0,
                        "upper_bound_mm": 50.0,
                        "qualifier": "range",
                        "is_missing": False,
                    },
                },
                {
                    "date": "20260815",
                    "pcp_total": None,
                    "pcp_total_label": "자료 없음",
                    "pcp_total_measurement": {
                        "label": "자료 없음",
                        "value_mm": None,
                        "lower_bound_mm": None,
                        "upper_bound_mm": None,
                        "qualifier": "missing",
                        "is_missing": True,
                    },
                },
                {
                    "date": "20260816",
                    "pcp_total": None,
                    "pcp_total_label": "자료 없음",
                    "pcp_total_measurement": {
                        "label": "자료 없음",
                        "value_mm": None,
                        "lower_bound_mm": 0.123456789,
                        "upper_bound_mm": None,
                        "qualifier": "missing",
                        "is_missing": True,
                    },
                },
            ]
        }
    )
    assert lines == [
        "- 08/14: 예상 강수 30~50mm",
        "- 08/15: 예상 강수 자료 없음",
        "- 08/16: 예상 강수 최소 0.123456789mm 확인 · 일부 자료 없음",
    ]

    overflow_lines = _format_weather_daily({
        "days": [{
            "date": "20260817",
            "pcp_total": None,
            "pcp_total_label": "강수량 집계 범위 초과",
            "pcp_total_measurement": {
                "label": "강수량 집계 범위 초과",
                "value_mm": None,
                "lower_bound_mm": None,
                "upper_bound_mm": None,
                "qualifier": "missing",
                "is_missing": True,
            },
        }]
    })
    assert overflow_lines == ["- 08/17: 예상 강수 자료 없음"]
    assert "강수량 집계 범위 초과" not in overflow_lines[0]

    upper_overflow_lines = _format_weather_daily({
        "days": [{
            "date": "20260818",
            "pcp_total": None,
            "pcp_total_label": "자료 없음",
            "pcp_total_measurement": {
                "label": "강수량 집계 상한 범위 초과 · 최소 2mm 확인",
                "value_mm": None,
                "lower_bound_mm": None,
                "upper_bound_mm": None,
                "qualifier": "missing",
                "is_missing": True,
            },
        }]
    })
    assert upper_overflow_lines == ["- 08/18: 예상 강수 자료 없음"]
    assert "집계 상한 범위 초과" not in upper_overflow_lines[0]


def test_daily_payload_does_not_publish_range_or_missing_as_exact_total(monkeypatch):
    monkeypatch.setattr(weather.weather_cache, "get", lambda key: None)
    monkeypatch.setattr(weather.weather_cache, "set", lambda key, value: None)
    monkeypatch.setattr(
        weather,
        "_fetch",
        lambda endpoint, params: _daily_items(
            [("0900", "1.0mm 미만"), ("1200", "30.0~50.0mm"), ("1500", "50.0mm 이상")]
        ),
    )

    result = weather.get_daily(56, 71)
    day = result["days"][0]

    assert [slot["pcp"] for slot in day["slots"]] == [None, None, None]
    assert [slot["pcp_measurement"]["qualifier"] for slot in day["slots"]] == [
        "less_than",
        "range",
        "at_least",
    ]
    assert day["pcp_total"] is None
    assert day["pcp_total_measurement"]["value_mm"] is None
    assert day["pcp_total_measurement"]["lower_bound_mm"] == 80.0
    assert day["pcp_total_measurement"]["upper_bound_mm"] is None
    assert day["pcp_total_measurement"]["qualifier"] == "at_least"
