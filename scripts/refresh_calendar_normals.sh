#!/usr/bin/env bash
# 작기 캘린더 최근 15년 이동 평년 연간 갱신 — 매년 1월 cron(no_agent)에서 부른다.
#
# 하는 일(순서대로, 어느 단계든 실패하면 그 자리에서 멈추고 메시지를 남긴다):
#   1) 작업 클론이 깨끗한지 확인 → git pull --ff-only
#   2) 이미 작년까지 든 창이면 "할 일 없음"(출력 없음 → 알림 없음)
#   3) 운영 컨테이너(인증키 보유) 안에서 build_calendar_recent_normals.py 실행
#      - 입력(1991–2020 산출물·지점표)과 스크립트는 **이 클론의 것**을 복사해 쓴다
#      - 쿼터 초과(exit 9)면 캐시를 남긴 채 멈춘다 → 다음 날 cron 이 이어서 한다
#   4) 산출물을 backend/calendar_engine/data/recent15/ 로 가져와 캘린더 테스트
#   5) 커밋 → GitHub main push
#   6) 요약 출력(텔레그램) — 배포는 별도 승인 단계(scripts/deploy_vps.sh)
#
# 환경변수: DRY=1 이면 3)까지만(산출물은 scratch, 저장소 미변경). ORFA_REPO·ORFA_CONTAINER·
#           ORFA_NORMALS_YEARS·ORFA_END_YEAR 로 바꿀 수 있다.
set -euo pipefail

REPO="${ORFA_REPO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CONTAINER="${ORFA_CONTAINER:-orfa-app-1}"
YEARS="${ORFA_NORMALS_YEARS:-15}"
END_YEAR="${ORFA_END_YEAR:-$(( $(date +%Y) - 1 ))}"
DRY="${DRY:-0}"
WINDOW="recent${YEARS}"
OUT_REL="backend/calendar_engine/data/${WINDOW}"
SCRATCH="${TMPDIR:-/tmp}/orfa-calendar-normals"
LOCK="${SCRATCH}.lock"
CT_WORK="/tmp/calrefresh"   # 컨테이너 안 작업 폴더(앱 사용자 쓰기 가능)
DOCKER="sudo -n docker"

mkdir -p "$SCRATCH"
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "작기 캘린더 평년 갱신: 이미 실행 중(lock) — 건너뜀"
  exit 0
fi

fail() { echo "작기 캘린더 평년 갱신 실패: $*"; exit 1; }

cd "$REPO" || fail "저장소 없음 $REPO"
[ "$(git branch --show-current)" = "main" ] || fail "main 이 아님($(git branch --show-current))"
if [ -n "$(git status --porcelain)" ]; then
  fail "작업트리에 커밋 안 된 변경이 있음(다른 곳에서 작업 중?) — 손대지 않음"
fi
git pull --ff-only -q || fail "git pull 실패"

# 이미 최신인가 (meta.period 끝 해 == END_YEAR)
if [ -f "$OUT_REL/normals_meta.json" ]; then
  have="$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['period'].split('-')[-1])" "$OUT_REL/normals_meta.json")"
  if [ "$have" = "$END_YEAR" ] && [ "$DRY" != "1" ]; then
    exit 0  # 할 일 없음 — 조용히
  fi
fi

$DOCKER inspect "$CONTAINER" >/dev/null 2>&1 || fail "컨테이너 $CONTAINER 없음"
# 컨테이너 안 작업 폴더는 앱 사용자(uid 10001) 소유여야 다음 실행에서 지울 수 있다 —
# `docker cp` 는 root 소유로 넣으므로 tar 스트림을 앱 사용자로 풀어 넣는다.
$DOCKER exec "$CONTAINER" sh -c "rm -rf $CT_WORK/data $CT_WORK/out && mkdir -p $CT_WORK/cache $CT_WORK/data" || fail "컨테이너 작업 폴더 준비 실패"
tar -C backend/calendar_engine/data --exclude='recent*' -cf - . | $DOCKER exec -i "$CONTAINER" tar -C "$CT_WORK/data" -xf - || fail "입력 복사 실패"
$DOCKER exec -i "$CONTAINER" sh -c "cat > $CT_WORK/build.py" < backend/scripts/build_calendar_recent_normals.py || fail "스크립트 복사 실패"

LOG="$SCRATCH/build-$(date +%Y%m%dT%H%M%S).log"
set +e
$DOCKER exec "$CONTAINER" sh -c "cd /app && PYTHONPATH=/app python -u $CT_WORK/build.py \
  --years $YEARS --end-year $END_YEAR --out-dir $CT_WORK/out --cache-dir $CT_WORK/cache --data-dir $CT_WORK/data" >"$LOG" 2>&1
