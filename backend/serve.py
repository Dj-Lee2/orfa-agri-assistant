"""ORFA 애플리케이션 진입점 (Dockerfile CMD 가 호출).

호스트 Caddy 가 127.0.0.1:8000 으로 프록시하므로 기본 바인드 포트는 8000이고,


주의: 반드시 `python -m backend.serve` 로 실행한다. `python backend/serve.py` 는
sys.path[0] 이 backend/ 가 되어 uvicorn 이 "backend.main:app" 을 못 찾는다.
"""

from __future__ import annotations

import os

import uvicorn

APP_PORT = int(os.getenv("ORFA_APP_PORT", "8000"))


def main() -> None:
    uvicorn.run("backend.main:app", host="0.0.0.0", port=APP_PORT)


if __name__ == "__main__":
    main()
