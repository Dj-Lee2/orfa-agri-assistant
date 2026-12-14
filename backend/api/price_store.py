"""가격·자재·지원사업 스냅샷 저장소 (로컬 파일).

KAMIS(www.kamis.or.kr)가 해외 IP를 차단(HTTP 406, 2026-07-20 확인)해 해외 리전
백엔드는 원천을 직접 호출할 수 없다. 국내(Pi) 수집기 `scripts/collect_*.py`가
주기적으로 원천을 호출해 결과 JSON을 로컬 `latest/{kind}.json` 레이아웃으로 쓰고,
서버에 민다. 백엔드는 `settings.snapshot_dir`에서 읽기만 한다.

쓰기는 수집기 한 곳만 담당한다. 서빙 경로는 읽기 전용이라 요청 지연을 늘리지
않는다. 파일 쓰기는 임시파일→rename 원자 교체라 서빙과 충돌하지 않는다.
"""
import hashlib
import hmac
import json
import logging
import os
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

logger = logging.getLogger(__name__)

LATEST_PREFIX = "latest"
HISTORY_PREFIX = "history"
PUSH_ENV = "ORFA_SNAPSHOT_PUSH"
PUSH_KEY_ENV = "ORFA_SNAPSHOT_PUSH_KEY"
DEFAULT_PUSH_KEY = ""
MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024
MAX_SNAPSHOT_ITEMS = 500_000
SNAPSHOT_DATA_SCHEMA_VERSION = 1
SNAPSHOT_FILE_MODE = 0o644
# 서빙에 쓰는 스냅샷 종류(헬스 점검 대상). 수집 주기가 다르므로 나이는 여기서 판정하지 않는다.
# 지원사업(benefits-agri)은 2026-10-03 지원모아로 옮겨 서빙하지 않는다.
# 농산물 시세(daily-all·eco-all·regional-all·trend-daily)는 2026-10-04 화면을 팜나우 시세표로 옮겼다 —
# 스냅샷 파일은 지운다(채팅 시세 도구는 파일이 없으면 KAMIS 라이브로 받는다). 그래서 헬스 점검에서도 뺀다.
SERVED_SNAPSHOT_KINDS = ("organic-materials",)


def _snapshot_root() -> Path:
    from backend.config import settings

    return Path(settings.snapshot_dir).expanduser()


def latest_path(kind: str) -> str:
    return f"{LATEST_PREFIX}/{kind}.json"


