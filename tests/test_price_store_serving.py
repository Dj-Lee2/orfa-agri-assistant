"""국내 수집 스냅샷 우선 서빙 검증.

KAMIS 해외 IP 차단(HTTP 406, 2026-07-20) 이후 해외 리전 백엔드는 스냅샷이
기본 데이터 경로다: 캐시 → 스냅샷(신선) → 라이브 → 스냅샷(오래됨) → 폴백.
"""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

import pytest

from backend.api import kamis, price_store
from backend.api.cache import price_cache


@pytest.fixture(autouse=True)
def _isolate(monkeypatch, tmp_path):
    price_cache.clear()
    monkeypatch.setenv("ORFA_PRICE_SNAPSHOT_DIR", str(tmp_path))
    monkeypatch.delenv("ORFA_PRICE_STORE_DISABLE", raising=False)
    monkeypatch.setattr(kamis, "_last_success", {})
    yield
    price_cache.clear()


def _daily_payload():
    return {
        "status": "ok",
        "date": "2026-07-20",
        "latest_date": "2026-07-17",
        "items": [{"name": "배추", "price_latest": "3,335", "latest_date": "2026-07-17"}],
    }


def _eco_payload():
    return {
        "status": "ok",
        "period": "2026-06-05 ~ 2026-07-20",
        "items": [{"name": "쌀", "grade": "유기농", "price_avg": "6,955", "date": "2026-06-09"}],
        "freshness_status": "stale",
        "freshness_message": "KAMIS 친환경 가격 최신 조사일이 2026-06-09로 41일 전 자료입니다.",
    }


def _iso_hours_ago(hours: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="seconds")


def _forbid_live(monkeypatch):
    def _no_live(*args, **kwargs):
        raise AssertionError("스냅샷 경로에서 라이브 KAMIS를 호출하면 안 된다")

    monkeypatch.setattr(kamis, "get_with_retries", _no_live)


def test_daily_serves_fresh_store_snapshot_without_live_call(monkeypatch):
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: (_daily_payload(), _iso_hours_ago(3)))
    monkeypatch.setattr(kamis, "_get_credentials", lambda: ("key", "id"))
    _forbid_live(monkeypatch)

    result = kamis.get_daily_price()

    assert result["status"] == "ok"
    assert result["served_from"] == "store"
    assert result["store_saved_at"]
    assert result["items"]
    # 메모리 캐시에 실려 다음 호출은 스토리지도 안 탄다
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: None)
    assert kamis.get_daily_price()["served_from"] == "store"


def test_daily_snapshot_freshness_is_recomputed_against_current_kst_date(monkeypatch):
    payload = _daily_payload()
    payload["requested_date"] = "2026-07-20"
    payload["items"][0]["is_today"] = True
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: (payload, _iso_hours_ago(3)))

    result = kamis._try_store_snapshot("daily-all", allow_stale=False)

    assert result is not None
    assert result["snapshot_requested_date"] == "2026-07-20"
    assert result["requested_date"] != "2026-07-20"
    assert result["freshness_status"] == "stale"
    assert result["items"][0]["is_today"] is False


def test_future_dated_store_snapshot_is_rejected(monkeypatch):
    monkeypatch.setattr(
        price_store,
        "load_snapshot",
        lambda kind: (_daily_payload(), _iso_hours_ago(-72)),
    )

    assert price_store.snapshot_age_hours(_iso_hours_ago(-72)) is None
    assert kamis._try_store_snapshot("daily-all", allow_stale=True) is None


def test_daily_stale_store_snapshot_served_after_live_unavailable(monkeypatch):
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: (_daily_payload(), _iso_hours_ago(80)))
    monkeypatch.setattr(kamis, "_get_credentials", lambda: (None, None))
    _forbid_live(monkeypatch)

    result = kamis.get_daily_price()

    assert result["served_from"] == "store"
    assert result["status"] == "cached"
    assert result["cache_source"] == "store"
    assert "스냅샷" in result["message"]


