"use strict";

// 예시 문서의 각 문단을 답변과 원문에서 함께 사용한다.
const guides = [
  {
    id: "01", title: "토마토 물주기 관찰표", tags: "토마토 관수 물주기 수분",
    sections: [
      { question: "토마토 물주기 전에 무엇을 볼까요?", title: "흙의 상태",
        text: "물주기 전에는 겉흙과 그 아래 흙을 나눠 살펴보세요. 겉은 말랐지만 흙 속은 촉촉하다면 두 상태를 따로 적어 두세요." },
      { question: "토마토에 물을 준 뒤에는 어디를 확인하나요?", title: "물이 닿은 자리",
        text: "같은 줄의 첫 포기와 끝 포기 주변을 비교해 보세요. 물이 고인 자리와 여전히 마른 자리를 표시하면 다음에 같은 곳을 다시 살필 수 있어요." }
    ]
  },
  {
    id: "02", title: "고추 잎 사진 기록법", tags: "고추 잎 사진 증상",
    sections: [
      { question: "고추 잎이 노래졌어요. 어떻게 찍을까요?", title: "색이 달라진 잎",
        text: "노란 잎이 위쪽에 있는지 아래쪽에 있는지 보이도록 포기 전체를 찍으세요. 그다음 잎의 앞면과 뒷면을 같은 빛에서 찍어 두세요." },
      { question: "고추 잎 반점은 어떻게 기록하나요?", title: "반점의 모양과 분포",
        text: "반점이 보이는 잎 옆에 자를 대고 사진을 찍으세요. 잎 가장자리와 가운데 중 어디에 흔적이 있는지, 이웃 포기에도 보이는지 적어 두세요." }
    ]
  },
  {
    id: "03", title: "상추 하우스 환기 노트", tags: "상추 하우스 시설 환기 온실",
    sections: [
      { question: "상추 하우스 환기 전에 뭘 적을까요?", title: "창을 열기 전",
        text: "입구와 안쪽에서 비닐에 맺힌 물방울과 잎 표면의 젖은 정도를 각각 확인하세요. 창을 열기 전의 상태라고 표시해 두세요." },
      { question: "환기 뒤에는 어떻게 비교하나요?", title: "창을 닫은 뒤",
        text: "어느 쪽 창을 열었는지와 열어 둔 시간을 적으세요. 처음 본 위치에서 물방울과 잎의 상태를 다시 기록해 전후를 비교하세요." }
    ]
  },
  {
    id: "04", title: "비 온 뒤 밭 배수 지도", tags: "배수 장마 비온뒤 물고임 빗물 배수로",
    sections: [
      { question: "비 온 뒤 물이 고인 곳은 어떻게 표시하나요?", title: "밭의 기준점",
        text: "밭 입구와 고랑을 간단히 그린 뒤 물이 고인 곳을 동그라미로 표시하세요. 물이 빠져나가는 방향을 봤다면 화살표를 더하세요." },
      { question: "배수 상태를 다시 살필 때는요?", title: "고인 물의 변화",
        text: "처음 그린 지도에 남은 물의 경계를 다른 선으로 덧그리세요. 두 번 살펴본 시각과 중간에 비가 더 왔는지도 함께 적으세요." }
    ]
  },
  {
    id: "05", title: "오이 모종 물주기 메모", tags: "오이 모종 육묘 물주기 관수",
    sections: [
      { question: "오이 모종에 물을 주기 전 무엇을 보나요?", title: "모종판의 위치",
        text: "모종판의 가장자리와 가운데에서 한 칸씩 골라 흙의 젖은 정도를 적으세요. 비교한 칸은 작은 표식으로 남겨 두세요." },
      { question: "오이 모종 물주기 뒤 무엇을 기록하나요?", title: "칸마다 다른 모습",
        text: "표시한 칸을 다시 보고 물이 밑으로 흘러나온 곳과 흙 표면에 남아 있는 곳을 구분하세요. 잎이 처진 칸은 별도로 표시하세요." }
    ]
  },
  {
    id: "06", title: "토양 검정 의뢰 메모", tags: "토양 검정 토양검사 시료 흙검사",
    sections: [
      { question: "토양 시료가 섞이지 않게 표시하려면요?", title: "봉투와 지도 연결",
        text: "구역마다 다른 번호를 정하고 시료 봉투와 밭 그림에 같은 번호를 적으세요. 채취 위치가 다른 흙은 구분해 표시하세요." },
      { question: "토양 검정을 맡기기 전에 무엇을 물어보나요?", title: "접수 전 확인",
        text: "재배 중인 작물과 지난 작업을 적어 두세요. 필요한 흙의 양, 채취 깊이와 포장 방법은 의뢰할 곳에 먼저 확인하세요." }
    ]
  }
];

