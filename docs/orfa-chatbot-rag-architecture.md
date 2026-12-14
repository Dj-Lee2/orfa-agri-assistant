# ORFA 챗봇 RAG 구조 정리

> 2026-10-05: 검색 단계가 RRF 하이브리드 + 상시 리랭크 + planner 맥락 검색어로 바뀌었다.
> 현재 검색 방식과 평가는 `docs/rag-retrieval-2026-10.md`가 기준이다(이 문서의 6~9절은 예전 설명).

작성일: 2026-06-05
수정일: 2026-06-08 13:02 KST
대상: ORFA `/chat` 챗봇

## 1. 한 줄 요약

현재 ORFA 챗봇은 **국내 ORFA 농업 자료를 우선 검색하고, 필요할 때 공식·연구성 웹 자료를 보강한 뒤, 실제 인용한 출처만 보여주는 국내 자료 중심 RAG 상담 챗봇**이다.

해외 유기농 매뉴얼 요약 DB는 당분간 사용하지 않는다.
나중에 원문 파싱·청킹 방식과 활용 기준을 다시 정한 뒤 별도로 켤 수 있게 둔다.

```text
사용자 질문
  ↓
농업 용어 확장
  ↓
OpenAI 임베딩 생성
  ↓
Postgres(pgvector) 국내 자료 하이브리드 검색
  ↓
LLM 리랭킹
  ↓
국내 노트/문서 소스 보정
  ↓
필요 시 공식 웹 검색 보강
  ↓
참고자료 컨텍스트 구성
  ↓
LLM 스트리밍 답변 생성
  ↓
인용된 출처만 화면 표시
  ↓
대화/출처/피드백 저장
```

## 2. 현재 운영 기준

현재 운영 기준은 **국내 자료만 사용**이다.

- RAG backend 기본값: `legacy`
- 국내 자료 테이블: `documents`, `chunks_recursive`
- 임베딩 모델: `text-embedding-3-large`
- 임베딩 차원: `2000`
- 답변 생성 모델: 표준 `gpt-6-luna`(문헌·웹 한정) / 고급 토글 `gpt-6-sol`(일반 지식 개방 + "문헌 근거 없음" 라벨) — 2026-07-24 A안
- 공식 웹 검색 보강: 사용 가능
- 웹 검색 최대 결과 수: `4`

관련 파일:

- `backend/config.py`
- `backend/chat/retriever.py`
- `backend/routers/chat.py`
- `backend/chat/generator.py`
- `backend/chat/query_expansion.py`
- `backend/chat/search_policy.py`
- `backend/chat/web_search.py`

## 3. 데이터 구성

현재 챗봇이 실제로 쓰는 RAG 데이터:

- 국내 문서: `documents` 197개
- 국내 청크: `chunks_recursive` 13,214개
- 청크 유형: 본문 기반 `full_text` 청크
- 자료 성격:
  - 국내 농업 매뉴얼
  - 유기농 관련 PDF
  - ORFA 내부 정리 자료
  - 서재/옵시디언 마크다운 노트

현재 챗봇에서 제외한 데이터:

- 해외 문서: `mixed_manual_documents`의 `source_group = overseas` 50개
- 해외 청크: `mixed_manual_chunks`의 `metadata_summary` 50개
- 제외 이유:
  - 해외 자료는 아직 원문 PDF/HTML 전체를 파싱한 상태가 아니다.
  - 문서 1개당 한국어 요약 청크 1개만 들어간 1차 인덱스다.
  - 국내 농민 상담 질문에 항상 섞으면 국내 본문 청크 자리를 잡아먹을 수 있다.
  - 따라서 지금은 끄고, 나중에 활용 방식을 다시 정한다.

## 4. 국내 자료 인제스션과 청킹

국내 PDF/자료 인제스션 흐름:

```text
PDF 또는 내부 자료
  ↓
텍스트 파싱
  ↓
페이지별 텍스트 정리
  ↓
RecursiveCharacterTextSplitter 청킹
  ↓
OpenAI 임베딩 생성
  ↓
Postgres 저장
```

관련 파일:

- `backend/ingest/pipeline_recursive.py`
- `backend/ingest/chunker_recursive.py`
- `backend/ingest/embedder.py`
- `backend/ingest/markdown_pipeline.py`

청킹 기본값:

- 청크 크기: 약 1,500자
- 청크 오버랩: 약 200자
- 페이지 시작/끝 정보 유지
- 청크 번호 유지
- 토큰 수 저장
- 임베딩 벡터 저장

마크다운 노트는 `markdown_pipeline.py`를 통해 `chunks_recursive`에 들어간다.
문서 타입이 `markdown`이면 답변 출처에서 서재/노트 자료로 구분할 수 있다.

