"""ORFA RAG 품질 평가 — 운영 경로로 답변을 만들고 DeepEval·RAGAS로 채점한다.

실행 단위(모두 운영 서버 사이드카 컨테이너 안, 공유 한도 분리):
  build_dataset  시드 질문 → 핵심사실·참고답변 보강 + 조각 기반 합성 질문 → eval_set JSON
  run_pipeline   eval_set → 운영 코드 경로(planner·도구·RRF·리랭크·생성)로 답변 JSON
  score_deepeval 답변 JSON → DeepEval 지표(충실성·문맥 정밀/재현·G-Eval 루브릭 6종)
  score_ragas    답변 JSON → RAGAS 지표(faithfulness·context precision/recall·factual correctness)
  scorecard      두 결과 → 스코어카드(JSON + Markdown)
"""