const entries = guides.flatMap(guide => guide.sections.map((section, index) => ({ guide, section, index })));
function normalize(text) {
  return text.normalize("NFC").toLowerCase()
    .replace(/물[을은]?\s*(?:언제\s*)?주(?:기|는|려면|면|나요|고|세요)|관수/g, "물주기")
    .replace(/흙\s*속/g, "흙속").replace(/노래요/g, "노란")
    .replace(/비\s*온\s*뒤/g, "비온뒤").replace(/노랗|누렇|노란|노래졌/g, "노란")
    .replace(/토양\s*검사/g, "토양검사").trim();
}

// 문서 순서를 유지한다. 문맥을 추측하지 않고 모든 검색어가 일치해야 한다.
function search(input) {
  const q = normalize(input);
  const exact = entries.filter(e => normalize(e.section.question) === q);
  if (exact.length) return exact;
  const terms = (q.match(/[가-힣a-z0-9]+/g) || [])
    .map(word => word === "오이" ? word : word.replace(/(에서는|에는|에서|으로|인가요|은|는|을|를|이|가|에|도|의|와|과|요)$/, ""))
    .filter(word => word && !/^(어떻게|언제|무엇|뭐|뭘|알려줘|알려주세요|하나요|하나|해|할까|할까요|좋을까|주세요|좀|어디|해야|하죠|궁금해|대해)$/.test(word));
  if (!terms.length) return [];
  return entries.filter(({ guide, section }) => {
    const body = normalize([guide.tags, guide.title, section.title, section.question, section.text].join(" "));
    return terms.every(term => body.includes(term));
  });
}

if (typeof module !== "undefined") module.exports = { guides, search };
if (typeof document !== "undefined") start();

function start() {
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const input = $("question");
  const reader = $("reader");
  const examples = ["토마토 물주기", "고추 잎 반점", "상추 환기", "밭 배수", "토양 검정"];

  function openBook(entry) {
    const { guide, index } = entry;
    $("bookTitle").textContent = `${guide.id} · ${guide.title}`;
    $("pages").replaceChildren();
    guide.sections.forEach((section, i) => {
      const part = el("section", undefined, i === index ? "marked" : "");
      part.append(el("h3", `${i + 1}절 · ${section.title}`), el("p", section.text));
      const ask = el("button", section.question + " →", "related");
      ask.onclick = () => { reader.close(); submit(section.question); };
      part.append(ask);
      $("pages").append(part);
    });
    reader.showModal();
    reader.scrollTop = 0;
    if (index !== undefined) reader.querySelector(".marked").scrollIntoView({ block: "nearest" });
  }

  function submit(query, move = true) {
    input.value = query;
    $("error").textContent = "";
    input.removeAttribute("aria-invalid");
    const hits = search(query);
    $("answers").replaceChildren();
    $("heading").textContent = query;
    $("count").textContent = `근거 ${hits.length}건`;
    $("empty").hidden = hits.length > 0;
    document.querySelectorAll("#examples button").forEach(btn => {
      btn.setAttribute("aria-pressed", String(btn.textContent === query));
    });
    for (const { guide, section, index } of hits) {
      const block = el("section");
      const cite = el("button", `[${guide.id}-${index + 1}] ${guide.title} · ${index + 1}절 ↗`, "citation");
      cite.onclick = () => openBook({ guide, index });
      block.append(el("h3", section.title), el("p", section.text), cite);
      $("answers").append(block);
    }
    $("status").textContent = `${query}, 일치하는 예시 문단 ${hits.length}개`;
    if (move) {
      $("heading").focus({ preventScroll: true });
      $("result").scrollIntoView({ block: "nearest" });
    }
  }

  for (const query of examples) {
    const btn = el("button", query);
    btn.onclick = () => submit(query);
    $("examples").append(btn);
  }
  for (const guide of guides) {
    const btn = el("button");
    btn.append(el("span", guide.id), guide.title, el("b", "↗"));
    btn.onclick = () => openBook({ guide });
    $("list").append(btn);
  }
  $("ask").onsubmit = event => {
    event.preventDefault();
    if (!input.value.trim()) {
      input.setAttribute("aria-invalid", "true");
      $("error").textContent = "검색할 질문이나 단어를 입력하세요.";
      input.focus();
      return;
    }
    submit(input.value.trim());
  };
  input.oninput = () => { input.removeAttribute("aria-invalid"); $("error").textContent = ""; };
  $("retry").onclick = () => { input.focus(); input.select(); };
  $("helpBtn").onclick = () => $("help").showModal();
  $("libraryBtn").onclick = () => {
    $("libraryTitle").focus();
    $("library").scrollIntoView({ block: "nearest" });
  };
  submit(examples[0], false);
  input.value = "";
}
