-- chunks_recursive_v3: 최고성능 재구축 청크 테이블 (2026-07-10 설계)
--
-- v2 대비 추가: 페이지 전면 복원, doc_year/doc_organization, chunk_kind(표 식별),
-- pests/materials/keywords 배열(한국어 키워드 검색 보강 — fts에 합산 색인),
-- RPC에 최신연도·신뢰도 소량 보정 파라미터(기본값 0이면 v2 스코어링과 동치).
--
-- 적용: VPS Postgres에 psql로 실행. 멱등이라 재실행 안전.
-- 라이브(v1)와 v2는 건드리지 않는다. 전환은 env RAG_TABLE_VERSION=v3.

create extension if not exists vector;

create table if not exists chunks_recursive_v3 (
    id uuid primary key default gen_random_uuid(),
    document_id uuid not null,
    chunk_index int not null,
    content text not null,
    context_header text,
    section_path text[],
    topic text,
    crop text[],
    trust_level text,
    source_url text,
    source_title text,
    page_start int,
    page_end int,
    token_count int,
    -- v3 신규 메타
    doc_year int,
    doc_organization text,
    chunk_kind text default 'body',  -- body | table | toc | boilerplate
    pests text[] default '{}',
    materials text[] default '{}',
    keywords text[] default '{}',
    embedding vector(2000),
    created_at timestamptz default now(),
    unique (document_id, chunk_index)
);

-- 하이브리드 검색용 full-text 컬럼.
-- v2와 달리 keywords/pests/materials 배열을 합산 색인해 한국어 조사 변형·동의어에
-- 강한 키워드 매칭을 확보한다 (simple 사전 한계 보완).
alter table chunks_recursive_v3
    add column if not exists fts tsvector
    generated always as (
        to_tsvector('simple',
            coalesce(context_header, '') || ' ' || coalesce(content, ''))
        -- array_to_string은 STABLE이라 generated column 불가(42P17 실측) —
        -- IMMUTABLE인 array_to_tsvector로 엔티티 배열을 lexeme으로 직접 합산.
        || array_to_tsvector(coalesce(keywords,'{}') || coalesce(pests,'{}') || coalesce(materials,'{}'))
    ) stored;

-- 인덱스 (v2 동일 방식 + 신규 배열 GIN)
-- 벡터 HNSW 색인은 두지 않는다 — 운영 규모(8.4만 행·2000차원·후보 250)에서는 정확 탐색이 같거나 빨랐다
-- (2026-10-20 실측, backend/db/hybrid_search_rrf_v3.sql 머리 주석).

create index if not exists chunks_recursive_v3_fts_idx
    on chunks_recursive_v3 using gin (fts);

create index if not exists chunks_recursive_v3_document_id_idx
    on chunks_recursive_v3 (document_id);

create index if not exists chunks_recursive_v3_crop_idx
    on chunks_recursive_v3 using gin (crop);
create index if not exists chunks_recursive_v3_pests_idx
    on chunks_recursive_v3 using gin (pests);
create index if not exists chunks_recursive_v3_materials_idx
    on chunks_recursive_v3 using gin (materials);
create index if not exists chunks_recursive_v3_topic_idx
    on chunks_recursive_v3 (topic);
create index if not exists chunks_recursive_v3_trust_level_idx
    on chunks_recursive_v3 (trust_level);
create index if not exists chunks_recursive_v3_chunk_kind_idx
    on chunks_recursive_v3 (chunk_kind);

-- 하이브리드 검색 RPC.
-- 기본 스코어링은 v2와 동일(벡터 0.7 + 텍스트 0.3). recency_weight/trust_weight가
-- 0이면 v2와 완전 동치. 양수면 최신연도·신뢰도(L1>L2>L3)에 소량 가산해
-- 동점·근접 순위만 미세 조정한다 (recall 왜곡 방지를 위해 기본 0.01).
create or replace function hybrid_search_recursive_v3(
    query_embedding vector(2000),
    query_text text,
    match_count int default 10,
    match_threshold float default 0.0,
    vector_weight float default 0.7,
    text_weight float default 0.3,
    recency_weight float default 0.01,
    trust_weight float default 0.01,
    filter_crop text[] default null,
    filter_topic text[] default null
)
returns table (
    id uuid,
    document_id uuid,
    chunk_index int,
    content text,
    context_header text,
    section_path text[],
    topic text,
    crop text[],
    trust_level text,
    source_url text,
    source_title text,
    page_start int,
    page_end int,
    doc_year int,
    doc_organization text,
    chunk_kind text,
    pests text[],
    materials text[],
    similarity float
)
language plpgsql
as $$
begin
    return query
    with vector_results as (
        select
            c.id, c.document_id, c.chunk_index, c.content, c.context_header,
            c.section_path, c.topic, c.crop, c.trust_level, c.source_url,
            c.source_title, c.page_start, c.page_end, c.doc_year,
            c.doc_organization, c.chunk_kind, c.pests, c.materials,
            1 - (c.embedding <=> query_embedding) as vector_score
        from chunks_recursive_v3 c
        where (filter_crop is null or c.crop && filter_crop)
          and (filter_topic is null or c.topic = any(filter_topic))
        order by c.embedding <=> query_embedding
        limit match_count * 2
    ),
    text_results as (
        select
            c.id as tid,
            ts_rank(c.fts, websearch_to_tsquery('simple', query_text)) as text_score
        from chunks_recursive_v3 c
        where c.fts @@ websearch_to_tsquery('simple', query_text)
          and (filter_crop is null or c.crop && filter_crop)
          and (filter_topic is null or c.topic = any(filter_topic))
        limit match_count * 2
    )
    select
        v.id, v.document_id, v.chunk_index, v.content, v.context_header,
        v.section_path, v.topic, v.crop, v.trust_level, v.source_url,
        v.source_title, v.page_start, v.page_end, v.doc_year,
        v.doc_organization, v.chunk_kind, v.pests, v.materials,
        (vector_weight * v.vector_score +
         text_weight * coalesce(t.text_score, 0) +
         -- 최신연도 보정: 2000년→0, 2026년→recency_weight (선형)
         recency_weight * greatest(0, least(1, (coalesce(v.doc_year, 2000) - 2000) / 26.0)) +
         -- 신뢰도 보정: L1=1.0, L2=0.5, L3=0
         trust_weight * (case v.trust_level when 'L1' then 1.0 when 'L2' then 0.5 else 0.0 end)
        )::float as similarity
    from vector_results v
    left join text_results t on v.id = t.tid
    where (vector_weight * v.vector_score +
           text_weight * coalesce(t.text_score, 0)) >= match_threshold
    order by similarity desc
    limit match_count;
end;
$$;

-- 백엔드 전용 posture (v2와 동일)
alter table chunks_recursive_v3 enable row level security;
alter table chunks_recursive_v3 force row level security;

revoke all on chunks_recursive_v3 from public;
revoke execute on function hybrid_search_recursive_v3(vector(2000), text, int, float, float, float, float, float, text[], text[]) from public;

-- 적용 후 검증:
-- select count(*) from chunks_recursive_v3;
-- select proname from pg_proc where proname = 'hybrid_search_recursive_v3';
