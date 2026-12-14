"use strict";
const assert = require("node:assert/strict");
const { guides, search } = require("./app.js");

assert.equal(new Set(guides.map(g => g.id)).size, guides.length);
for (const guide of guides) {
  for (const section of guide.sections) {
    const hits = search(section.question);
    assert.ok(hits.some(h => h.guide === guide && h.section === section));
    for (const hit of hits) assert.ok(hit.guide.sections.includes(hit.section));
  }
}
assert.ok(search("토마토 물 주기").every(h => h.guide.title.includes("토마토")));
assert.ok(search("토마토 물 주기").length >= 2);
assert.ok(search("관수").length > 1);
assert.ok(search("흙 속").length);
assert.deepEqual(search("오이").map(hit => hit.guide.id), ["05", "05"]);
assert.equal(search("토마토 물은 언제 주나요?").length, 2);
assert.equal(search("고추 잎이 노래요")[0].guide.id, "02");
for (const q of ["", "  ?", "감귤 시세", "토마토 가격", "사과 물주기", "농약 처방", "<script>"]) {
  assert.deepEqual(search(q), []);
}
console.log("통과: 예시 질문, 원문 연결, 검색어 조합, 범위 밖 질문");