rc=$?
set -e
if [ "$rc" = "9" ]; then
  echo "작기 캘린더 평년 갱신: 기상청 API 일일 쿼터 초과로 중단 — 캐시 보존, 다음 실행 때 이어서 합니다. 로그 $LOG"
  exit 0
fi
[ "$rc" = "0" ] || { tail -5 "$LOG"; fail "곡선 생성 exit=$rc (로그 $LOG)"; }

# 산출물은 tar 스트림으로 꺼내 현재 사용자 소유로 둔다(`docker cp` 는 root 소유로 떨어진다)
rm -rf "$SCRATCH/out" && mkdir -p "$SCRATCH/out"
$DOCKER exec "$CONTAINER" tar -C "$CT_WORK/out" -cf - . | tar -C "$SCRATCH/out" -xf - || fail "산출물 복사 실패"

if [ "$DRY" = "1" ]; then
  echo "DRY: 산출물 $SCRATCH/out (저장소 미변경)"; tail -4 "$LOG"
  exit 0
fi
for f in normals_stations.csv normals_stations_meta.json region_station_map.json normals_national.csv normals_meta.json; do
  [ -s "$SCRATCH/out/$f" ] || fail "산출물 누락 $f"
done
mkdir -p "$OUT_REL"
cp "$SCRATCH/out"/*.csv "$SCRATCH/out"/*.json "$OUT_REL/"
# 사인법 목표값은 전국 recent15 곡선에 맞춰 재보정돼 있다 → 곡선이 바뀌면 parameters_v2.yaml 도 다시 만든다
if [ -x .venv/bin/python ]; then
  env -u PYTHONPATH OPENAI_API_KEY=dummy .venv/bin/python backend/scripts/build_calendar_params_v2.py >"$SCRATCH/params_v2.log" 2>&1 \
    || { tail -5 "$SCRATCH/params_v2.log"; fail "parameters_v2.yaml 재생성 실패"; }
fi

PARAMS_V2=backend/calendar_engine/parameters_v2.yaml
if git diff --quiet -- "$OUT_REL" "$PARAMS_V2" && [ -z "$(git ls-files --others --exclude-standard -- "$OUT_REL")" ]; then
  exit 0  # 바뀐 것 없음(같은 창 재실행)
fi

# 검증: 캘린더 테스트(엔진 골든·API 계약·생성기 계약). 저장소 venv 가 없으면 uv 로 임시 환경.
revert_outputs() {
  if git ls-files --error-unmatch -- "$OUT_REL" >/dev/null 2>&1; then
    git checkout -- "$OUT_REL"
  else
    rm -rf "$OUT_REL"
  fi
}
if [ -x .venv/bin/python ]; then
  PYTEST=(.venv/bin/python -m pytest)
elif command -v uv >/dev/null 2>&1; then
  PYTEST=(uv run --frozen --extra dev python -m pytest)
else
  revert_outputs; fail "테스트 환경 없음(.venv 도 uv 도 없음) — 산출물 되돌림"
fi
env -u PYTHONPATH OPENAI_API_KEY=dummy "${PYTEST[@]}" -q \
  tests/test_calendar_api.py tests/test_calendar_recent_normals.py tests/test_calendar_engine_golden.py tests/test_calendar_logic_v2.py \
  >"$SCRATCH/pytest.log" 2>&1 || { tail -15 "$SCRATCH/pytest.log"; revert_outputs; git checkout -- "$PARAMS_V2" 2>/dev/null; fail "테스트 실패 — 산출물 되돌림"; }

period="$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['period'])" "$OUT_REL/normals_meta.json")"
summary="$(python3 - "$OUT_REL/normals_stations_meta.json" <<'EOF'
import json, sys
m = json.load(open(sys.argv[1]))
c = m["comparison_vs_wmo30"]
print(f"채택 {m['adopted_count']}지점·제외 {m['excluded_count']}, 1991–2020 대비 평균 {c['annual_mean_delta_avg']:+}℃(최소 {c['annual_mean_delta_min']:+}·최대 {c['annual_mean_delta_max']:+}), 배정 바뀐 시군구 {c['regions_reassigned']}")
EOF
)"

git add "$OUT_REL" "$PARAMS_V2"
git commit -q -m "작기 캘린더 최근 ${YEARS}년 평년 ${period} 갱신" || fail "커밋 실패"
git push -q origin main || fail "GitHub push 실패(커밋은 로컬에 있음)"
sha="$(git rev-parse --short HEAD)"

echo "작기 캘린더 평년 갱신 완료: ${period} (${sha})"
echo "$summary"
echo "배포가 필요합니다 — 승인 후 CI 통과 커밋 $(git rev-parse HEAD) 를 scripts/deploy_vps.sh 절차로 배포하면 화면 '기온 자료'가 ${period}로 바뀝니다."
