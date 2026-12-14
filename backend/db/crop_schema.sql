-- 작물재배 정보 테이블
CREATE TABLE IF NOT EXISTS crops (
    id SERIAL PRIMARY KEY,
    crop_name TEXT NOT NULL,          -- 작물명 (예: 벼, 콩, 사과)
    variety_name TEXT NOT NULL,       -- 품종명 (예: 올 밀, 미랑)
    summary TEXT,                     -- 요약글
    sections JSONB DEFAULT '[]',      -- [{title, content}, ...] 형태의 상세 정보
    registered_at DATE,               -- 원본 등록일
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 검색용 인덱스
CREATE INDEX IF NOT EXISTS idx_crops_crop ON crops (crop_name);
CREATE INDEX IF NOT EXISTS idx_crops_variety ON crops (variety_name);
CREATE INDEX IF NOT EXISTS idx_crops_fts ON crops
    USING GIN (to_tsvector('simple', crop_name || ' ' || variety_name || ' ' || COALESCE(summary, '')));

-- 작물 데이터도 브라우저에서 DB로 직접 공개하지 않고
-- FastAPI 백엔드 API를 통해 필요한 필드만 제공한다.
ALTER TABLE crops ENABLE ROW LEVEL SECURITY;
ALTER TABLE crops FORCE ROW LEVEL SECURITY;
