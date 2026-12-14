// 대시보드 API 배럴 — 기존 `api/dashboard` import 경로를 그대로 유지한다.
// 구현은 도메인별 파일로 분리 (2026-07-22 리팩토링 B5). core.ts는 내부 전용이라 재수출하지 않는다.
export * from './weather'
export * from './crops'
export * from './address'
export * from './soil'
export * from './fertilizer'
export * from './farm'
export * from './materials'
export * from './documents'
export * from './calendar'