def test_daily_category_query_skips_store(monkeypatch):
    monkeypatch.setattr(
        price_store, "load_snapshot",
        lambda kind: (_ for _ in ()).throw(AssertionError("부류 지정 조회는 스냅샷을 읽지 않는다")),
    )
    monkeypatch.setattr(kamis, "_get_credentials", lambda: (None, None))

    result = kamis.get_daily_price(category_code="200")

    assert result["status"] == "error"
    assert result["items"] == []


def test_eco_serves_fresh_store_snapshot_and_keeps_freshness_fields(monkeypatch):
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: (_eco_payload(), _iso_hours_ago(10)))
    monkeypatch.setattr(kamis, "_get_credentials", lambda: ("key", "id"))
    _forbid_live(monkeypatch)

    result = kamis.get_eco_price()

    assert result["status"] == "ok"
    assert result["served_from"] == "store"
    # 조사일 기준 신선도 안내(수집 시점 계산)는 그대로 전달돼 화면 배너가 유지된다
    assert result["freshness_status"] == "stale"


def test_eco_error_when_store_and_fallback_empty(monkeypatch):
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: None)
    monkeypatch.setattr(kamis, "_get_credentials", lambda: (None, None))

    result = kamis.get_eco_price()

    assert result["status"] == "error"
    assert result["items"] == []


def test_store_disable_env_skips_snapshot_path(monkeypatch):
    read_kinds = []

    def _spy(kind):
        read_kinds.append(kind)
        return (_daily_payload(), _iso_hours_ago(1))

    monkeypatch.setenv("ORFA_PRICE_STORE_DISABLE", "1")
    monkeypatch.setattr(price_store, "load_snapshot", _spy)
    monkeypatch.setattr(kamis, "_get_credentials", lambda: (None, None))

    result = kamis.get_daily_price()

    assert read_kinds == []
    assert result["status"] == "error"
    assert result["items"] == []


class _FakeBucket:
    def __init__(self):
        self.files: dict[str, bytes] = {}

    def upload(self, path, body, options):
        assert options.get("upsert") == "true"
        self.files[path] = body

    def download(self, path):
        return self.files[path]


def test_price_store_save_load_round_trip(monkeypatch, tmp_path):
    from backend.config import settings

    monkeypatch.setattr(settings, "snapshot_dir", str(tmp_path))
    monkeypatch.delenv("ORFA_SNAPSHOT_PUSH", raising=False)

    price_store.save_snapshot("daily-all", _daily_payload())
    loaded = price_store.load_snapshot("daily-all")

    assert loaded is not None
    data, saved_at = loaded
    assert data["items"]
    age = price_store.snapshot_age_hours(saved_at)
    assert age is not None and age < 1
    assert (tmp_path / "latest" / "daily-all.json").is_file()
    assert list(tmp_path.glob("history/*/daily-all.json"))


def test_saved_snapshot_is_readable_by_other_users(monkeypatch, tmp_path):
    """서버 앱 컨테이너는 수집기와 다른 사용자로 돈다 — mkstemp 기본 0600이면 못 읽는다(2026-10-01 장애)."""
    import stat

    from backend.config import settings

    monkeypatch.setattr(settings, "snapshot_dir", str(tmp_path))
    monkeypatch.delenv("ORFA_SNAPSHOT_PUSH", raising=False)
    price_store.save_snapshot("daily-all", _daily_payload())

    for path in [tmp_path / "latest" / "daily-all.json", *tmp_path.glob("history/*/daily-all.json")]:
        mode = stat.S_IMODE(path.stat().st_mode)
        assert mode == 0o644, f"{path.name}: {oct(mode)}"


