-- 대화 히스토리 테이블 (VPS Postgres에 psql로 적용, 멱등)

CREATE TABLE IF NOT EXISTS conversations (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    title TEXT,
    user_id TEXT NOT NULL DEFAULT 'anonymous',
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    sources JSONB,
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation
    ON messages(conversation_id, created_at);

CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
    ON conversations(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_updated
    ON conversations(updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_answer_feedback (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
    assistant_message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL DEFAULT 'anonymous',
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    sources JSONB,
    rating TEXT CHECK (rating IN ('positive', 'negative')),
    rated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE (assistant_message_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_answer_feedback_conversation
    ON chat_answer_feedback(conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_answer_feedback_rating
    ON chat_answer_feedback(rating, rated_at DESC)
    WHERE rating IS NOT NULL;

-- 브라우저는 DB에 직접 붙지 않고 FastAPI 백엔드를 통해서만 읽고 쓴다.
-- RLS를 켜 두어 다른 DB 역할이 실수로 표를 직접 읽지 못하게 한다(소유자인 백엔드는 그대로).
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_answer_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
ALTER TABLE chat_answer_feedback FORCE ROW LEVEL SECURITY;