## 5. 질문 처리 흐름

사용자가 `/chat`에서 질문하면 프론트는 `/api/chat`으로 요청을 보낸다.

요청 주요 값:

- `query`: 사용자 질문
- `conversation_id`: 기존 대화면 기존 ID, 새 대화면 없음
- `web_search_mode`: 웹 검색 사용 여부

대화 소유자는 요청 본문이나 쿼리스트링의 `user_id`가 아니라 서버가 발급한 httpOnly 세션 쿠키(https는 `__Host-orfa_session`, 로컬 http는 `orfa_session`)에서 도출한다. 옛 이름 `orfa_session`만 가진 https 브라우저는 같은 토큰을 새 이름으로 다시 받고 옛 쿠키는 지워진다(`SessionCookieMigrationMiddleware`, 대화 소유 유지).

관련 프론트 파일:

- `frontend/src/lib/chat-runtime.ts`
- `frontend/src/api/chat.ts`
- `frontend/src/stores/chatStore.ts`
- `frontend/src/lib/user-id.ts`

## 6. 농업 용어 확장

사용자 질문은 그대로 검색하지 않고 농업 검색에 맞게 확장한다.

예시:

```text
상추 지렁이 방제법
```

검색용 확장:

```text
상추 지렁이 방제법 토양해충 거세미나방 야도충 굼벵이 민달팽이 지제부 피해
```

관련 파일:

- `backend/chat/query_expansion.py`

이 단계의 목적:

- 농민 표현을 공식 농업 용어로 연결
- 병해충·토양·비료 관련 검색 누락 감소
- 국내 자료 검색 정확도 개선

## 7. 국내 하이브리드 검색

검색은 VPS Postgres 함수 `hybrid_search_recursive_v3`(RRF)를 사용한다.

검색 대상:

- `documents`
- `chunks_recursive`

검색 방식:

- 벡터 유사도 검색
- 텍스트 검색
- 점수 기반 정렬

관련 파일:

- `backend/chat/retriever.py`
- `backend/db/operations.py`

현재 `CHAT_RAG_BACKEND` 값이 과거처럼 `mixed`로 남아 있어도 런타임에서는 해외 요약 청크를 조회하지 않는다.
`_search_mixed()`도 현재는 국내 legacy 검색만 반환하도록 막아두었다.

## 8. LLM 리랭킹

DB 검색 결과를 그대로 쓰지 않고, LLM이 한 번 더 고른다.

흐름:

```text
국내 검색 청크 최대 20개
  ↓
각 청크 앞부분과 메타데이터 정리
  ↓
LLM 리랭킹
  ↓
최종 참고자료 10개 선택
```

관련 파일:

- `backend/chat/generator.py`
- 함수: `rerank_chunks()`

리랭킹 목적:

- 질문과 직접 관련 있는 청크 우선
- 비슷하지만 덜 맞는 자료 제거
- 답변 컨텍스트 낭비 감소

## 9. 소스 보정

리랭킹만 하면 국내 PDF 청크가 대부분을 차지할 수 있다.
그래서 검색된 국내 서재/마크다운 노트가 있으면 최종 컨텍스트에 일부 보존한다.

현재 보정 방식:

- LLM 리랭킹으로 남은 국내 PDF/매뉴얼 청크를 사용
- 검색된 국내 서재/마크다운 노트가 있으면 일부 보존
- 혹시 해외 요약 청크가 들어와도 최종 컨텍스트에서는 제외

현재 보정하지 않는 대상:

- 해외 유기농 매뉴얼 요약 청크

관련 파일:

- `backend/routers/chat.py`
- 함수: `_ensure_source_mix()`

## 10. 공식/연구성 웹 검색 보강

내부 국내 자료만으로 부족하거나 최신성이 필요한 질문은 공식·연구성 웹 검색을 보강할 수 있다.

웹 검색이 켜지는 대표 상황:

- 최신 정책/제도
- 가격/시세/출하 판단
- 병해충 발생·방제처럼 최신성이 중요한 질문
- 사용자가 웹 검색을 직접 켠 경우
- 내부 자료 검색 점수가 약한 경우

관련 파일:

- `backend/chat/search_policy.py`
- `backend/chat/web_search.py`

우선하는 출처:

- 농촌진흥청
- 농사로
- 국립농업과학원
- 농림축산식품부
- 국립농산물품질관리원
- KAMIS
- 공공데이터포털
- 법령정보
- 기상청

낮은 신뢰 출처는 배제한다.

- 블로그
- 카페
- 지식인
- 쇼핑몰
- 무근거 광고성 페이지

## 11. 답변 생성 규칙

LLM 답변은 검색된 참고자료를 바탕으로 만든다.