def test_snapshot_push_fixes_remote_permissions(monkeypatch, tmp_path):
    """rsync -a는 원본 권한을 그대로 옮기므로, 받는 쪽 권한을 --chmod로 고정해 예전 0600 파일도 바로잡는다."""
    calls = []

    class Done:
        returncode = 0
        stderr = ""

    monkeypatch.setenv("ORFA_SNAPSHOT_PUSH", "example.invalid:data/snapshots")
    monkeypatch.setenv("ORFA_SNAPSHOT_PUSH_KEY", "test-only-key-path")
    monkeypatch.setattr(price_store.subprocess, "run", lambda cmd, **kwargs: calls.append(cmd) or Done())
    price_store._push_if_configured(tmp_path)

    assert calls and calls[0][0] == "rsync"
    assert "--chmod=D0755,F0644" in calls[0]
    assert calls[0][-1] == "example.invalid:data/snapshots"


def test_snapshot_readability_reports_ok_missing_and_unreadable(monkeypatch, tmp_path):
    from backend.config import settings

    monkeypatch.setattr(settings, "snapshot_dir", str(tmp_path))
    monkeypatch.delenv("ORFA_SNAPSHOT_PUSH", raising=False)
    # 세 상태를 한 번에 보려고 점검 대상을 셋으로 늘려 시험한다(운영 대상은 아래 시험)
    monkeypatch.setattr(price_store, "SERVED_SNAPSHOT_KINDS", ("daily-all", "eco-all", "organic-materials"))
    price_store.save_snapshot("daily-all", _daily_payload())
    unreadable = tmp_path / "latest" / "eco-all.json"
    unreadable.write_text("{}", encoding="utf-8")
    real_open = Path.open

    def guarded_open(self, *args, **kwargs):
        if self == unreadable:
            raise PermissionError(13, "Permission denied")
        return real_open(self, *args, **kwargs)

    monkeypatch.setattr(Path, "open", guarded_open)
    states = price_store.snapshot_readability()

    assert set(states) == set(price_store.SERVED_SNAPSHOT_KINDS)
    assert states["daily-all"] == "ok"
    assert states["eco-all"] == "unreadable"
    assert states["organic-materials"] == "missing"
    assert "benefits-agri" not in states  # 지원사업은 지원모아로 옮김(2026-10-03)


def test_health_checks_only_snapshots_still_served():
    # 시세 화면은 팜나우로 옮기고 시세 스냅샷 파일을 지운다(2026-10-04) — 지운 파일을 'missing'으로 보고하지 않게
    assert price_store.SERVED_SNAPSHOT_KINDS == ("organic-materials",)
    for kind in ("daily-all", "eco-all", "regional-all", "trend-daily", "benefits-agri"):
        assert kind not in price_store.SERVED_SNAPSHOT_KINDS


def test_health_reports_snapshot_state_without_failing_liveness(monkeypatch):
    from fastapi.testclient import TestClient

    from backend import main

    monkeypatch.setattr(
        main.price_store, "snapshot_readability",
        lambda: {"daily-all": "ok", "trend-daily": "unreadable"},
    )
    body = TestClient(main.app).get("/api/health").json()

    assert body["status"] == "ok"  # 컨테이너 생존 판정은 그대로
    assert body["snapshots"] == {"daily-all": "ok", "trend-daily": "unreadable"}
    assert body["snapshots_ok"] is False


def test_price_store_rejects_tampered_hashed_snapshot(monkeypatch, tmp_path):
    from backend.config import settings

    monkeypatch.setattr(settings, "snapshot_dir", str(tmp_path))
    monkeypatch.delenv("ORFA_SNAPSHOT_PUSH", raising=False)
    price_store.save_snapshot("daily-all", _daily_payload())
    path = tmp_path / "latest" / "daily-all.json"
    envelope = json.loads(path.read_text(encoding="utf-8"))
    assert len(envelope["data"]["content_sha256"]) == 64

    envelope["data"]["items"][0]["name"] = "변조된 품목"
    path.write_text(json.dumps(envelope, ensure_ascii=False), encoding="utf-8")

    assert price_store.load_snapshot("daily-all") is None


