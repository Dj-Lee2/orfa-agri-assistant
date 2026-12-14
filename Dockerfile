# === Stage 1: Frontend 빌드 ===
FROM node:22-bookworm-slim@sha256:83f487e0a63425e5b4d146fb5e5be574bcbe1b7b843d3ebafdd95eaf7767a7e5 AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# === Stage 2: Python 런타임 ===
FROM python:3.11-slim@sha256:1042b61448fef4ba92d16a8c7eb4996d027568ce64792a7877fd88511e0af7c6
WORKDIR /app

# 앱은 KST를 전제로 naive datetime.now()를 쓴다(KMA base_time·KAMIS 조회일 등).
# UTC 호스트(VPS)에서 9시간 어긋난 실황이 나온 실측(2026-08-12) 재발 방지.
ENV TZ=Asia/Seoul

# Python 의존성: backend/requirements.txt의 exact pins를 배포 기준으로 사용
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

# 컨테이너는 root가 아닌 전용 사용자(uid·gid 10001)로 실행한다. 코드는 root 소유 그대로 두어 읽기만 한다.
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --create-home --home-dir /var/lib/orfa-app --shell /usr/sbin/nologin app

# Backend 코드
COPY backend/ ./backend/
COPY scripts/scienceon_metrics.py ./scripts/scienceon_metrics.py
COPY scripts/openai_metrics.py ./scripts/openai_metrics.py
COPY scripts/smoke_scienceon_live.py ./scripts/smoke_scienceon_live.py

# Frontend 빌드 결과 복사
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

EXPOSE 8000

USER app

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=6 \
  CMD ["python", "-c", "import json,urllib.request; payload=json.load(urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3)); assert payload.get('status') == 'ok'"]

# `-m` 모듈 실행이어야 sys.path[0]=/app 가 되어 backend.main 이 import 된다.
# `python backend/serve.py` 는 sys.path[0]=/app/backend 라 ModuleNotFoundError 로 죽는다.
CMD ["python", "-m", "backend.serve"]
