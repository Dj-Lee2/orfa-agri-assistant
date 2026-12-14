-- RAG 검색 v3-RRF (2026-10-05): 벡터 순위 + 어휘(IDF 가중 접두 일치) 순위를 RRF로 합친다.
--
-- 왜: 기존 hybrid_search_recursive_v3 는 벡터 상위 2N 에만 FTS 점수를 붙이고(FTS로만
-- 찾은 조각은 버림), websearch_to_tsquery('simple') 가 모든 낱말 AND 라 조사 붙은 구어체
-- 질문(예: '고추에 진딧물이 생겼어요')은 FTS 0건이었다. 합성 평가 580질의 Hit@10
-- 0.49 → 0.76 (리랭크 전).
--
-- - lexical_terms: 앱(backend/chat/lexical.py)이 조사·어미를 떼어 만든 낱말 배열.
--   각 낱말을 접두 일치(term:*)로 찾고, 문서 빈도로 IDF(BM25식) 가중해 더한다.
-- - 벡터 후보는 HNSW 대신 정확 거리로 뽑는다(8.4만 행 ≈0.4초). 2026-10-20 HNSW(m16·ef_construction200,
--   1.3GB)를 넣어 봤으나 후보 250개·ef_search 250에서는 planner가 늘 순차 탐색을 골랐고, 강제로 써도
--   0.43~0.67초로 더 빠르지 않아(shared_buffers 128MB) 색인을 지웠다. 다시 넣기 전에 EXPLAIN ANALYZE로 확인할 것.
-- - similarity 는 기존 RPC 와 같은 혼합 점수(웹 검색 정책 임계값 호환), 순서는 rrf_score.
-- 기존 hybrid_search_recursive_v3 는 그대로 둔다(env CHAT_RAG_RETRIEVAL=legacy 롤백).

create or replace function hybrid_search_rrf_v3(
    query_embedding vector(2000),
    lexical_terms text[],
    query_text text default '',
    match_count int default 30,
    vector_candidates int default 100,
    lexical_candidates int default 100,
    rrf_k int default 20,
    vector_weight float default 1.0,
    lexical_weight float default 1.0
)
returns table (
    id uuid, document_id uuid, chunk_index int, content text, context_header text,
    section_path text[], topic text, crop text[], trust_level text, source_url text,
    source_title text, page_start int, page_end int, doc_year int, chunk_kind text,
    similarity float, rrf_score float, vector_rank int, lexical_rank int
)
language plpgsql
as $$
declare
    n_total float8;
begin
    select greatest(c.reltuples, 1) into n_total from pg_class c where c.oid = 'chunks_recursive_v3'::regclass;
    return query
    with vec as materialized (
        select v.id, (row_number() over (order by v.d))::int as rnk
        from (
            select c.id, (c.embedding <=> query_embedding) + 0 as d
            from chunks_recursive_v3 c
            order by 2
            limit vector_candidates
        ) v
    ),
    terms as materialized (
        select distinct to_tsquery('simple', quote_literal(t.term) || ':*') as tq
        from unnest(coalesce(lexical_terms, '{}'::text[])) as t(term)
        where t.term ~ '^[0-9A-Za-z가-힣]{2,30}$'
    ),
    weights as materialized (
        select terms.tq, ln(1 + (n_total - df.n + 0.5) / (df.n + 0.5))::float8 as idf
        from terms
        cross join lateral (
            select count(*)::float8 as n from chunks_recursive_v3 c where c.fts @@ terms.tq
        ) df
        where df.n > 0
    ),
    lex as materialized (
        select s.id, (row_number() over (order by s.score desc, s.id))::int as rnk
        from (
            select c.id, sum(w.idf) as score
            from chunks_recursive_v3 c
            join weights w on c.fts @@ w.tq
            group by c.id
            order by score desc, c.id
            limit lexical_candidates
        ) s
    ),
    fused as (
        select coalesce(v.id, l.id) as fid,
               (coalesce(vector_weight / (rrf_k + v.rnk), 0)
                + coalesce(lexical_weight / (rrf_k + l.rnk), 0))::float8 as fscore,
               v.rnk as vr, l.rnk as lr
        from vec v
        full outer join lex l on v.id = l.id
        order by 2 desc
        limit match_count
    )
    select c.id, c.document_id, c.chunk_index, c.content, c.context_header, c.section_path,
           c.topic, c.crop, c.trust_level, c.source_url, c.source_title, c.page_start,
           c.page_end, c.doc_year, c.chunk_kind,
           (0.7 * (1 - (c.embedding <=> query_embedding))
            + 0.3 * coalesce(ts_rank(c.fts, websearch_to_tsquery('simple', coalesce(query_text, ''))), 0)
            + 0.01 * greatest(0, least(1, (coalesce(c.doc_year, 2000) - 2000) / 26.0))
            + 0.01 * (case c.trust_level when 'L1' then 1.0 when 'L2' then 0.5 else 0.0 end))::float as similarity,
           f.fscore as rrf_score, f.vr as vector_rank, f.lr as lexical_rank
    from fused f
    join chunks_recursive_v3 c on c.id = f.fid
    order by f.fscore desc, c.id;
end;
$$;