핵심 규칙:

- 제공된 참고자료만 근거로 답변
- 모르면 모른다고 말하기
- 추측으로 단정하지 않기
- 필요한 경우 `[1]`, `[2]`처럼 출처 번호 붙이기
- 농민이 이해하기 쉬운 표현 사용

관련 파일:

- `backend/chat/generator.py`
- `SYSTEM_PROMPT`
- `generate_stream()`

## 12. 출처 표시 방식

답변 생성 뒤에는 실제 답변에 인용된 번호만 골라서 화면에 보여준다.

예시:

```text
답변에 [1], [3]만 등장
  ↓
화면 출처 패널에는 1번과 3번 자료만 표시
```

관련 파일:

- `backend/routers/chat.py`
- 함수: `_filter_used_sources()`

출처 패널 원칙:

- 실제 인용한 출처만 표시
- 출처 패널은 기본 닫힘
- 내부 DB 식별자 노출 금지
- 농민에게 필요한 파일명/페이지/기관/링크 중심 표시

## 13. 대화 기록과 소유권

대화 기록은 서버가 발급한 서명 세션 기준으로 저장·조회한다.

프론트:

- `frontend/src/lib/user-id.ts`
- `/api/session`을 먼저 호출해 httpOnly 세션 쿠키(`__Host-orfa_session`, 로컬 http는 `orfa_session`)를 받음
- 채팅/히스토리/피드백 요청에는 `user_id` 쿼리스트링이나 본문 값을 보내지 않음
- localStorage의 `orfa_device_id`는 영농 일지 같은 기기 내 임시 저장 namespace에만 사용

백엔드:

- `backend/auth/session.py`
- `backend/chat/history.py`
- `backend/routers/chat.py`

보안 경계:

- `conversation_id`만으로 대화를 조회하지 않음
- 서명 검증된 세션에서 내부 owner id를 도출해 `user_id` 조건을 함께 확인
- 클라이언트가 보낸 `user_id` 쿼리/본문은 히스토리 권한으로 사용하지 않음
- 이 방식은 무로그인 기기 세션 보호이며, 계정 간 동기화가 필요한 정식 로그인/JWT 인증은 별도 과제

## 14. 현재 한계

현재 `/chat`은 문서 RAG 상담형이다.

아직 아닌 것:

- 채팅 중 토양검정 API 직접 호출
- 채팅 중 비료 처방 API 직접 실행
- 채팅 중 날씨 API tool 호출
- 채팅 중 시세 API tool 호출
- 해외 원문 full-text RAG

즉 현재 구조는 다음에 가깝다.

```text
질문
→ 국내 문서 검색
→ 공식 웹 검색 보강
→ 근거 기반 답변
```

다음 구조는 아직 아니다.

```text
질문
→ 필요한 API 판단
→ 토양/비료/날씨/시세 API 직접 실행
→ 결과 계산
→ 답변
```

## 15. 해외 자료를 다시 쓰려면 필요한 일

해외 자료를 다시 켜려면 지금처럼 요약 1청크를 무조건 섞는 방식보다 아래 절차가 필요하다.

1. 해외 원문 수집
   - PDF 다운로드
   - HTML 본문 수집
   - 접근 불가/저작권/라이선스 확인

2. 텍스트 추출
   - PDF 파싱
   - 필요 시 OCR
   - 목차/장/절 구조 유지

3. 본문 청킹
   - `content_kind = full_text`
   - 문서 1개당 여러 청크 생성
   - 페이지/섹션 정보 저장

4. 검색 게이트 설계
   - 일반 국내 농민 질문에는 기본 제외
   - `해외`, `미국`, `EU`, `NOP`, `USDA`, `IFOAM`, `SARE`, `국제 기준` 같은 의도가 있을 때만 검색

5. 답변 품질 평가
   - 국내-only 답변과 비교
   - 해외 자료가 실제로 인용되는지 확인
   - 국내 자료를 밀어내지 않는지 확인

## 16. 요약

현재 ORFA 챗봇은 다음 구조로 정리한다.

- 국내 ORFA 문서/노트 RAG 중심
- 해외 요약 RAG는 일단 제외
- 공식 웹 검색은 필요할 때만 보강
- LLM 리랭킹으로 참고자료 선별
- 실제 인용한 출처만 화면 표시
- 대화 기록은 브라우저 `user_id` 기준으로 분리
- 토양/비료/날씨/시세 API tool-calling은 아직 별도 단계

한마디로:

> 지금 ORFA 챗봇은 국내 농업 자료를 먼저 찾고, 부족할 때 공식 웹 자료를 덧붙여 답하는 국내 자료 중심 RAG 상담 챗봇이다.