def test_price_store_load_returns_none_for_missing_or_empty(monkeypatch, tmp_path):
    from backend.config import settings

    monkeypatch.setattr(settings, "snapshot_dir", str(tmp_path))
    monkeypatch.delenv("ORFA_SNAPSHOT_PUSH", raising=False)

    assert price_store.load_snapshot("daily-all") is None

    price_store.save_snapshot("eco-all", {"status": "ok", "items": []})
    assert price_store.load_snapshot("eco-all") is None


def test_price_store_rejects_oversized_snapshot_before_read(monkeypatch, tmp_path):
    from backend.config import settings

    monkeypatch.setattr(settings, "snapshot_dir", str(tmp_path))
    monkeypatch.setattr(price_store, "MAX_SNAPSHOT_BYTES", 32)
    path = tmp_path / "latest" / "daily-all.json"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"x" * 33)

    assert price_store.load_snapshot("daily-all") is None


@pytest.mark.parametrize(
    "payload",
    [
        {"kind": "daily-all", "saved_at": "not-a-date", "data": {"items": [{"name": "쌀"}]}},
        {"kind": "daily-all", "saved_at": "2026-08-29T00:00:00+00:00", "data": {"items": ["not-an-object"]}},
    ],
)
def test_price_store_rejects_invalid_envelope_or_item_schema(monkeypatch, tmp_path, payload):
    from backend.config import settings

    monkeypatch.setattr(settings, "snapshot_dir", str(tmp_path))
    path = tmp_path / "latest" / "daily-all.json"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(payload), encoding="utf-8")

    assert price_store.load_snapshot("daily-all") is None


def test_eco_weight_unit_is_shown_as_1kg_because_price_is_kg_converted(monkeypatch):
    # 친환경 조회는 kg 환산 값을 받는다 — 단위 표기도 1kg여야 '150g 25,181원' 같은 표시가 안 나온다
    payload = {
        "status": "ok",
        "items": [
            {"name": "풋고추", "kind": "풋고추(녹광 등)", "grade": "유기농", "unit": "150g", "price_avg": "25,181", "date": "2026-11-10"},
            {"name": "오이", "kind": "다다기계통", "grade": "유기농", "unit": "10개", "price_avg": "17,550", "date": "2026-11-10"},
            {"name": "쌀", "kind": "일반계", "grade": "유기농", "unit": "1kg", "price_avg": "6,955", "date": "2026-11-10"},
        ],
    }
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: (payload, _iso_hours_ago(2)))
    monkeypatch.setattr(kamis, "_get_credentials", lambda: (None, None))
    _forbid_live(monkeypatch)

    items = {item["name"]: item for item in kamis.get_eco_price(force_refresh=True)["items"]}

    assert (items["풋고추"]["unit"], items["풋고추"]["source_unit"]) == ("1kg", "150g")
    assert items["풋고추"]["price_avg"] == "25,181"
    assert items["오이"]["unit"] == "10개" and "source_unit" not in items["오이"]
    assert (items["쌀"]["unit"], items["쌀"]["source_unit"]) == ("1kg", "1kg")
    # 원본 저장본은 건드리지 않는다
    assert payload["items"][0]["unit"] == "150g"


def test_eco_last_success_fallback_is_also_shown_as_1kg(monkeypatch):
    # KAMIS·저장본이 모두 안 될 때 쓰는 마지막 성공본이 옛 모양(150g)이어도 값(kg 환산)과 맞춘다
    old_shape = {"status": "cached", "items": [{"name": "풋고추", "grade": "유기농", "unit": "150g", "price_avg": "25,181"}]}
    monkeypatch.setattr(kamis, "_try_store_snapshot", lambda kind, allow_stale=False: None)
    monkeypatch.setattr(kamis, "_get_credentials", lambda: (None, None))
    monkeypatch.setattr(kamis, "_get_price_fallback", lambda cache_key: old_shape)
    _forbid_live(monkeypatch)

    item = kamis.get_eco_price(force_refresh=True)["items"][0]

    assert (item["unit"], item["source_unit"], item["price_avg"]) == ("1kg", "150g", "25,181")
    assert old_shape["items"][0]["unit"] == "150g"
