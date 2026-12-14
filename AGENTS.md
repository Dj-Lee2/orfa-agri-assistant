# AGENTS.md

이 저장소는 공개용 소스 스냅샷입니다. 비밀값·개인정보·운영 데이터·저작권 있는 문헌 원문을 추가하지 마세요. 배포 정보는 공개 저장소에 기록하지 마세요.

## 검증

```sh
uv run pytest tests/ -q
cd frontend && npm run lint && npm test && npm run build
```
