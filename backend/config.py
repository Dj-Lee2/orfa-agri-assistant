from pydantic import Field, field_validator
from pydantic_settings import BaseSettings
from pathlib import Path


# 2026-07-24 오너 결정 A안: 표준=luna(빠름·문헌 한정), 고급=terra(깊음·일반 지식 개방).
# (2026-07-23의 표준 terra 승격은 과잉 적용이어서 하루 만에 원복.)
# 2026-10-02 GPT-6 전환: 표준 gpt-6-luna, 고급 gpt-6-sol(gpt-6-terra는 이 계정에 없음).
DEFAULT_LLM_MODEL = "gpt-6-luna"
DEFAULT_LLM_MODEL_ADVANCED = "gpt-6-sol"
EXPECTED_EMBEDDING_DIMENSIONS = 2000


class Settings(BaseSettings):
    model_config = {
        "env_file": str(Path(__file__).parent / ".env"),
        "env_file_encoding": "utf-8",
        "extra": "ignore",
    }

    # 데이터베이스
    # Postgres 직결 (psycopg3 풀, backend/db/pool.py).
    # 예: postgresql://orfa:비밀번호@127.0.0.1:5432/orfa
    database_url: str = ""

    # 스냅샷(가격·보조사업·자재)·PDF 로컬 서빙 루트.
    # 수집기(Pi)가 같은 레이아웃(latest/*.json)으로 쓰고 rsync 로 서버에 민다.
    snapshot_dir: str = Field(
        default=str(Path(__file__).parent / "data" / "snapshots"),
        validation_alias="ORFA_SNAPSHOT_DIR",
    )
    pdf_dir: str = Field(
        default=str(Path(__file__).parent / "data" / "pdfs"),
        validation_alias="ORFA_PDF_DIR",
    )

    # OpenAI
    openai_api_key: str
    openai_timeout_seconds: float = 45.0
    openai_max_retries: int = 2
    openai_planner_max_output_tokens: int = 1_024
    openai_rerank_max_output_tokens: int = 1_024
    openai_answer_max_output_tokens: int = 4_096
    # Shared fixed-cardinality OpenAI usage metrics. Empty falls back to
    # scienceon_redis_url so production can reuse the internal Redis service.
    provider_redis_url: str = ""

    # Embedding
    embedding_model: str = "text-embedding-3-large"
    embedding_dimensions: int = 2000

    # LLM
    llm_model: str = DEFAULT_LLM_MODEL
    # 채팅 컴포저의 '고급 답변' 토글이 선택하는 상위 모델 (env LLM_MODEL_ADVANCED).
    # 새 플래그십 출시 시 env 만 바꾸면 된다.
    llm_model_advanced: str = DEFAULT_LLM_MODEL_ADVANCED

    # Chat RAG corpus
    # 한국/국내 문서 전용. 과거 "mixed"(해외 요약) 모드는 테이블 삭제로 제거됐고
    # 설정값이 남아 있어도 국내 검색만 수행한다 (env 호환용으로 필드만 유지).
    chat_rag_backend: str = "legacy"
    # RAG 청크 테이블/RPC 버전 (env RAG_TABLE_VERSION).
    # "v3" = chunks_recursive_v3 / hybrid_search_recursive_v3 (라이브 유일 버전).
    # v1(chunks_recursive)·v2 경로는 폐기 — 2026-08-26 테이블·RPC DROP 완료
    # (사전 덤프 backups/orfa-offsite/pre-drop/ 보관). 필드는 향후 v4 전환 스위치로 유지.
    rag_table_version: str = "v3"
    # Minimum vector/RPC similarity admitted into the answer context.
    # Min hybrid-search score to treat a row as a real internal match (else "자료없음"
    # instead of padding context with off-topic chunks). text-embedding-3-large @2000-dim
    # scores run low: 0.40 was too strict (common queries like "고추 진딧물" returned nothing).
    # Override live via env CHAT_RAG_MIN_SIMILARITY and codify whatever works on real queries.
    chat_rag_min_similarity: float = 0.25
    # 문헌 검색 방식(2026-10-05): rrf = 벡터 순위 + 어휘(조사 뗀 낱말·IDF) 순위 RRF 융합
    # (hybrid_search_rrf_v3) → 후보 30개를 LLM 리랭크(본문 600자) → 관련도 하한으로 거름.
    # legacy = 예전 hybrid_search_recursive_v3 + 유사도 하한 + 조건부 리랭크.
    # 롤백: env CHAT_RAG_RETRIEVAL=legacy + 재기동. 설계·평가: docs/rag-retrieval-2026-10.md
    chat_rag_retrieval: str = "rrf"
    # rrf 모드 리랭커 모델(비우면 LLM_MODEL). 리랭크 점수(0~10)가 이 값 미만인 조각은
    # 답변 근거에서 뺀다 — 무관한 조각이 자리만 채우지 않게.
    chat_rerank_model: str = ""
    chat_rerank_min_score: float = 2.0
    # Token budgets for the final chat prompt. These are prompt-context budgets, not
    # model max tokens; over-budget context/history is dropped or tail-trimmed before
    # the OpenAI streaming request is made.
    chat_context_max_tokens: int = 12000
    chat_history_max_tokens: int = 2500
    # 챗 function calling(사이드바 실시간 조회 도구) 스위치 — 장애 시 env
    # CHAT_TOOLS_ENABLED=0 으로 즉시 끈다 (backend/chat/tools.py).
    chat_tools_enabled: bool = True
    # RAG 게이트(3안, 2026-08-12): planner가 문헌 검색 필요성까지 판단해 순수
    # 실시간 조회 질문에서 RAG·웹 검색을 건너뛴다. env CHAT_RAG_GATE_ENABLED=0
    # 이면 기존처럼 매 질문 RAG 실행 (tools.should_run_rag).
    chat_rag_gate_enabled: bool = True
    # 작기 캘린더(Farmdure GDD 엔진) 킬스위치 — env CALENDAR_ENABLED=0 이면
    # /api/calendar 가 404 를 반환하고 프론트 메뉴가 숨는다 (backend/routers/calendar.py).
    calendar_enabled: bool = True
    # 작기 캘린더 지역 반영(2단계) 킬스위치 — env CALENDAR_REGION_ENABLED=0 이면
    # region 파라미터가 다시 400, meta.region.enabled=false 로 돌아가 전국 평년 곡선만
    # 쓴다. 기본 켜짐(1). 롤백은 env 한 줄 + 재기동 (backend/routers/calendar.py).
    calendar_region_enabled: bool = True
    # 작기 캘린더 기온 자료 창(2026-10-04): recent15 = 최근 15년 이동 평년(매년 1월 재생성,
    # calendar_engine/data/recent15/) · wmo30 = 1991–2020 고정 평년(대조용). env
    # CALENDAR_NORMALS=wmo30 이면 예전 곡선으로 즉시 되돌아간다. recent15 산출물이 없으면
    # 설정과 무관하게 wmo30 을 쓰고 meta.weather 에 그 사실을 적는다.
    calendar_normals: str = "recent15"
    # 올해 모드(실측+예보+평년) 실측 저장 폴더. 비우면 `<snapshot_dir>/calendar-obs`
    # (운영 /data/snapshots/calendar-obs — 수집기 collect_calendar_obs.py 가 매일 새벽 채운다).
    calendar_obs_dir: str = Field(default="", validation_alias="CALENDAR_OBS_DIR")
    # 작기 캘린더 계산 로직 판(2026-10-04 3단계): v2 = 단일 사인법 + 벼 온도×일장(dvr) 모형
    # (parameters_v2.yaml), v1 = 팜두레 원본(평균법·벼 m3 수식, parameters.yaml). env CALENDAR_LOGIC=v1 롤백.
    calendar_logic: str = "v2"

    # TTS(답변 읽어주기): models.list() 실측 기준 gpt-4o-mini-tts 사용 가능(2026-07-24).
    # tts-1 대비 다국어 품질·instructions 톤 제어 우수, 비용 동급. env TTS_MODEL/TTS_VOICE 로 교체.
    tts_model: str = "gpt-4o-mini-tts"
    tts_voice: str = "nova"

    # Chat/session security
    orfa_session_secret: str = ""
    # https에서는 __Host-orfa_session 쿠키를 쓴다. 옛 이름(orfa_session)만 가진 브라우저는 같은 토큰으로
    # 옮겨 준다(대화 소유 유지). 옮김이 거의 끝나면(쿠키 수명 180일) False로 꺼서 옛 이름을 더는 받지 않는다.
    orfa_session_accept_legacy_cookie: bool = True

    # Public API rate limits. ScienceON uses IP + signed session together;
    # the provider-wide budget is consumed only for uncached KISTI calls.
    rate_limit_enabled: bool = True
    # Only these immediate peers may supply X-Forwarded-For. The production
    # Docker gateway is 172.18.0.1; override if the Compose network changes.
    rate_limit_trusted_proxy_hosts: str = "127.0.0.1,::1,172.18.0.1"
    rate_limit_session_per_minute: int = 30
    rate_limit_chat_per_minute: int = 30
    rate_limit_audio_per_minute: int = 12
    rate_limit_dashboard_per_minute: int = 180
    rate_limit_scienceon_per_minute: int = 20
    rate_limit_scienceon_global_per_minute: int = 20
    rate_limit_openai_global_per_minute: int = 120
    rate_limit_openai_tokens_per_day: int = 5_000_000
    rate_limit_openai_speech_chars_per_day: int = 200_000
    rate_limit_openai_transcription_bytes_per_day: int = 500_000_000

    # Request body limits
    orfa_max_request_body_bytes: int = 1 * 1024 * 1024
    orfa_max_audio_request_body_bytes: int = 16 * 1024 * 1024

    # CORS: comma-separated origins for optional external frontends/admin tools.
    orfa_cors_origins: str = ""

    # Chat web-search supplement
    web_search_enabled: bool = True
    web_search_timeout: float = 4.0
    web_search_max_results: int = 4

    # ScienceON(KISTI) public search proxy. Runtime auth file must contain only
    # data-call credentials, not the host refresh credential store.
    scienceon_runtime_auth_file: str = ""
    # Optional Redis URL for provider-wide quota + bounded metrics across workers/replicas.
    # Empty keeps the existing single-process fallback for local development.
    scienceon_redis_url: str = ""
    scienceon_endpoint_url: str = "https://apigateway.kisti.re.kr/openapicall.do"
    scienceon_timeout_seconds: float = 8.0
    scienceon_max_retries: int = 2

    @field_validator("llm_model", mode="before")
    @classmethod
    def validate_llm_model(cls, value: object) -> str:
        if value is None:
            return DEFAULT_LLM_MODEL
        model = str(value).strip()
        if not model or model.upper() in {"YOUR_MODEL", "YOUR_LLM_MODEL", "CHANGE_ME"}:
            return DEFAULT_LLM_MODEL
        return model

    @field_validator("llm_model_advanced", mode="before")
    @classmethod
    def validate_llm_model_advanced(cls, value: object) -> str:
        if value is None:
            return DEFAULT_LLM_MODEL_ADVANCED
        model = str(value).strip()
        if not model or model.upper().startswith("YOUR_"):
            return DEFAULT_LLM_MODEL_ADVANCED
        return model

    @field_validator("embedding_dimensions")
    @classmethod
    def validate_embedding_dimensions(cls, value: int) -> int:
        if value != EXPECTED_EMBEDDING_DIMENSIONS:
            raise ValueError(
                "embedding_dimensions must match the Postgres vector column dimension "
                f"({EXPECTED_EMBEDDING_DIMENSIONS})"
            )
        return value

    @field_validator("rag_table_version", mode="before")
    @classmethod
    def validate_rag_table_version(cls, value: object) -> str:
        version = (str(value).strip().lower() if value is not None else "v3") or "v3"
        if version not in {"v3"}:
            raise ValueError('rag_table_version must be "v3"')
        return version

    @field_validator("chat_rag_min_similarity")
    @classmethod
    def validate_chat_rag_min_similarity(cls, value: float) -> float:
        if not 0 <= value <= 1:
            raise ValueError("chat_rag_min_similarity must be between 0 and 1")
        return value

    @field_validator("chat_rag_retrieval", mode="before")
    @classmethod
    def validate_chat_rag_retrieval(cls, value: object) -> str:
        mode = (str(value).strip().lower() if value is not None else "rrf") or "rrf"
        if mode not in {"rrf", "legacy"}:
            raise ValueError('chat_rag_retrieval must be "rrf" or "legacy"')
        return mode

    @field_validator("chat_rerank_min_score")
    @classmethod
    def validate_chat_rerank_min_score(cls, value: float) -> float:
        if not 0 <= value <= 10:
            raise ValueError("chat_rerank_min_score must be between 0 and 10")
        return value

    @field_validator("chat_context_max_tokens", "chat_history_max_tokens")
    @classmethod
    def validate_chat_token_budgets(cls, value: int) -> int:
        if value <= 0:
            raise ValueError("chat token budgets must be positive")
        return value

    @field_validator(
        "rate_limit_session_per_minute",
        "rate_limit_scienceon_per_minute",
        "rate_limit_scienceon_global_per_minute",
        "rate_limit_openai_global_per_minute",
        "rate_limit_openai_tokens_per_day",
        "rate_limit_openai_speech_chars_per_day",
        "rate_limit_openai_transcription_bytes_per_day",
        "openai_planner_max_output_tokens",
        "openai_rerank_max_output_tokens",
        "openai_answer_max_output_tokens",
    )
    @classmethod
    def validate_scienceon_rate_limits(cls, value: int) -> int:
        if value <= 0:
            raise ValueError("provider rate and output limits must be positive")
        return value

    @field_validator("scienceon_timeout_seconds")
    @classmethod
    def validate_scienceon_timeout(cls, value: float) -> float:
        if value <= 0:
            raise ValueError("scienceon_timeout_seconds must be positive")
        return value

    @field_validator("scienceon_max_retries")
    @classmethod
    def validate_scienceon_retries(cls, value: int) -> int:
        if value <= 0:
            raise ValueError("scienceon_max_retries must be positive")
        return value

settings = Settings()
