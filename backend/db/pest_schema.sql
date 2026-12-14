-- 병해충/잡초 정보 테이블
CREATE TABLE IF NOT EXISTS pests (
    id SERIAL PRIMARY KEY,
    crop_name TEXT NOT NULL,          -- 작물명 (예: 배추, 토마토)
    pest_name TEXT NOT NULL,          -- 병해충명 (예: 역병, 진딧물)
    summary TEXT,                     -- 요약글
    sections JSONB DEFAULT '[]',      -- [{title, content}, ...] 형태의 상세 정보
    registered_at DATE,               -- 원본 등록일
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 검색용 인덱스
CREATE INDEX IF NOT EXISTS idx_pests_crop ON pests (crop_name);
CREATE INDEX IF NOT EXISTS idx_pests_pest ON pests (pest_name);
CREATE INDEX IF NOT EXISTS idx_pests_fts ON pests
    USING GIN (to_tsvector('simple', crop_name || ' ' || pest_name || ' ' || COALESCE(summary, '')));

-- 병해충 데이터도 브라우저에서 DB로 직접 공개하지 않고
-- FastAPI 백엔드 API를 통해 필요한 필드만 제공한다.
ALTER TABLE pests ENABLE ROW LEVEL SECURITY;
ALTER TABLE pests FORCE ROW LEVEL SECURITY;