def _atomic_write(path: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(body)
        # mkstemp은 0600으로 만든다. 서버 앱 컨테이너는 수집기와 다른 사용자(uid·gid 10001)로 돌아
        # 그대로면 읽지 못한다(2026-10-01 지원사업·지역 시세·기간 추이 장애). 공개 집계 자료라 0644로 둔다.
        os.chmod(tmp_name, SNAPSHOT_FILE_MODE)
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _push_if_configured(root: Path) -> None:
    """수집기(Pi) 전용 — ORFA_SNAPSHOT_PUSH가 있으면 latest/history를 rsync로 민다.

    실패는 예외로 올린다. 서빙본은 서버 쪽 사본이므로 push 실패를 삼키면
    수집이 성공한 것처럼 보이면서 서비스는 낡은 데이터를 계속 서빙하게 된다.
    """
    dest = os.getenv(PUSH_ENV, "").strip()
    if not dest:
        return
    key_path = os.path.expanduser(os.getenv(PUSH_KEY_ENV, "").strip() or DEFAULT_PUSH_KEY)
    if not key_path:
        raise ValueError("ORFA_SNAPSHOT_PUSH_KEY must be configured for snapshot push")
    cmd = [
        "rsync",
        "-az",
        # 받는 쪽 권한을 고정한다: 예전 수집분(0600)도 다음 전송에서 읽을 수 있게 바뀐다.
        "--chmod=D0755,F0644",
        "-e",
        f"ssh -i {key_path} -o StrictHostKeyChecking=accept-new",
        f"{root}/",
        dest.rstrip("/") + "/",
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if result.returncode != 0:
        raise RuntimeError(
            f"snapshot push failed (rc={result.returncode}): {result.stderr.strip()[:300]}"
        )


def _snapshot_data_digest(data: dict) -> str:
    canonical = {key: value for key, value in data.items() if key != "content_sha256"}
    encoded = json.dumps(
        canonical,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def save_snapshot(kind: str, data: dict) -> None:
    """스냅샷을 latest/{kind}.json에 원자 교체로 쓰고 KST 날짜별 history 사본을 남긴다.

    실패는 예외로 올린다 — 수집기가 exit code로 실패를 알아야 cron 로그에서
    바로 보인다. push(ORFA_SNAPSHOT_PUSH) 실패도 동일하게 실패로 취급한다.
    """
    now = datetime.now(timezone.utc)
    stored_data = dict(data)
    stored_data["snapshot_schema_version"] = SNAPSHOT_DATA_SCHEMA_VERSION
    stored_data["content_sha256"] = _snapshot_data_digest(stored_data)
    payload = {
        "kind": kind,
        "saved_at": now.isoformat(timespec="seconds"),
        "data": stored_data,
    }
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    root = _snapshot_root()
    _atomic_write(root / latest_path(kind), body)
    # history는 참고용(친환경 주간 시계열 등) — 실패해도 latest만 있으면 서빙엔 지장 없다.
    try:
        kst_date = now.astimezone().strftime("%Y-%m-%d")
        _atomic_write(root / HISTORY_PREFIX / kst_date / f"{kind}.json", body)
    except Exception as e:
        logger.warning("가격 스냅샷 history 저장 실패(%s): %s", kind, e)
    _push_if_configured(root)


def load_snapshot(kind: str) -> tuple[dict, str] | None:
    """latest 스냅샷을 (data, saved_at ISO 문자열)로 반환. 없거나 손상이면 None."""
    path = _snapshot_root() / latest_path(kind)
    try:
        if path.stat().st_size > MAX_SNAPSHOT_BYTES:
            logger.warning("가격 스냅샷 크기 제한 초과(%s)", kind)
            return None
        raw = path.read_bytes()
        payload = json.loads(raw)
    except Exception as e:
        # 미존재도 이 경로로 온다 — 서빙 폴백 체인이 다음 단계로 넘어가면 된다.
        logger.warning("가격 스냅샷 읽기 실패(%s): %s", kind, e)
        return None
    if not isinstance(payload, dict) or payload.get("kind") != kind:
        return None
    saved_at = str(payload.get("saved_at") or "")
    try:
        saved_dt = datetime.fromisoformat(saved_at)
    except ValueError:
        return None
    if saved_dt.tzinfo is None:
        return None
    data = payload.get("data")
    if not isinstance(data, dict):
        return None
    items = data.get("items")
    if (
        not isinstance(items, list)
        or not items
        or len(items) > MAX_SNAPSHOT_ITEMS
        or not all(isinstance(item, dict) for item in items)
    ):
        return None
    schema_version = data.get("snapshot_schema_version")
    if schema_version is not None and schema_version != SNAPSHOT_DATA_SCHEMA_VERSION:
        return None
    expected_digest = data.get("content_sha256")
    if expected_digest is not None:
        if not isinstance(expected_digest, str) or len(expected_digest) != 64:
            return None
        if not hmac.compare_digest(expected_digest, _snapshot_data_digest(data)):
            logger.warning("가격 스냅샷 무결성 검증 실패(%s)", kind)
            return None
    return data, saved_at


def snapshot_age_hours(saved_at: str) -> float | None:
    """saved_at(ISO, tz-aware) 기준 경과 시간. 파싱 불가면 None."""
    if not saved_at:
        return None
    try:
        saved_dt = datetime.fromisoformat(saved_at)
    except ValueError:
        return None
    if saved_dt.tzinfo is None:
        saved_dt = saved_dt.replace(tzinfo=timezone.utc)
    delta_seconds = (datetime.now(timezone.utc) - saved_dt).total_seconds()
    # Reject materially future-dated snapshots; tolerate only small host clock skew.
    if delta_seconds < -300:
        return None
    return max(0.0, delta_seconds) / 3600


def snapshot_readability() -> dict[str, str]:
    """서빙하는 스냅샷마다 ``ok``·``missing``·``unreadable`` (헬스 점검용).

    파일을 열어 첫 바이트만 읽어 본다 — 권한 문제(2026-10-01 장애)는 존재 확인만으로는 안 잡힌다.
    내용 검증·신선도는 서빙 경로가 따로 판정하므로 여기서는 하지 않는다(헬스가 가볍게 유지되게).
    """
    root = _snapshot_root()
    result: dict[str, str] = {}
    for kind in SERVED_SNAPSHOT_KINDS:
        path = root / latest_path(kind)
        try:
            with path.open("rb") as handle:
                handle.read(1)
            result[kind] = "ok"
        except FileNotFoundError:
            result[kind] = "missing"
        except OSError:
            result[kind] = "unreadable"
    return result
