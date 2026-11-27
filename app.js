/* VOCABOX (JLPT) — 웹앱 본체
   - 단어 데이터: 처음 한 번 파일에서 불러와 IndexedDB에 저장 (웹 페이지에는 단어 데이터 없음)
   - 학습 기록: localStorage
   - 손글씨 채점: KanjiCanvas (iPhone 안에서만 동작) — 한 칸에 한 글자 */
"use strict";

const ROUND = 20;          // 한 회차 문제 수
const REVIEW_MAX = 4;      // 레벨 학습에 섞는 오답 단어 수 (최대)
const TOP_N = 10;          // 글자마다 인식 후보 몇 개까지 정답으로 볼지
const LEVELS = ["N5", "N4", "N3", "N2", "N1"];
const LV = {   // c: 옅은 바탕, s: 진행 막대, d: 글자, p: 포스트잇 종이색
  N5:{t:"입문",   c:"#FFF4CF", s:"#F5B400", d:"#9A6B00", p:"#FFEB8A"},
  N4:{t:"초급",   c:"#FFE5E0", s:"#F2624C", d:"#C23D29", p:"#FFCFC6"},
  N3:{t:"중급",   c:"#DBF6EA", s:"#17B07A", d:"#0B7D55", p:"#C8F0D8"},
  N2:{t:"중상급", c:"#E0ECFF", s:"#3A7DF0", d:"#1F5FC8", p:"#CFE2FF"},
  N1:{t:"상급",   c:"#EEE6FF", s:"#8B5CF6", d:"#6A3FD6", p:"#E4D8FF"}
};

const $ = id => document.getElementById(id);
const MODES = {
  book:{desc:"카드를 누르면 뜻과 예문 해석이 나와요", title:"단어장"},
  jp:  {desc:"뜻을 보고 한자나 히라가나로 써보세요", title:null},
  ko:  {desc:"일본어를 보고 뜻을 한국어로 써보세요", title:"뜻 쓰기"},
  test:{desc:"JLPT처럼 4개 중 정답을 고르는 문제예요", title:"시험"}
};
const S = {qm:"jp", noteMode:null, mode:"vertical", tab:"mainView", area:null, level:null, title:"", deck:[], idx:0, marks:[], phase:"answer",
           review:new Set(), isRetry:false, strokes:[], base:null, recog:"", words:[], byId:{}, bank:{}};

/* ================= 저장소 ================= */
const DB = {
  open(){ return new Promise((ok, ng) => { const r = indexedDB.open("jlpt-tango", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); }); },
  async get(k){ const db = await this.open(); return new Promise((ok, ng) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ng(q.error); }); },
  async set(k, v){ const db = await this.open(); return new Promise((ok, ng) => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = () => ok(); t.onerror = () => ng(t.error); }); }
};
const REC_KEY = "jlpt-rec-v1";
const lvMap = v => ({N5:v(),N4:v(),N3:v(),N2:v(),N1:v()});
const emptyRec = () => ({learned:lvMap(() => []), wrong:[], learnedKo:lvMap(() => []), wrongKo:[], learnedTest:lvMap(() => []), wrongTest:[], bookPos:lvMap(() => 0), memo:{},
                         mode:"book", ok:0, total:0, days:{}, lastLevel:"N5", gram:{}, gramOk:{}, gramWrong:{}, gramStat:{ok:0, total:0, days:{}}, readOk:{}, readWrong:{}, readSet:{}, readStat:{ok:0, total:0, days:{}}});
let REC = emptyRec();
function loadRec(d){
  const e = emptyRec(), r = Object.assign(e, d || {});
  ["learned","learnedKo","learnedTest","bookPos"].forEach(k => r[k] = Object.assign(emptyRec()[k], (d || {})[k] || {}));
  if (!MODES[r.mode]) r.mode = "book";
  if (!r.memo || typeof r.memo !== "object") r.memo = {};       // 단어장 「외웠어요」: id → {t: 마지막 확인 시각, s: 복습 단계}
  Object.keys(r.memo).forEach(k => { if (typeof r.memo[k] === "number") r.memo[k] = {t: r.memo[k], s: 0}; });
  r.hideMemo = !!r.hideMemo;
  if (!r.gram || typeof r.gram !== "object") r.gram = {};
  if (!r.gramOk || typeof r.gramOk !== "object") r.gramOk = {};
  if (!r.gmemo || typeof r.gmemo !== "object") r.gmemo = {};  // 문법장 「외웠어요」: 문형 키 → {t: 마지막 확인 시각, s: 복습 단계}
  r.gHideMemo = !!r.gHideMemo;
  if (!r.gramWrong || typeof r.gramWrong !== "object") r.gramWrong = {};  // 문법 오답: "N1.form" → 아직 다시 맞히지 못한 문제 번호들
  if (!r.gramStat || typeof r.gramStat !== "object") r.gramStat = {ok:0, total:0, days:{}};  // 문법 풀이 수(단어 기록과 따로)
  if (!r.gramStat.days) r.gramStat.days = {};   // 문법: "N1.form" → 맞힌 문제 번호들        // 문법: "N1.form" → {ok, total, at}
  ["readOk", "readWrong", "readSet"].forEach(k => { if (!r[k] || typeof r[k] !== "object") r[k] = {}; });   // 독해: 급수 → 맞힌/틀린 문제 키("N1-mid-03#1"), "N1.3" → 세트 점수
  if (!r.readStat || typeof r.readStat !== "object") r.readStat = {ok:0, total:0, days:{}};
  if (!r.readStat.days) r.readStat.days = {};
  return r;
}
try { REC = loadRec(JSON.parse(localStorage.getItem(REC_KEY) || "{}")); } catch(e) {}
const learnedOf = qm => qm === "ko" ? REC.learnedKo : qm === "test" ? REC.learnedTest : REC.learned;
const wrongKey  = qm => qm === "ko" ? "wrongKo" : qm === "test" ? "wrongTest" : "wrong";
const NOTE_MODES = {jp:"일본어 쓰기", ko:"뜻 쓰기", test:"시험"};
const saveRec = () => { try { localStorage.setItem(REC_KEY, JSON.stringify(REC)); } catch(e) {} };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };

function useWords(words){
  KUN = null;
  S.words = words.filter(w => LV[w.level] && w.word && !w.affix);
  S.byId = {}; S.bank = {N5:[],N4:[],N3:[],N2:[],N1:[]};
  S.words.forEach(w => { S.byId[w.id] = w; S.bank[w.level].push(w); });
}

/* ================= 화면 모드 (iPhone 세로 / 가로 / iPad) ================= */
function applyMode(){
  const w = innerWidth, h = innerHeight;
  const mode = h < 520 && w > h ? "compact" : (w >= 700 ? "wide" : "vertical");
  if (mode !== S.mode){ $("screen").classList.remove(S.mode); S.mode = mode; }
  $("screen").classList.add(mode);
  resizeCanvas(); placeBookOpt();
  if (S.phase === "answer") requestAnimationFrame(fitFront);
}
addEventListener("resize", applyMode);
addEventListener("orientationchange", () => setTimeout(applyMode, 200));

/* ================= 탭 / 화면 전환 ================= */
const STUDY_VIEWS = ["mainView", "homeView", "secView"];      // 하단 「학습」 탭에 속하는 화면
function show(view){
  ["setupView","mainView","homeView","secView","noteView","statsView","quizView","gramView"].forEach(v => $(v).classList.toggle("active", v === view));
  $("screen").classList.toggle("in-quiz", view === "quizView" || view === "setupView" || view === "gramView");
  if (view === "gramView") return;
  $("tabbar").style.display = view === "setupView" || view === "mainView" ? "none" : "";   // 처음 화면에서는 하단 탭 숨김
  if (view === "quizView" || view === "setupView") return requestAnimationFrame(() => { resizeCanvas(); if (S.phase === "answer") fitFront(); });
  S.tab = view;
  if (view === "homeView" || view === "secView") S.lastStudy = view;    // 「학습」 탭을 누르면 마지막으로 보던 영역으로
  const tabOf = STUDY_VIEWS.includes(view) ? "mainView" : view;
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("on", t.dataset.tab === tabOf));
  renderMain(); renderHome(); renderNote(); renderStats();
}
document.querySelectorAll(".tab").forEach(t => t.onclick = () => show(t.dataset.tab === "mainView" ? (S.lastStudy || "homeView") : t.dataset.tab));

/* ================= 단어 파일 불러오기 ================= */
$("pickWords").onclick = () => $("fileWords").click();
$("fileWords").onchange = async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  const msg = $("setupMsg"); msg.className = "setup-msg"; msg.textContent = "불러오는 중…";
  const forGram = S.pickFor === "grammar", forRead = S.pickFor === "reading"; S.pickFor = null;
  const gmsg = document.getElementById(forRead ? "rImportMsg" : "gImportMsg"), out = (forGram || forRead) && gmsg ? gmsg : msg;
  if (out !== msg){ out.className = "setup-msg"; out.textContent = "불러오는 중…"; }
  try {
    const data = JSON.parse(await f.text());
    if (data && data.type === "vocabox-grammar"){                 // 문법 문제 파일
      const n = grammarCount(data);
      if (!n) throw new Error("형식");
      await DB.set("grammar", data); useGrammar(data);
      out.className = "setup-msg"; out.textContent = `문법 ${n.toLocaleString()}문제를 저장했어요`;
      setTimeout(() => S.words.length ? openGrammar() : show("setupView"), 600);
      return;
    }
    if (data && data.type === "vocabox-reading"){                 // 독해 문제 파일
      const n = readingCount(data);
      if (!n) throw new Error("형식");
      await DB.set("reading", data); useReading(data);
      out.className = "setup-msg"; out.textContent = `독해 ${n.toLocaleString()}문제를 저장했어요`;
      setTimeout(() => S.words.length ? openRead() : show("setupView"), 600);
      return;
    }
    if (forGram || forRead) throw new Error("문제 파일 아님");
    const words = Array.isArray(data) ? data : data.words;
    if (!Array.isArray(words) || !words.length || !words[0].word || !words[0].meaning_ko) throw new Error("형식");
    await DB.set("words", words);
    useWords(words);
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch(_) {}
    msg.textContent = `${S.words.length.toLocaleString()}개 단어를 저장했어요`;
    setTimeout(() => show("mainView"), 500);
  } catch(err){
    out.className = "setup-msg err";
    out.textContent = forRead ? "독해 파일을 읽지 못했어요. reading.json 파일인지 확인해 주세요."
                    : forGram ? "문법 파일을 읽지 못했어요. grammar.json 파일인지 확인해 주세요."
                              : "단어 파일을 읽지 못했어요. words_personal.json 파일인지 확인해 주세요.";
  }
};

/* ================= 홈 ================= */
// 외운 단어 건너뛰기 플래그: 세로·아이패드는 「레벨」 제목 오른쪽, 가로는 설명 아래
function placeBookOpt(){
  const o = $("bookOpt"), to = S.mode === "compact" ? document.querySelector("#homeView .h-top") : document.querySelector("#homeView .sec");
  if (o && to && o.parentNode !== to) to.appendChild(o);
}
const learnedCount = lv => REC.learned[lv].length;
function renderHome(){
  const m = REC.mode;
  $("homeSub").textContent = MODES[m].desc;
  $("bookOpt").classList.toggle("show", m === "book"); $("hideMemo").checked = REC.hideMemo; placeBookOpt();
  document.querySelectorAll("#modeSeg button").forEach(b => b.classList.toggle("on", b.dataset.m === m));
  $("decks").innerHTML = "";
  LEVELS.forEach(lv => {
    const total = S.bank[lv].length; if (!total) return;
    const n = m === "book" ? S.bank[lv].filter(w => REC.memo[w.id]).length : Math.min(learnedOf(m)[lv].length, total), pct = Math.round(n / total * 100);
    const b = document.createElement("button");
    b.className = "deck";
    b.style.setProperty("--lv", LV[lv].c); b.style.setProperty("--lv-strong", LV[lv].s); b.style.setProperty("--lv-d", LV[lv].d); b.style.setProperty("--pi", LV[lv].p);
    b.innerHTML = `<div><div class="lvname">${lv}</div>
      <div class="t">${LV[lv].t}<small>${total.toLocaleString()}단어</small></div></div>
      <div class="foot"><div class="pct"><small>${n.toLocaleString()}개 ${m === "book" ? "외움" : "학습"}</small>${pct}%</div>
      <div class="meter"><i style="width:${Math.max(pct, n ? 2 : 0)}%"></i></div></div>`;
    b.onclick = () => m === "book" ? startBook(lv) : start(lv, null, "", m);
    $("decks").appendChild(b);
  });
  updateNoteDot();
}
// 하단 오답노트 숫자: 지금 보고 있는 영역(어휘 / 문법)의 오답 수
function updateNoteDot(){
  const nw = inRead() ? readWrongTotal() : inGrammar()
    ? LEVELS.reduce((a, lv) => a + GRAM_KEYS.reduce((b, t) => b + gramWrongItems(lv, t).length, 0), 0)
    : Object.keys(NOTE_MODES).reduce((a, k) => a + wrongWords(k).length, 0);
  $("noteDot").textContent = nw; $("noteDot").style.display = nw ? "" : "none";
}

document.querySelectorAll("#modeSeg button").forEach(b => b.onclick = () => {
  REC.mode = b.dataset.m; saveRec(); S.noteMode = null; renderHome(); renderNote();
});

/* ================= 처음 화면: 청해 · 단어 · 문법 · 독해 ================= */
const GO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>';
const BACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>';
const AREAS = {
  listen: {ko:"청해", jp:"聴解", c:"#F2624C", cd:"#C23D29", cs:"#FFE5E0", ready:false,
    desc:"대화와 설명을 듣고 알맞은 답을 골라요",
    intro:"음성을 듣고 질문에 답하는 연습이에요. 실제 시험처럼 문제를 한 번만 들려줘요.",
    types:[["課題理解","과제 이해","대화를 듣고 다음에 할 일을 고르기"],["ポイント理解","포인트 이해","이유나 핵심 정보를 골라 듣기"],
           ["概要理解","개요 이해","말하는 사람의 생각이나 주제 파악하기"],["発話表現","발화 표현","그림 상황에 맞는 말 고르기"],
           ["即時応答","즉시 응답","짧은 말을 듣고 바로 알맞은 대답 고르기"],["統合理解","통합 이해","여러 정보를 비교하며 듣기 (N2·N1)"]]},
  vocab:  {ko:"단어", jp:"語彙", c:"#2F5BEA", cd:"#1E44C4", cs:"#E3EAFF", ready:true,
    desc:"단어장 · 일본어 쓰기 · 뜻 쓰기 · 시험"},
  grammar:{ko:"문법", jp:"文法", c:"#17B07A", cd:"#0B7D55", cs:"#DBF6EA", ready:true,
    desc:"문형을 익히고 문장을 완성해요",
    intro:"실제 시험과 같은 세 가지 형식으로 문형을 연습해요. 풀고 나면 해석과 해설이 나와요.",
    types:[["文法形式の判断","문법 형식 판단","문장에 맞는 문형 고르기"],["文の組み立て","문장 만들기","단어를 순서대로 놓아 문장 완성하기 (★ 위치)"],
           ["文章の文法","글의 문법","글의 흐름에 맞는 표현 고르기"]]},
  read:   {ko:"독해", jp:"読解", c:"#8B5CF6", cd:"#6A3FD6", cs:"#EEE6FF", ready:true,
    desc:"지문을 읽고 내용을 파악해요",
    intro:"짧은 글부터 긴 글까지 읽고 내용과 필자의 생각을 파악하는 연습이에요.",
    types:[["内容理解（短文）","내용 이해 · 단문","생활·업무 관련 짧은 글"],["内容理解（中文）","내용 이해 · 중문","설명문·수필 등 중간 길이 글"],
           ["内容理解（長文）","내용 이해 · 장문","긴 글의 요지와 필자의 생각 (N3 이상)"],["統合理解","통합 이해","여러 글을 비교하며 읽기 (N2·N1)"],
           ["主張理解","주장 이해","논리적인 글에서 주장 파악하기 (N2·N1)"],["情報検索","정보 검색","광고·안내문에서 필요한 정보 찾기"]]}
};
const AREA_ORDER = ["listen", "vocab", "grammar", "read"];
function renderMain(){
  $("areas").innerHTML = AREA_ORDER.map(k => { const a = AREAS[k];
    return `<button class="area ${a.ready ? "" : "wait"}" data-a="${k}" style="--c:${a.c}; --cd:${a.cd}; --cs:${a.cs}">
      <span class="jp">${a.jp}</span><h2>${a.ko}</h2><p>${a.desc}</p>
      <div class="ft">${a.ready ? `<span>시작하기</span><span class="go">${GO}</span>` : `<span></span><span class="stamp-wait">準備中</span>`}</div></button>`; }).join("");
  $("areas").querySelectorAll(".area").forEach(b => b.onclick = () => b.dataset.a === "vocab" ? show("homeView") : openArea(b.dataset.a));
}
function openArea(k){
  if (k === "grammar") return openGrammar();
  if (k === "read") return openRead();
  const a = AREAS[k]; S.area = k;
  $("secView").innerHTML = `
    <div class="page-head"><button class="ph-back" id="secBack" aria-label="처음 화면으로">${BACK}</button>
      <div class="ph-t"><span class="ph-jp">${a.jp}</span><h1>${a.ko}</h1></div></div>
    <p class="sv-desc">${a.intro}</p>
    <div class="memo"><b>준비 중이에요</b><span>문제가 들어오면 이 화면에서 레벨과 유형을 골라 풀 수 있어요.</span></div>
    <div class="sv-lv">${LEVELS.map(lv => `<span style="--p:${LV[lv].p}; --d:${LV[lv].d}">${lv}</span>`).join("")}</div>
    <div class="sv-h">문제 유형</div>
    <div class="types" style="--cs:${a.cs}; --cd:${a.cd}">${a.types.map((t, i) => `
      <div class="type"><span class="no">${i + 1}</span><div class="tx"><i>${t[0]}</i><b>${t[1]}</b><span>${t[2]}</span></div><span class="soon">준비 중</span></div>`).join("")}</div>`;
  $("secBack").onclick = () => show("mainView");
  show("secView"); $("secView").scrollTop = 0;
}
$("vocabBack").onclick = () => show("mainView");

/* ================= 문법 (文法形式の判断 · 文の組み立て · 文章の文法) ================= */
const GRAM_KEYS = ["form", "build", "text"];
const GRAM_TYPES = {
  form:  {jp:"文法形式の判断", ko:"문법 형식 판단", ins:"（　　）에 들어갈 가장 알맞은 것을 고르세요."},
  build: {jp:"文の組み立て",   ko:"문장 만들기",   ins:"조각을 눌러 알맞은 문장이 되도록 순서대로 놓으세요. 네 조각의 순서가 모두 맞아야 정답이에요."},
  text:  {jp:"文章の文法",     ko:"글의 문법",     ins:"글의 흐름에 맞게 빈칸에 들어갈 가장 알맞은 것을 고르세요."}
};
// 문법 문제는 앱에 들어 있지 않고, 「문법 파일 불러오기」로 받은 grammar.json을 이 기기(IndexedDB)에만 저장해 씁니다
function useGrammar(d){ window.GRAMMAR = (d && d.levels) || {}; migrateGMemo(); }
function grammarCount(d){ let n = 0; Object.values((d && d.levels) || {}).forEach(g => { if (!g) return;
  n += (g.form || []).length + (g.build || []).length + (g.text || []).reduce((a, t) => a + ((t && t.q) || []).length, 0); }); return n; }
function pickGrammarFile(){ S.pickFor = "grammar"; $("fileWords").click(); }
const gramData = (lv, t) => ((window.GRAMMAR || {})[lv] || {})[t] || [];
const gramCount = (lv, t) => t === "text" ? gramData(lv, t).reduce((n, x) => n + x.q.length, 0) : gramData(lv, t).length;
const gramReady = lv => GRAM_KEYS.some(t => gramCount(lv, t));
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.8l2.7 6 6.5.6-4.9 4.3 1.5 6.4L12 16.8l-5.8 3.3 1.5-6.4-4.9-4.3 6.5-.6z" fill="currentColor"/></svg>';

function openGrammar(lv){
  const a = AREAS.grammar; S.area = "grammar";
  if (!LEVELS.some(gramReady)){
    $("secView").innerHTML = `
      <div class="page-head"><button class="ph-back" id="secBack" aria-label="처음 화면으로">${BACK}</button>
        <div class="ph-t"><span class="ph-jp">${a.jp}</span><h1>${a.ko}</h1></div></div>
      <p class="sv-desc">${a.intro}</p>
      <div class="g-import"><b>문법 문제 파일을 불러와 주세요</b>
        <p>grammar.json 파일을 「파일」 앱에 저장해 두고 아래 버튼으로 고르면 돼요. 문제는 이 기기 안에만 저장되고, 다음부터는 바로 시작해요.</p>
        <button class="btn primary" id="gImport">문법 파일 불러오기</button><div class="setup-msg" id="gImportMsg"></div></div>`;
    $("secBack").onclick = () => show("mainView");
    $("gImport").onclick = pickGrammarFile;
    return show("secView");
  }
  lv = lv || (gramReady(REC.gramLv) ? REC.gramLv : LEVELS.slice().reverse().find(gramReady) || "N1");
  if (REC.gramLv !== lv){ REC.gramLv = lv; saveRec(); }
  const gm = REC.gramMode === "test" ? "test" : "book";
  const head = `
    <div class="page-head"><button class="ph-back" id="secBack" aria-label="처음 화면으로">${BACK}</button>
      <div class="ph-t"><span class="ph-jp">${a.jp}</span><h1>${a.ko}</h1></div></div>
    <nav class="modes g-modes" aria-label="학습 방법"><button data-m="book" class="${gm === "book" ? "on" : ""}"><span>문법장</span></button><button data-m="test" class="${gm === "test" ? "on" : ""}"><span>시험</span></button></nav>
    <p class="mode-desc">${gm === "book" ? "예문 속 문형에 형광펜이 칠해져 있어요. 뜻과 해석을 보며 옆으로 밀어 넘겨요." : "실제 시험과 같은 세 가지 형식으로 풀어요. 풀고 나면 해석과 해설이 나와요."}</p>`;
  const bindHead = () => { $("secBack").onclick = () => show("mainView");
    $("secView").querySelectorAll(".g-modes button").forEach(b => b.onclick = () => { REC.gramMode = b.dataset.m; saveRec(); openGrammar(lv); }); };
  if (gm === "book"){
    $("secView").innerHTML = head + `<div class="sv-h g-sv-h"><span>레벨</span>
      <label class="book-opt show" id="gBookOpt"><input type="checkbox" id="gHideMemo" ${REC.gHideMemo ? "checked" : ""}><i class="tip" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></i><span>외운 문형은 건너뛰기</span></label></div>
      <div class="decks g-decks"></div>`;
    $("gHideMemo").onchange = e => { REC.gHideMemo = e.target.checked; saveRec(); };
    LEVELS.forEach(l => { const n = gramData(l, "form").length; if (!n) return;
      const b = document.createElement("button"); b.className = "deck";
      b.style.setProperty("--lv", LV[l].c); b.style.setProperty("--lv-strong", LV[l].s); b.style.setProperty("--lv-d", LV[l].d); b.style.setProperty("--pi", LV[l].p);
      const memo = gMemoCount(l), pct = Math.round(memo / n * 100);
      b.innerHTML = `<div><div class="lvname">${l}</div><div class="t">${LV[l].t}<small>${n.toLocaleString()}문형</small></div></div>
        <div class="foot"><div class="pct"><small>${memo.toLocaleString()}개 외움</small>${pct}%</div><div class="meter"><i style="width:${Math.max(pct, memo ? 2 : 0)}%"></i></div></div>`;
      b.onclick = () => startGramBook(l);
      $("secView").querySelector(".g-decks").appendChild(b); });
    bindHead(); return show("secView");
  }
  $("secView").innerHTML = head + `
    <div class="sv-lv g-lv">${LEVELS.map(l => `<button type="button" data-lv="${l}" class="${l === lv ? "on" : ""}" ${gramReady(l) ? "" : "disabled"}
      style="--p:${LV[l].p}; --d:${LV[l].d}"><b>${l}</b>${gramReady(l) ? "" : "<small>준비 중</small>"}</button>`).join("")}</div>
    <div class="sv-h">문제 유형</div>
    <div class="types" style="--cs:${a.cs}; --cd:${a.cd}">${GRAM_KEYS.map((t, i) => { const T = a.types[i], n = gramCount(lv, t), r = REC.gram[lv + "." + t];
      return `<button type="button" class="type g-type" data-t="${t}" ${n ? "" : "disabled"}><span class="no">${i + 1}</span>
        <div class="tx"><i>${T[0]}</i><b>${T[1]}</b><span>${T[2]}</span></div>
        ${n ? `<span class="g-meta"><b>${n}문제</b><em>맞힘 ${gramSolved(lv, t).size}${r ? ` · 최근 ${r.ok}/${r.total}` : ""}</em></span><span class="g-go">${GO}</span>` : `<span class="soon">준비 중</span>`}</button>`; }).join("")}</div>`;
  bindHead();
  $("secView").querySelectorAll(".g-lv button").forEach(b => b.onclick = () => openGrammar(b.dataset.lv));
  $("secView").querySelectorAll(".g-type").forEach(b => b.onclick = () => startGram(lv, b.dataset.t));
  show("secView");
}

let G = null;
/* 한 번에 푸는 양: 문법 형식·문장 만들기 20문제, 글의 문법 2편(10문제). 아직 못 맞힌 문제부터 */
const GRAM_SET = 20, GRAM_PASSAGES = 2;
const gKey = (lv, t) => lv + "." + t, gItemKey = it => it.pi != null ? it.pi + "-" + it.qi : String(it.i);
const gramSolved = (lv, t) => new Set(REC.gramOk[gKey(lv, t)] || []);
function startGram(lv, t, only){
  let list; const ok = gramSolved(lv, t);
  const pick = (all, isDone) => shuffle(all.filter(x => !isDone(x))).concat(shuffle(all.filter(isDone)));
  if (only) list = only.slice();
  else if (t === "text"){
    const ps = pick(gramData(lv, t).map((_, pi) => pi), pi => gramData(lv, t)[pi].q.every((_, qi) => ok.has(pi + "-" + qi))).slice(0, GRAM_PASSAGES);
    list = ps.flatMap(pi => gramData(lv, t)[pi].q.map((_, qi) => ({pi, qi})));
  } else list = pick(gramData(lv, t).map((_, i) => i), i => ok.has(String(i))).slice(0, GRAM_SET).map(i => ({i}));
  G = {lv, t, list, n: 0, ok: 0, wrong: [], retry: !!only};
  gramItem(); show("gramView"); $("gBody").scrollTop = 0;
}
function gramItem(){
  const it = G.list[G.n];
  G.done = false; G.picked = -1; G.okOrder = false; G.ord = shuffle([0, 1, 2, 3]);      // 보기 순서는 매번 섞음
  if (G.t === "build"){ const q = gramData(G.lv, "build")[it.i]; G.shuf = shuffle([0, 1, 2, 3]); G.slots = [-1, -1, -1, -1]; G.q = q; }
  else if (G.t === "text"){ G.passage = gramData(G.lv, "text")[it.pi]; G.q = G.passage.q[it.qi]; G.qi = it.qi; }
  else G.q = gramData(G.lv, "form")[it.i];
  gramRender();
}
const RUBY_LV = ["N5", "N4", "N3", "N2", "N1"];           // 모든 급수 후리가나
// 대화문: 줄 맨 앞의 화자 이름 뒤에 「：」를 넣어 구분 (A「…」 → A：「…」, （電話で）店員「…」 → （電話で）店員：「…」)
const SPK = /^((?:（[^）\n]*）)?)((?:\{[^{}|]+\|[^{}]*\}|[^\s「」にはがをとでも{}（）：]){1,4})「/;
const speaker = t => String(t).split("\n").map(l => l.replace(SPK, "$1$2\uE000「")).join("\n");
const rbRaw = t => esc(speaker(t)).replace(/\{([^{}|]+)\|([^{}]+)\}/g, (m, k, r) => RUBY_LV.includes(G.lv) ? `<ruby>${k}<rt>${r}</rt></ruby>` : k);
const rb = t => rbRaw(t).replace(/\uE000/g, "：");
// 여러 줄 문장: 대화 줄은 「화자：」를 왼쪽 칸에 두고 긴 대사는 그 오른쪽에서 줄바꿈
const nl = t => rbRaw(t).split("\n").map(l => { const i = l.indexOf("\uE000");
  return i < 0 ? `<span class="ln">${l}</span>` : `<span class="ln spk-line"><span class="spk">${l.slice(0, i)}：</span><span>${l.slice(i + 1)}</span></span>`; }).join("");
function gramRender(){
  const T = GRAM_TYPES[G.t], q = G.q, done = G.done, body = $("gBody");
  $("gTitle").textContent = `${G.lv} · ${T.ko}`;
  $("gTally").innerHTML = `<span>${G.n + 1}<small> / ${G.list.length}</small></span>`;
  $("gBar").style.width = ((G.n + (done ? 1 : 0)) / G.list.length * 100) + "%";
  body.className = "g-body g-" + G.t;
  const head = `<span class="hole"></span><span class="chip">${G.lv}</span><div class="q-type"><b>${T.jp}</b><span>${T.ko}</span></div>`;
  let left = "", right = "";
  if (G.t === "form"){
    const sent = done ? nl(q.s).replace("（　　）", `<u>${rb(q.o[q.a])}</u>`) : nl(q.s).replace("（　　）", '<span class="blank">（　　）</span>');
    left = `<div class="q-card g-card">${head}<p class="g-ins">${T.ins}</p><p class="q-sent g-sent">${sent}</p>${done ? `<p class="g-ko">${esc(q.ko)}</p>` : ""}</div>`;
    right = optsHTML(q.o, q.a);
  } else if (G.t === "text"){
    const P = G.passage;
    const gap = (m, k) => { k = +k; const qq = P.q[k - 1];
      if (k - 1 < G.qi || (k - 1 === G.qi && done)) return `<span class="g-gap fill" data-k="${k}"><i>${k}</i>${rb(qq.o[qq.a])}</span>`;
      return `<span class="g-gap ${k - 1 === G.qi ? "cur" : ""}" data-k="${k}"><i>${k}</i></span>`; };
    const paras = rb(P.body).replace(/\{(\d)\}/g, gap).split("\n").map(x => `<p>${x}</p>`).join("");
    left = `<div class="q-card g-card g-passage">${head}<p class="g-ins">${T.ins}</p><p class="g-intro">${rb(P.intro)}</p><h3>${rb(P.title)}</h3><div class="g-article">${paras}</div>
      ${done && G.qi === P.q.length - 1 ? `<p class="g-ko">${esc(P.ko)}</p>` : ""}</div>`;
    right = `<div class="g-which"><span class="g-gap cur"><i>${G.qi + 1}</i></span>에 들어갈 표현</div>` + optsHTML(q.o, q.a, true);
  } else {
    const piece = k => rb(q.p[k]);
    const slot = (k, pos) => { const star = pos === q.star;
      if (done){ const okSlot = G.okOrder ? true : k === pos;        // 내가 놓은 순서를 그대로 보여 주고 자리마다 맞음/틀림 표시
        return `<span class="g-slot fill${star ? " star" : ""} ${okSlot ? "right" : "wrong"}">${star ? `<em>${STAR}</em>` : ""}${piece(k)}</span>`; }
      return `<span class="g-slot${k >= 0 ? " fill" : ""}${star ? " star" : ""}" data-pos="${pos}" role="button">${star ? `<em>${STAR}</em>` : ""}${k >= 0 ? piece(k) : ""}</span>`; };
    const sent = nl(q.pre + "\uE001" + q.post).replace("\uE001", G.slots.map((k, pos) => slot(k, pos)).join(""));
    left = `<div class="q-card g-card">${head}<p class="g-ins">${T.ins}</p><p class="q-sent g-sent g-build">${sent}</p>${done ? `<p class="g-ko">${esc(q.ko)}</p>` : ""}</div>`;
    if (!done){
      right = `<div class="g-pieces">${G.shuf.map((k, i) => `<button type="button" class="opt g-piece${G.slots.includes(k) ? " used" : ""}" data-k="${k}"><span class="no">${i + 1}</span><span class="tx"><span class="w">${piece(k)}</span></span></button>`).join("")}</div>
        <button class="btn primary g-check" id="gCheck" ${G.slots.includes(-1) ? "disabled" : ""}>확인</button>`;
    } else {
      const num = k => G.shuf.indexOf(k) + 1, ok = G.okOrder;
      const order = (ok ? G.slots : [0, 1, 2, 3]).map(k => `<i class="${k === q.star ? "st" : ""}">${num(k)}</i>`).join('<span class="ar">›</span>');
      const full = nl(q.pre + "\uE001" + q.post).replace("\uE001", [0, 1, 2, 3].map(k => `<u class="${k === q.star ? "st" : ""}">${piece(k)}</u>`).join(""));
      right = `<div class="g-order ${ok ? "ok" : "ng"}"><div class="go-h"><b>${ok ? "정답이에요" : "정답 순서"}</b><span class="go-n">${order}</span></div>
        ${ok ? "" : `<p class="go-s">${full}</p>`}</div>`;
    }
  }
  if (done){
    const last = G.n === G.list.length - 1;
    right += `<div class="g-exp"><b>해설</b><p>${esc(q.e)}</p></div><button class="btn primary g-next" id="gNext">${last ? "결과 보기" : "다음 문제"}</button>`;
  }
  body.innerHTML = `<div class="g-left">${left}</div><div class="g-right">${right}</div>`;
  // 이벤트
  body.querySelectorAll(".g-opts .opt").forEach(b => b.onclick = () => gramAnswer(+b.dataset.i));
  body.querySelectorAll(".g-piece").forEach(b => b.onclick = () => { const k = +b.dataset.k;
    if (G.slots.includes(k)) G.slots[G.slots.indexOf(k)] = -1; else { const e = G.slots.indexOf(-1); if (e >= 0) G.slots[e] = k; }
    gramRender(); });
  body.querySelectorAll(".g-slot[data-pos]").forEach(s => s.onclick = () => { const p = +s.dataset.pos; if (G.slots[p] >= 0){ G.slots[p] = -1; gramRender(); } });
  if ($("gCheck")) $("gCheck").onclick = () => {          // 네 조각의 순서가 모두 맞아야 정답(다른 정답 순서가 있으면 alt)
    G.okOrder = [[0, 1, 2, 3], ...(q.alt || [])].some(o => o.every((k, i) => G.slots[i] === k));
    gramAnswer(G.okOrder ? 1 : 0); };
  if ($("gNext")) $("gNext").onclick = gramNext;
  if (G.t === "text"){ const c = body.querySelector(".g-article .g-gap[data-k='" + (G.qi + 1) + "']");
    if (c) requestAnimationFrame(() => { const box = body.querySelector(".g-left"); if (!box || !c.isConnected) return; const y = c.getBoundingClientRect().top - box.getBoundingClientRect().top;
      box.scrollTo({top: Math.max(0, box.scrollTop + y - box.clientHeight * .4), behavior: "smooth"}); }); }
  if (done && S.mode === "vertical" && G.t !== "text") requestAnimationFrame(() => body.scrollTo({top: body.scrollHeight, behavior: "smooth"}));
  if (done && G.t === "text") requestAnimationFrame(() => { const r = body.querySelector(".g-right"); if (r) r.scrollTo({top: r.scrollHeight, behavior: "smooth"}); });
}
function optsHTML(o, a, sent){
  return `<div class="q-opts g-opts${sent ? " sent-opts" : ""}">${G.ord.map((k, i) => { const cls = !G.done ? "" : k === a ? "right" : i === G.picked ? "wrong" : "dim";
    return `<button type="button" class="opt ${cls}" data-i="${i}" ${G.done ? "disabled" : ""}><span class="no">${i + 1}</span><span class="tx"><span class="w">${rb(o[k])}</span></span></button>`; }).join("")}</div>`;
}
function gramAnswer(i){
  if (G.done) return;
  const q = G.q, right = G.t === "build" ? i === 1 : G.ord[i] === q.a;
  G.done = true; G.picked = i;
  const k = gKey(G.lv, G.t), ik = gItemKey(G.list[G.n]);
  REC.gramWrong[k] = (REC.gramWrong[k] || []).filter(x => x !== ik);
  if (right){ G.ok++; REC.gramOk[k] = REC.gramOk[k] || []; if (!REC.gramOk[k].includes(ik)) REC.gramOk[k].push(ik); }
  else { G.wrong.push(G.list[G.n]); REC.gramWrong[k].push(ik); }
  const st = REC.gramStat, d = today(); st.days[d] = (st.days[d] || 0) + 1; st.total++; if (right) st.ok++; saveRec();
  gramRender();
}
function gramNext(){
  if (G.n < G.list.length - 1){ G.n++; gramItem(); $("gBody").scrollTop = 0; return; }
  if (!G.retry) REC.gram[G.lv + "." + G.t] = {ok: G.ok, total: G.list.length, at: Date.now()};
  saveRec(); gramResult();
}
function gramResult(){
  const total = G.list.length, T = GRAM_TYPES[G.t];
  $("gBar").style.width = "100%"; $("gTally").innerHTML = "";
  const line = it => { if (G.t === "text"){ const P = gramData(G.lv, "text")[it.pi]; return `${rb(P.title)} <i>(${it.qi + 1})</i>`; }
    const q = gramData(G.lv, G.t)[it.i]; return G.t === "build" ? nl(q.pre + q.p.join("") + q.post) : nl(q.s).replace("（　　）", `<u>${rb(q.o[q.a])}</u>`); };
  $("gBody").className = "g-body g-done";
  $("gBody").innerHTML = `<div class="g-result">
      <div class="g-score"><span>${T.jp}</span><b>${G.ok}<small> / ${total}</small></b><p>${G.ok === total ? "전부 맞혔어요" : `${total - G.ok}문제를 틀렸어요`}</p></div>
      ${G.wrong.length ? `<h3>틀린 문제</h3><ul class="g-wrong">${G.wrong.map(it => `<li>${line(it)}</li>`).join("")}</ul>` : ""}
      <div class="g-acts">${G.wrong.length ? `<button class="btn primary" id="gRetry">틀린 문제만 다시 풀기</button>` : ""}
        <button class="btn ${G.wrong.length ? "ghost" : "primary"}" id="gAgain">다음 문제 풀기</button>
        <button class="btn ghost" id="gHome">유형 고르기</button></div></div>`;
  if ($("gRetry")) $("gRetry").onclick = () => startGram(G.lv, G.t, G.wrong);
  $("gAgain").onclick = () => startGram(G.lv, G.t);
  $("gHome").onclick = () => openGrammar(G.lv);
}
$("gBack").onclick = () => G && G.t === "read" ? openRead(G.lv) : openGrammar(G ? G.lv : undefined);

/* ---------- 문법장: 단어장과 같은 카드 (형광펜 예문 + 문형 뜻 + 해석, 외웠어요 · 다시 확인) ---------- */
const gramMeaning = q => q.m || ((String(q.e || "").match(/[‘'"“]([^’'"”]+)[’'"”]/) || [])[1]) || "";
// 외웠어요 기록은 문형+예문 내용으로 구분 (문법 파일을 바꿔도 같은 문제면 그대로 유지)
const gHash = t => { let h = 5381; for (const c of String(t)) h = ((h << 5) + h + c.codePointAt(0)) | 0; return (h >>> 0).toString(36); };
const gPlain = t => String(t).replace(/\{([^{}|]+)\|[^{}]*\}/g, "$1");
const gMemoKey = (lv, q) => lv + ":" + gHash((q.g || "") + "|" + gPlain(q.s));   // 후리가나가 바뀌어도 외운 기록 유지
// 예전 키(후리가나 표기까지 넣어 계산)로 저장된 외운 기록을 새 키로 옮김
function migrateGMemo(){
  const M = REC.gmemo; if (!M) return; let moved = false;
  LEVELS.forEach(lv => gramData(lv, "form").forEach(q => {
    const old = lv + ":" + gHash((q.g || "") + "|" + q.s), k = gMemoKey(lv, q);
    if (old !== k && M[old]){ if (!M[k]) M[k] = M[old]; delete M[old]; moved = true; } }));
  if (moved) saveRec();
}
const gIsDue = k => { const m = (REC.gmemo || {})[k]; return !!m && m.s < MEMO_DAYS.length && Date.now() - m.t >= MEMO_DAYS[m.s] * DAY; };
const gMemoCount = lv => gramData(lv, "form").filter(q => (REC.gmemo || {})[gMemoKey(lv, q)]).length;
function startGramBook(lv, again){
  REC.gmemo = REC.gmemo || {};
  const all = gramData(lv, "form").map((q, i) => ({i, k: gMemoKey(lv, q)}));
  const due = shuffle(all.filter(x => gIsDue(x.k)));
  const rest = shuffle(all.filter(x => !gIsDue(x.k) && !(REC.gHideMemo && REC.gmemo[x.k])));
  const list = due.concat(rest);
  if (!list.length){ alertBox("이 급수의 문형을 모두 외웠어요. 건너뛰기를 끄면 다시 볼 수 있어요"); return; }
  G = {lv, t: "book", list, n: 0, due: new Set(due.map(x => x.k))};
  show("gramView"); gramBookRender();
  if (again) alertBox("한 바퀴 다 봤어요. 새로 섞어서 처음부터 보여드려요"); else gramBookHint();
}
function gramBookRender(dir){
  const it = G.list[G.n], q = gramData(G.lv, "form")[it.i], body = $("gBody");
  $("gTitle").textContent = `${G.lv} · 문법장`;
  $("gTally").innerHTML = `<span>${G.n + 1}<small> / ${G.list.length}</small></span>`;
  $("gBar").style.width = ((G.n + 1) / G.list.length * 100) + "%";
  body.className = "g-body g-book";
  const sent = nl(q.s).replace("（　　）", `<mark class="hl">${rb(q.o[q.a])}</mark>`);
  body.innerHTML = `<div class="flash gflash${dir ? " in-" + dir : ""}" id="gFlash"><div class="face gface">
      <span class="hole"></span><span class="chip" style="--lv:${LV[G.lv].c}; --lv-d:${LV[G.lv].d}">${G.lv}</span><span class="due-tag">다시 확인</span>
      <div class="card-foot"><button type="button" class="cf-memo" data-act="memo" aria-pressed="false"><i class="ck"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></i><span>외웠어요</span></button><button type="button" class="cf-forgot" data-act="forgot"><i class="xk"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M7 7l10 10M17 7L7 17"/></svg></i><span>잊었어요</span></button><button type="button" class="cf-know" data-act="know"><i class="ck"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></i><span>아직 알아요</span></button></div>
      <div class="gb-in">
        <div class="gb-g">${esc(String(q.g || "").replace(/（.*?）/g, ""))}</div>
        <p class="gb-sent">${sent}</p>
        <div class="gb-m"><b>뜻</b><span>${esc(gramMeaning(q))}</span></div>
        <p class="gb-ko">${esc(q.ko || "")}</p>
      </div>
      <div class="swipe-hint" id="gbHint" aria-hidden="true"><svg class="sh-hand" viewBox="0 0 24 24"><path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10m0-.5V4.5a1.5 1.5 0 0 1 3 0V10m0-1a1.5 1.5 0 0 1 3 0v4.5c0 3.6-2.6 6.5-6.2 6.5h-.8c-2 0-3.4-.8-4.6-2.4L4.6 14a1.6 1.6 0 0 1 2.5-2l1.9 2" fill="#fff" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><b>옆으로 밀어서 넘겨요</b></div>
    </div></div>`;
  const el = $("gFlash");
  el.querySelectorAll(".card-foot button").forEach(btn => btn.onclick = e => { e.stopPropagation(); gramMemoAct(btn.dataset.act); });
  gramBookSync(); gramBookSwipe(el);
}
function gramBookSync(){
  const it = G.list[G.n], due = G.due.has(it.k), on = !!REC.gmemo[it.k], el = $("gFlash");
  el.classList.toggle("is-memo", on && !due); el.classList.toggle("is-due", due);
  el.querySelector(".cf-memo").setAttribute("aria-pressed", on ? "true" : "false");
}
function gramMemoAct(act){
  const it = G.list[G.n];
  if (act === "memo"){ if (REC.gmemo[it.k]) delete REC.gmemo[it.k]; else REC.gmemo[it.k] = {t: Date.now(), s: 0}; saveRec(); return gramBookSync(); }
  if (act === "know"){ const m = REC.gmemo[it.k]; if (m){ m.s++; m.t = Date.now(); } G.due.delete(it.k); saveRec(); return gramBookGo(1); }
  if (act === "forgot"){ delete REC.gmemo[it.k]; G.due.delete(it.k); saveRec(); alertBox("다시 외울 문형으로 돌려놨어요"); return gramBookGo(1); }
}
function gramBookGo(d){
  if (!G || G.t !== "book") return;
  const n = G.n + d;
  if (n < 0) return;
  if (n >= G.list.length) return startGramBook(G.lv, true);
  G.n = n; gramBookRender(d > 0 ? "r" : "l");
}
let gbHintTimer = 0;
function gramBookHint(){ const h = $("gbHint"); if (!h) return; clearTimeout(gbHintTimer); h.classList.add("on");
  gbHintTimer = setTimeout(() => { const x = $("gbHint"); if (x) x.classList.remove("on"); }, 2600); }
function gramBookSwipe(el){
  let x0 = 0, y0 = 0, dx = 0, on = false, lock = null, t0 = 0;
  el.addEventListener("pointerdown", e => { const h = $("gbHint"); if (h) h.classList.remove("on");
    on = true; lock = null; dx = 0; x0 = e.clientX; y0 = e.clientY; t0 = performance.now(); });
  el.addEventListener("pointermove", e => { if (!on) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!lock){ if (Math.abs(mx) < 8 && Math.abs(my) < 8) return; lock = Math.abs(mx) > Math.abs(my) ? "x" : "y";
      if (lock === "x"){ el.classList.add("swiping"); try { el.setPointerCapture(e.pointerId); } catch(_){} } }
    if (lock !== "x") return;
    dx = (mx > 0 && G.n === 0) ? mx * .25 : mx;
    el.style.transform = `translateX(${dx}px) rotate(${dx / 40}deg)`; });
  const end = () => { if (!on) return; on = false; el.classList.remove("swiping"); if (lock !== "x") return;
    const w = el.offsetWidth, v = Math.abs(dx) / Math.max(1, performance.now() - t0), d = dx < 0 ? 1 : -1;
    const go = (Math.abs(dx) > w * .22 || (v > .5 && Math.abs(dx) > 30)) && !(d < 0 && G.n === 0);
    el.classList.add("settle");
    if (!go){ el.style.transform = ""; return; }
    el.style.transform = `translateX(${-d * w * 1.15}px) rotate(${-d * 8}deg)`; el.style.opacity = "0";
    setTimeout(() => gramBookGo(d), 200); };
  el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
document.addEventListener("keydown", e => { if (!G || G.t !== "book" || !$("gramView").classList.contains("active")) return;
  if (e.key === "ArrowRight") gramBookGo(1); else if (e.key === "ArrowLeft") gramBookGo(-1); });


/* ---------- 문법 오답노트 · 기록 ---------- */
// 저장된 번호 중 지금 문법 파일에 실제로 있는 문제만
function gramWrongItems(lv, t){
  const keys = REC.gramWrong[gKey(lv, t)] || [], d = gramData(lv, t);
  return keys.map(k => t === "text" ? (([pi, qi]) => ({pi, qi}))(k.split("-").map(Number)) : {i: +k})
    .filter(it => t === "text" ? d[it.pi] && d[it.pi].q[it.qi] : d[it.i]);
}
function gramPreview(lv, t, it){
  const R = (x) => esc(String(x).replace(/\{([^{}|]+)\|[^{}]*\}/g, "$1"));
  if (t === "text"){ const P = gramData(lv, t)[it.pi]; return `<span class="gn-t">${R(P.title)}</span> <i>(${it.qi + 1})</i>`; }
  const q = gramData(lv, t)[it.i];
  if (t === "build") return R(q.pre + q.p.join("") + q.post).replace(/\n/g, " ");
  return R(q.s).replace(/\n/g, " ").replace("（　　）", `<u>${R(q.o[q.a])}</u>`);
}
function renderGramNote(){
  const tm = GRAM_KEYS.includes(S.gNoteType) ? S.gNoteType : "form";
  const cnt = t => LEVELS.reduce((n, lv) => n + gramWrongItems(lv, t).length, 0);
  let h = `<div class="page-title">오답노트${areaTag(true)}</div>
    <div class="seg note-seg">${GRAM_KEYS.map(t => `<button data-n="${t}" class="${t === tm ? "on" : ""}">${GRAM_TYPES[t].ko}<small>${cnt(t)}</small></button>`).join("")}</div>`;
  const total = cnt(tm);
  if (!total) h += `<div class="panel empty">틀린 문법 문제가 여기에 모여요.<br>다시 맞히면 자동으로 빠져요.</div>`;
  else {
    h += `<p class="note-tip">급수마다 「다시 풀기」를 누르면 그 급수의 틀린 문제만 나와요. 맞히면 여기서 빠져요.</p>`;
    LEVELS.forEach(lv => { const list = gramWrongItems(lv, tm); if (!list.length) return;
      h += `<div class="panel"><h3><span class="chip-lv" ${lvChip(lv)}>${lv}</span>${GRAM_TYPES[tm].ko}<small style="color:var(--ink-3);font-weight:500">${list.length}문제</small>
        <button class="gn-go" data-lv="${lv}">다시 풀기</button></h3>
        ${list.slice(0, 30).map(it => `<div class="gn-row">${gramPreview(lv, tm, it)}</div>`).join("")}
        ${list.length > 30 ? `<p class="note-tip" style="margin:8px 0 0">외 ${list.length - 30}문제</p>` : ""}</div>`; });
  }
  $("noteView").innerHTML = h;
  document.querySelectorAll(".note-seg button").forEach(b => b.onclick = () => { S.gNoteType = b.dataset.n; renderGramNote(); });
  document.querySelectorAll(".gn-go").forEach(b => b.onclick = () => startGram(b.dataset.lv, tm, gramWrongItems(b.dataset.lv, tm)));
}
function renderGramStats(){
  const st = REC.gramStat, acc = st.total ? Math.round(st.ok / st.total * 100) : 0;
  const solved = LEVELS.reduce((n, lv) => n + GRAM_KEYS.reduce((m, t) => m + Math.min(gramSolved(lv, t).size, gramCount(lv, t)), 0), 0);
  const days = [], names = ["일","월","화","수","목","금","토"];
  for (let i = 6; i >= 0; i--){
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
    days.push({n: st.days[k] || 0, label: i === 0 ? "오늘" : names[d.getDay()]});
  }
  const max = Math.max(GRAM_SET, ...days.map(d => d.n));
  const lvRows = LEVELS.filter(gramReady).map(lv => {
    const t = GRAM_KEYS.reduce((n, k) => n + gramCount(lv, k), 0) || 1, n = GRAM_KEYS.reduce((m, k) => m + Math.min(gramSolved(lv, k).size, gramCount(lv, k)), 0);
    return `<div class="lvrow" style="--lv-strong:${LV[lv].s}"><b>${lv}</b><div class="meter"><i style="width:${n / t * 100}%"></i></div><span>${n.toLocaleString()} / ${t.toLocaleString()}</span></div>
      <div class="g-typerow">${GRAM_KEYS.map(k => `<span>${GRAM_TYPES[k].ko} <b>${Math.min(gramSolved(lv, k).size, gramCount(lv, k))}</b>/${gramCount(lv, k)}</span>`).join("")}</div>`; }).join("");
  $("statsView").innerHTML = `<div class="page-title">기록${areaTag(true)}</div>
    <div class="tiles">
      <div class="tile"><b>${st.days[today()] || 0}</b><span>오늘 푼 문제</span></div>
      <div class="tile"><b>${solved.toLocaleString()}</b><span>맞힌 문제</span></div>
      <div class="tile"><b>${acc}%</b><span>정답률</span></div>
    </div>
    <div class="panel"><h3>최근 7일</h3><div class="week">${days.map((d, i) =>
      `<div class="${i === 6 ? "now" : ""}"><i style="height:${d.n / max * 100}%"></i><span>${d.label}</span></div>`).join("")}</div></div>
    <div class="panel"><h3>급수별 진도</h3>${lvRows || `<p class="note-tip" style="margin:4px 0">문법 파일을 불러오면 급수별 진도가 표시돼요.</p>`}</div>
    ${dataPanel()}`;
  bindDataPanel();
}



/* ================= 독해 (読解) ================= */
// 독해 문제도 앱에 들어 있지 않고, reading.json을 불러와 이 기기(IndexedDB)에만 저장해 씁니다
const READ_ORDER = ["short", "mid", "long", "ab", "opinion", "info"];
const READ_PARTS = {
  short:  {jp:"内容理解（短文）", ko:"단문",      ins:"글을 읽고 질문에 가장 알맞은 답을 고르세요.", n:5},
  mid:    {jp:"内容理解（中文）", ko:"중문",      ins:"글을 읽고 질문에 가장 알맞은 답을 고르세요.", n:2},
  long:   {jp:"内容理解（長文）", ko:"장문",      ins:"긴 글을 읽고 질문에 가장 알맞은 답을 고르세요.", n:1},
  ab:     {jp:"統合理解",         ko:"통합 이해", ins:"A와 B 두 글을 읽고 질문에 가장 알맞은 답을 고르세요.", n:1},
  opinion:{jp:"主張理解",         ko:"주장 이해", ins:"글을 읽고 필자의 생각에 가장 알맞은 답을 고르세요.", n:1},
  info:   {jp:"情報検索",         ko:"정보 검색", ins:"안내문을 읽고 조건에 맞는 답을 고르세요.", n:2}
};
const READ_DESC = {short:"생활·업무 관련 짧은 글", mid:"설명문·수필 등 중간 길이 글", long:"긴 글의 요지와 필자의 생각",
                   ab:"두 글을 비교하며 읽기", opinion:"논리적인 글에서 주장 파악하기", info:"광고·안내문에서 필요한 정보 찾기"};
let RD_IDX = null;
function useReading(d){ window.READING = (d && d.levels) || {}; RD_IDX = null; }
function readingCount(d){ let n = 0; Object.values((d && d.levels) || {}).forEach(L => ((L && L.passages) || []).forEach(p => n += ((p && p.q) || []).length)); return n; }
function pickReadingFile(){ S.pickFor = "reading"; $("fileWords").click(); }
const readLv = lv => (window.READING || {})[lv] || {passages: [], sets: []};
const readP = id => { if (!RD_IDX){ RD_IDX = {}; Object.values(window.READING || {}).forEach(L => ((L && L.passages) || []).forEach(p => RD_IDX[p.id] = p)); } return RD_IDX[id]; };
const readReady = lv => readLv(lv).passages.length > 0;
const readParts = lv => READ_ORDER.filter(p => readLv(lv).passages.some(x => x.part === p));
const readQs = (lv, part) => readLv(lv).passages.filter(p => !part || p.part === part).flatMap(p => p.q.map((_, qi) => ({id: p.id, qi})));
const rKey = it => it.id + "#" + it.qi;
const readSolved = lv => new Set(REC.readOk[lv] || []);
const readPassDone = (lv, p) => { const ok = readSolved(lv); return p.q.every((_, qi) => ok.has(p.id + "#" + qi)); };

function openRead(lv){
  const a = AREAS.read; S.area = "read";
  const top = `<div class="page-head"><button class="ph-back" id="secBack" aria-label="처음 화면으로">${BACK}</button>
      <div class="ph-t"><span class="ph-jp">${a.jp}</span><h1>${a.ko}</h1></div></div>`;
  if (!LEVELS.some(readReady)){
    $("secView").innerHTML = top + `<p class="sv-desc">${a.intro}</p>
      <div class="g-import r-import"><b>독해 문제 파일을 불러와 주세요</b>
        <p>reading.json 파일을 「파일」 앱에 저장해 두고 아래 버튼으로 고르면 돼요. 문제는 이 기기 안에만 저장되고, 다음부터는 바로 시작해요.</p>
        <button class="btn primary" id="rImport">독해 파일 불러오기</button><div class="setup-msg" id="rImportMsg"></div></div>`;
    $("secBack").onclick = () => show("mainView");
    $("rImport").onclick = pickReadingFile;
    return show("secView");
  }
  lv = lv || (readReady(REC.readLv) ? REC.readLv : LEVELS.slice().reverse().find(readReady) || "N1");
  if (REC.readLv !== lv){ REC.readLv = lv; saveRec(); }
  const rm = REC.readMode === "part" ? "part" : "set", L = readLv(lv), ok = readSolved(lv);
  let h = top + `
    <nav class="modes g-modes r-modes" aria-label="푸는 방법"><button data-m="set" class="${rm === "set" ? "on" : ""}"><span>실전 세트</span></button><button data-m="part" class="${rm === "part" ? "on" : ""}"><span>유형별</span></button></nav>
    <p class="mode-desc">${rm === "set" ? "실제 시험 독해 파트 1회분을 순서대로 풀어요. 지문을 다 풀면 번역을 볼 수 있어요." : "원하는 유형만 골라 연습해요. 아직 못 맞힌 지문부터 나와요."}</p>
    <div class="sv-lv g-lv">${LEVELS.map(l => `<button type="button" data-lv="${l}" class="${l === lv ? "on" : ""}" ${readReady(l) ? "" : "disabled"}
      style="--p:${LV[l].p}; --d:${LV[l].d}"><b>${l}</b>${readReady(l) ? "" : "<small>준비 중</small>"}</button>`).join("")}</div>`;
  if (rm === "set"){
    h += `<div class="sv-h">세트</div><div class="r-sets">${(L.sets || []).map((ids, i) => {
      const qs = ids.reduce((n, id) => n + ((readP(id) || {}).q || []).length, 0), r = (REC.readSet || {})[lv + "." + (i + 1)];
      const pct = r ? Math.round(r.ok / r.total * 100) : 0;
      return `<button type="button" class="r-set${r ? " done" : ""}" data-s="${i}" style="--p:${LV[lv].p}; --d:${LV[lv].d}">
        <span class="rs-no"><small>SET</small>${i + 1}</span><span class="rs-m">지문 ${ids.length} · ${qs}문제</span>
        <span class="rs-r">${r ? `<b>${r.ok}</b>/${r.total}<i style="--w:${pct}%"></i>` : "아직 안 풀었어요"}</span></button>`; }).join("")}</div>`;
  } else {
    h += `<div class="sv-h">문제 유형</div><div class="types" style="--cs:${a.cs}; --cd:${a.cd}">${readParts(lv).map((p, i) => {
      const T = READ_PARTS[p], ps = L.passages.filter(x => x.part === p), qs = ps.reduce((n, x) => n + x.q.length, 0);
      const solved = ps.reduce((n, x) => n + x.q.filter((_, qi) => ok.has(x.id + "#" + qi)).length, 0);
      return `<button type="button" class="type g-type r-type" data-p="${p}"><span class="no">${i + 1}</span>
        <div class="tx"><i>${T.jp}</i><b>${T.ko}</b><span>${READ_DESC[p]}</span></div>
        <span class="g-meta"><b>지문 ${ps.length}</b><em>맞힘 ${solved}/${qs}</em></span><span class="g-go">${GO}</span></button>`; }).join("")}</div>`;
  }
  $("secView").innerHTML = h;
  $("secBack").onclick = () => show("mainView");
  $("secView").querySelectorAll(".r-modes button").forEach(b => b.onclick = () => { REC.readMode = b.dataset.m; saveRec(); openRead(lv); });
  $("secView").querySelectorAll(".g-lv button").forEach(b => b.onclick = () => openRead(b.dataset.lv));
  $("secView").querySelectorAll(".r-set").forEach(b => b.onclick = () => startReadSet(lv, +b.dataset.s));
  $("secView").querySelectorAll(".r-type").forEach(b => b.onclick = () => startReadPart(lv, b.dataset.p));
  show("secView");
}
function startReadSet(lv, si){
  const ids = (readLv(lv).sets || [])[si] || [];
  startRead(lv, ids.flatMap(id => (readP(id) || {q: []}).q.map((_, qi) => ({id, qi}))), {title: `세트 ${si + 1}`, set: si + 1});
}
function startReadPart(lv, part){
  const ps = readLv(lv).passages.filter(p => p.part === part);
  const pick = shuffle(ps.filter(p => !readPassDone(lv, p))).concat(shuffle(ps.filter(p => readPassDone(lv, p)))).slice(0, READ_PARTS[part].n);
  startRead(lv, pick.flatMap(p => p.q.map((_, qi) => ({id: p.id, qi}))), {title: READ_PARTS[part].ko, part});
}
function startRead(lv, list, meta){
  if (!list.length) return alertBox("풀 문제가 없어요");
  G = Object.assign({t: "read", lv, list, n: 0, ok: 0, wrong: [], tr: false}, meta || {});
  readItem(); show("gramView");
}
function readItem(){ G.done = false; G.picked = -1; G.ord = [0, 1, 2, 3]; readRender(true); }
// 본문 표기: [[①밑줄]] · 〔注1〕 · | 표 |
const rRuby = h => h.replace(/\{([^{}|]+)\|([^{}]+)\}/g, "<ruby>$1<rt>$2</rt></ruby>");
const rPlain = t => String(t || "").replace(/\{([^{}|]+)\|[^{}]*\}/g, "$1");
const rInline = (s, cur) => rRuby(esc(s)).replace(/\[\[([①-⑩]?)([\s\S]+?)\]\]/g, (m, n, x) => `<u class="r-ul${cur && n === cur ? " cur" : ""}">${n ? `<i>${n}</i>` : ""}${x}</u>`)
  .replace(/〔注(\d+)〕/g, '<sup class="r-nt">（注$1）</sup>');
function rText(t, cur){
  let h = "", tb = null;
  const flush = () => { if (!tb) return; h += `<div class="r-tbl"><table>${tb.map((r, i) => `<tr>${r.map(c => i ? `<td>${c}</td>` : `<th>${c}</th>`).join("")}</tr>`).join("")}</table></div>`; tb = null; };
  String(t || "").split("\n").forEach(l => {
    if (/^\|.*\|$/.test(l.trim())){ (tb = tb || []).push(l.trim().slice(1, -1).split("|").map(c => rInline(c.trim(), cur))); return; }
    flush(); h += l.trim() ? `<p${/^　/.test(l) ? ' class="pi"' : ""}>${rInline(l, cur)}</p>` : `<p class="sp"></p>`; });
  flush(); return h;
}
const RD_DOC = ["memo", "mail", "notice", "letter", "info"];
function readPassageHTML(P, ko, cur){
  const T = READ_PARTS[P.part], doc = RD_DOC.includes(P.kind);
  const art = (t, k) => `<div class="g-article r-article${doc ? "" : " r-prose"}">${rText(ko ? k : t, cur)}</div>`;
  let main;
  if (P.part === "ab") main = `<div class="r-ab"><span class="r-abl">A</span>${art(P.body, P.ko)}</div><div class="r-ab"><span class="r-abl">B</span>${art(P.b, P.kob)}</div>`;
  else if (doc) main = `<div class="r-doc r-${P.kind}">${P.title ? `<h3 class="r-dt">${rInline(P.title)}</h3>` : ""}${art(P.body, P.ko)}</div>`;
  else main = `${P.title ? `<h3>${rInline(P.title)}</h3>` : ""}${art(P.body, P.ko)}`;
  const notes = !ko && (P.notes || []).length ? `<ol class="r-notes">${P.notes.map((n, i) => `<li>（注${i + 1}）${rInline(n)}</li>`).join("")}</ol>` : "";
  return `${P.intro && !ko ? `<p class="g-intro">${rInline(P.intro)}</p>` : ""}${main}${notes}`;
}
function readRender(fresh){
  const it = G.list[G.n], P = readP(it.id), q = P.q[it.qi], done = G.done, body = $("gBody"), T = READ_PARTS[P.part];
  const nx = G.list[G.n + 1], lastOfP = !nx || nx.id !== it.id;
  $("gTitle").textContent = `${G.lv} · ${G.title}`;
  $("gTally").innerHTML = `<span>${G.n + 1}<small> / ${G.list.length}</small></span>`;
  $("gBar").style.width = ((G.n + (done ? 1 : 0)) / G.list.length * 100) + "%";
  body.className = "g-body g-text g-read";
  const cur = ((q.s || "").match(/^[①-⑩]/) || [])[0] || "";
  const canTr = done && lastOfP && P.ko;
  if (!canTr) G.tr = false;
  const qno = P.q.length > 1 ? `<span class="r-qof">질문 ${it.qi + 1} / ${P.q.length}</span>` : "";
  const left = `<div class="q-card g-card g-passage r-card${G.tr ? " is-tr" : ""}"><span class="hole"></span><span class="chip">${G.lv}</span>
      <div class="q-type"><b>${T.jp}</b><span>${T.ko}</span>${canTr ? `<button type="button" class="r-trb" id="rTr">${G.tr ? "원문 보기" : "번역 보기"}</button>` : ""}</div>
      ${G.tr ? "" : `<p class="g-ins">${T.ins}</p>`}
      ${readPassageHTML(P, G.tr, cur)}</div>`;
  let right = `<div class="r-q">${qno}<p>${rInline(q.s, cur)}</p></div>
    <div class="q-opts g-opts sent-opts r-opts">${q.o.map((o, i) => { const cls = !done ? "" : i === q.a ? "right" : i === G.picked ? "wrong" : "dim";
      return `<button type="button" class="opt ${cls}" data-i="${i}" ${done ? "disabled" : ""}><span class="no">${i + 1}</span><span class="tx"><span class="w">${rInline(o)}</span></span></button>`; }).join("")}</div>`;
  if (done){
    const last = G.n === G.list.length - 1;
    right += `<div class="g-exp"><b>해설</b><p>${jaWrap(q.e)}</p></div>
      ${canTr && !G.tr ? `<p class="r-trtip">이 지문의 질문을 다 풀었어요. 왼쪽 위 「번역 보기」로 한국어 번역을 볼 수 있어요.</p>` : ""}
      <button class="btn primary g-next" id="gNext">${last ? "결과 보기" : lastOfP ? "다음 지문" : "다음 질문"}</button>`;
  }
  const keepL = !fresh && body.querySelector(".g-left") ? body.querySelector(".g-left").scrollTop : 0;
  body.innerHTML = `<div class="g-left">${left}</div><div class="g-right">${right}</div>`;
  const L = body.querySelector(".g-left"); L.scrollTop = keepL;
  body.querySelectorAll(".r-opts .opt").forEach(b => b.onclick = () => readAnswer(+b.dataset.i));
  if ($("rTr")) $("rTr").onclick = () => { G.tr = !G.tr; readRender(); body.querySelector(".g-left").scrollTop = 0; body.scrollTop = 0; };
  if ($("gNext")) $("gNext").onclick = readNext;
  const u = cur && body.querySelector(".r-ul.cur");
  if (u && fresh) requestAnimationFrame(() => { if (!u.isConnected) return; const y = u.getBoundingClientRect().top - L.getBoundingClientRect().top;
    if (L.scrollHeight > L.clientHeight) L.scrollTo({top: Math.max(0, L.scrollTop + y - L.clientHeight * .35), behavior: "smooth"}); });
  if (done) requestAnimationFrame(() => { const r = body.querySelector(".g-right"); if (r) r.scrollTo({top: r.scrollHeight, behavior: "smooth"});
    if (S.mode === "vertical") body.scrollTo({top: body.scrollHeight, behavior: "smooth"}); });
}
// 한국어 해설 속 일본어 인용은 글자 단위로 줄바꿈 (keep-all 때문에 칸을 넘치지 않게)
const jaWrap = t => esc(t).replace(/[^\s\uAC00-\uD7A3]*[\u3040-\u30FF\u4E00-\u9FFF][^\s\uAC00-\uD7A3]*/g, m => `<span class="ja">${m}</span>`);
function readAnswer(i){
  if (G.done) return;
  const it = G.list[G.n], q = readP(it.id).q[it.qi], right = i === q.a, k = rKey(it), lv = G.lv;
  G.done = true; G.picked = i;
  REC.readWrong[lv] = (REC.readWrong[lv] || []).filter(x => x !== k);
  if (right){ G.ok++; REC.readOk[lv] = REC.readOk[lv] || []; if (!REC.readOk[lv].includes(k)) REC.readOk[lv].push(k); }
  else { G.wrong.push(it); REC.readWrong[lv].push(k); }
  const st = REC.readStat, d = today(); st.days[d] = (st.days[d] || 0) + 1; st.total++; if (right) st.ok++; saveRec();
  readRender();
}
function readNext(){
  const prev = G.list[G.n];
  if (G.n < G.list.length - 1){ G.n++; if (G.list[G.n].id !== prev.id) G.tr = false;
    readItem(); if (G.list[G.n].id !== prev.id){ const l = $("gBody").querySelector(".g-left"); if (l) l.scrollTop = 0; $("gBody").scrollTop = 0; }
    else if (S.mode === "vertical") $("gBody").scrollTop = 0;
    return; }
  if (!G.retry && G.set) REC.readSet[G.lv + "." + G.set] = {ok: G.ok, total: G.list.length, at: Date.now()};
  saveRec(); readResult();
}
const readStem = it => { const P = readP(it.id); return `<span class="gn-t">${READ_PARTS[P.part].ko}</span> ${esc(rPlain(P.q[it.qi].s).replace(/\[\[|\]\]/g, ""))}`; };
function readResult(){
  const total = G.list.length;
  $("gBar").style.width = "100%"; $("gTally").innerHTML = "";
  $("gBody").className = "g-body g-done";
  const nextSet = G.set && (readLv(G.lv).sets || [])[G.set] ? G.set : null;
  $("gBody").innerHTML = `<div class="g-result">
      <div class="g-score"><span>読解 · ${esc(G.title)}</span><b>${G.ok}<small> / ${total}</small></b><p>${G.ok === total ? "전부 맞혔어요" : `${total - G.ok}문제를 틀렸어요`}</p></div>
      ${G.wrong.length ? `<h3>틀린 문제</h3><ul class="g-wrong">${G.wrong.map(it => `<li>${readStem(it)}</li>`).join("")}</ul>` : ""}
      <div class="g-acts">${G.wrong.length ? `<button class="btn primary" id="gRetry">틀린 문제만 다시 풀기</button>` : ""}
        ${G.retry ? "" : `<button class="btn ${G.wrong.length ? "ghost" : "primary"}" id="gAgain">${G.set ? (nextSet ? `세트 ${nextSet + 1} 풀기` : "세트 다시 풀기") : "다음 지문 풀기"}</button>`}
        <button class="btn ghost" id="gHome">${G.set ? "세트 고르기" : "유형 고르기"}</button></div></div>`;
  const g = G;
  if ($("gRetry")) $("gRetry").onclick = () => startRead(g.lv, g.wrong.slice(), {title: g.title + " · 다시", retry: true});
  if ($("gAgain")) $("gAgain").onclick = () => g.set ? startReadSet(g.lv, nextSet != null ? nextSet : g.set - 1) : startReadPart(g.lv, g.part);
  $("gHome").onclick = () => openRead(g.lv);
}

/* ---------- 독해 오답노트 · 기록 ---------- */
const readOrderOf = lv => { const o = {}; readLv(lv).passages.forEach((p, i) => o[p.id] = i); return o; };
function readWrongItems(lv){
  const o = readOrderOf(lv);
  return (REC.readWrong[lv] || []).map(k => { const m = /^(.*)#(\d+)$/.exec(k); return m && {id: m[1], qi: +m[2]}; })
    .filter(it => it && o[it.id] != null && readP(it.id).q[it.qi]).sort((a, b) => o[a.id] - o[b.id] || a.qi - b.qi);
}
const readWrongTotal = () => LEVELS.reduce((n, lv) => n + readWrongItems(lv).length, 0);
function renderReadNote(){
  let h = `<div class="page-title">오답노트${areaTag("read")}</div>`;
  if (!readWrongTotal()) h += `<div class="panel empty">틀린 독해 문제가 여기에 모여요.<br>다시 맞히면 자동으로 빠져요.</div>`;
  else {
    h += `<p class="note-tip">급수마다 「다시 풀기」를 누르면 그 급수의 틀린 문제만 지문과 함께 나와요. 맞히면 여기서 빠져요.</p>`;
    LEVELS.forEach(lv => { const list = readWrongItems(lv); if (!list.length) return;
      h += `<div class="panel"><h3><span class="chip-lv" ${lvChip(lv)}>${lv}</span>독해<small style="color:var(--ink-3);font-weight:500">${list.length}문제</small>
        <button class="gn-go rn-go" data-lv="${lv}">다시 풀기</button></h3>
        ${list.slice(0, 30).map(it => `<div class="gn-row">${readStem(it)}</div>`).join("")}
        ${list.length > 30 ? `<p class="note-tip" style="margin:8px 0 0">외 ${list.length - 30}문제</p>` : ""}</div>`; });
  }
  $("noteView").innerHTML = h;
  document.querySelectorAll(".rn-go").forEach(b => b.onclick = () => startRead(b.dataset.lv, readWrongItems(b.dataset.lv), {title: "오답노트", retry: true}));
}
function renderReadStats(){
  const st = REC.readStat, acc = st.total ? Math.round(st.ok / st.total * 100) : 0;
  const solvedOf = lv => { const ok = readSolved(lv); return readQs(lv).filter(it => ok.has(rKey(it))).length; };
  const solved = LEVELS.reduce((n, lv) => n + solvedOf(lv), 0);
  const days = [], names = ["일","월","화","수","목","금","토"];
  for (let i = 6; i >= 0; i--){
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
    days.push({n: st.days[k] || 0, label: i === 0 ? "오늘" : names[d.getDay()]});
  }
  const max = Math.max(20, ...days.map(d => d.n));
  const lvRows = LEVELS.filter(readReady).map(lv => {
    const t = readQs(lv).length || 1, n = solvedOf(lv), sets = readLv(lv).sets || [];
    const done = sets.map((_, i) => (REC.readSet || {})[lv + "." + (i + 1)]).filter(Boolean);
    return `<div class="lvrow" style="--lv-strong:${LV[lv].s}"><b>${lv}</b><div class="meter"><i style="width:${n / t * 100}%"></i></div><span>${n.toLocaleString()} / ${t.toLocaleString()}</span></div>
      <div class="g-typerow"><span>푼 세트 <b>${done.length}</b>/${sets.length}</span>${done.length ? `<span>세트 평균 <b>${Math.round(done.reduce((a, r) => a + r.ok / r.total, 0) / done.length * 100)}%</b></span>` : ""}</div>`; }).join("");
  $("statsView").innerHTML = `<div class="page-title">기록${areaTag("read")}</div>
    <div class="tiles">
      <div class="tile"><b>${st.days[today()] || 0}</b><span>오늘 푼 문제</span></div>
      <div class="tile"><b>${solved.toLocaleString()}</b><span>맞힌 문제</span></div>
      <div class="tile"><b>${acc}%</b><span>정답률</span></div>
    </div>
    <div class="panel"><h3>최근 7일</h3><div class="week">${days.map((d, i) =>
      `<div class="${i === 6 ? "now" : ""}"><i style="height:${d.n / max * 100}%"></i><span>${d.label}</span></div>`).join("")}</div></div>
    <div class="panel"><h3>급수별 진도</h3>${lvRows || `<p class="note-tip" style="margin:4px 0">독해 파일을 불러오면 급수별 진도가 표시돼요.</p>`}</div>
    ${dataPanel()}`;
  bindDataPanel();
}


/* ================= 오답노트 (일본어 쓰기 / 뜻 쓰기 따로) ================= */
const wrongWords = (qm = "jp") => REC[wrongKey(qm)].map(id => S.byId[id]).filter(Boolean);
const lvChip = lv => `style="background:${LV[lv].c};color:${LV[lv].d}"`;
function rowHTML(w){
  return `<div class="rv"><div class="kw"><span class="k">${esc(w.word)}</span><span class="r">${w.reading === w.word ? "" : esc(w.reading)}</span></div>
    <div class="m">${esc(w.meaning_ko)}<small>${esc(w.pos || "")}</small></div></div>`;
}
const inGrammar = () => S.lastStudy === "secView" && S.area === "grammar";
const inRead = () => S.lastStudy === "secView" && S.area === "read";
const areaTag = g => g === "read" ? `<span class="pt-area r">독해</span>` : `<span class="pt-area${g ? " g" : ""}">${g ? "문법" : "단어"}</span>`;
function renderNote(){
  if (inGrammar()) return renderGramNote();
  if (inRead()) return renderReadNote();
  const nm = S.noteMode || (NOTE_MODES[REC.mode] ? REC.mode : "jp");
  const ws = wrongWords(nm);
  let h = `<div class="page-title">오답노트${areaTag(false)}</div>
    <div class="seg note-seg">${Object.keys(NOTE_MODES).map(k => `<button data-n="${k}" class="${k === nm ? "on" : ""}">${NOTE_MODES[k]}<small>${wrongWords(k).length}</small></button>`).join("")}</div>`;
  const bindSeg = () => document.querySelectorAll(".note-seg button").forEach(b => b.onclick = () => { S.noteMode = b.dataset.n; renderNote(); });
  if (!ws.length){
    $("noteView").innerHTML = h + `<div class="panel empty">틀린 단어가 여기에 모여요.<br>다시 맞히면 자동으로 빠져요.</div>`;
    return bindSeg();
  }
  h += `<div class="note-cta"><div class="n">${ws.length}</div><div class="l">다시 맞힐 때까지<br>남아 있는 단어</div><button id="noteGo">오답만 풀기</button></div>
    <p class="note-tip">레벨 학습에도 오답이 한 번에 최대 ${REVIEW_MAX}개씩 섞여 나와요. 맞히면 여기서 빠져요.</p>`;
  LEVELS.forEach(lv => {
    const list = ws.filter(w => w.level === lv);
    if (!list.length) return;
    h += `<div class="panel"><h3><span class="chip-lv" ${lvChip(lv)}>${lv}</span>${LV[lv].t}<small style="color:var(--ink-3);font-weight:500">${list.length}개</small></h3>${list.map(rowHTML).join("")}</div>`;
  });
  $("noteView").innerHTML = h; bindSeg();
  $("noteGo").onclick = () => start(null, wrongWords(nm), "오답노트", nm);
}

/* ================= 기록 ================= */
const dataPanel = () => `<div class="panel"><h3>데이터</h3>
      <div class="data-row">
        <button class="btn ghost" id="bkSave">학습 기록 백업</button>
        <button class="btn ghost" id="bkLoad">백업 불러오기</button>
      </div>
      <div class="data-row"><button class="btn ghost" id="wordsReload">단어 파일 다시 불러오기</button><button class="btn ghost" id="gramReload">문법 파일 불러오기</button><button class="btn ghost" id="readReload">독해 파일 불러오기</button></div>
      <p class="data-note">단어·문법·독해 문제와 학습 기록은 이 iPhone 안에만 저장돼요. 홈 화면에서 앱을 삭제하면 함께 지워지니, 가끔 백업해 두세요.</p>
    </div>`;
function bindDataPanel(){
  $("bkSave").onclick = saveBackup;
  $("bkLoad").onclick = () => $("fileBackup").click();
  $("wordsReload").onclick = () => { $("setupMsg").textContent = ""; show("setupView"); };
  $("gramReload").onclick = () => { openGrammar(); pickGrammarFile(); };
  $("readReload").onclick = () => { openRead(); pickReadingFile(); };}
function renderStats(){
  if (inGrammar()) return renderGramStats();
  if (inRead()) return renderReadStats();
  const learned = LEVELS.reduce((a, lv) => a + learnedCount(lv), 0);
  const acc = REC.total ? Math.round(REC.ok / REC.total * 100) : 0;
  const days = [], names = ["일","월","화","수","목","금","토"];
  for (let i = 6; i >= 0; i--){
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
    days.push({n: REC.days[k] || 0, label: i === 0 ? "오늘" : names[d.getDay()]});
  }
  const max = Math.max(ROUND, ...days.map(d => d.n));
  $("statsView").innerHTML = `<div class="page-title">기록${areaTag(false)}</div>
    <div class="tiles">
      <div class="tile"><b>${REC.days[today()] || 0}</b><span>오늘 푼 단어</span></div>
      <div class="tile"><b>${learned.toLocaleString()}</b><span>익힌 단어</span></div>
      <div class="tile"><b>${acc}%</b><span>정답률</span></div>
    </div>
    <div class="panel"><h3>최근 7일</h3><div class="week">${days.map((d, i) =>
      `<div class="${i === 6 ? "now" : ""}"><i style="height:${d.n / max * 100}%"></i><span>${d.label}</span></div>`).join("")}</div></div>
    <div class="panel"><h3>레벨별 진도</h3>${LEVELS.map(lv => { const t = S.bank[lv].length || 1, n = Math.min(learnedCount(lv), t);
      return `<div class="lvrow" style="--lv-strong:${LV[lv].s}"><b>${lv}</b><div class="meter"><i style="width:${n / t * 100}%"></i></div><span>${n.toLocaleString()} / ${t.toLocaleString()}</span></div>`; }).join("")}</div>
    ${dataPanel()}`;
  bindDataPanel();
}
async function saveBackup(){
  const blob = new Blob([JSON.stringify({type:"jlpt-tango-backup", date:today(), rec:REC})], {type:"application/json"});
  const name = `tango-backup-${today()}.json`;
  try {
    const file = new File([blob], name, {type:"application/json"});
    if (navigator.canShare && navigator.canShare({files:[file]})) { await navigator.share({files:[file], title:name}); return; }
  } catch(e) { if (e && e.name === "AbortError") return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$("fileBackup").onchange = async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.type !== "jlpt-tango-backup" || !d.rec) throw 0;
    REC = loadRec(d.rec); saveRec(); show(S.tab);
  } catch(_) { alertBox("백업 파일을 읽지 못했어요."); }
};
function alertBox(t){ const m = document.createElement("div"); m.className = "toast"; m.textContent = t; $("screen").appendChild(m); setTimeout(() => m.remove(), 2600); }

/* ================= 문제 구성 ================= */
function shuffle(a){ a = a.slice(); for (let i = a.length - 1; i > 0; i--){ const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; }
function setQM(qm){
  S.qm = qm;
  ["qm-jp","qm-ko","qm-book","qm-test"].forEach(c => $("screen").classList.toggle(c, c === "qm-" + qm));
}
function start(lv, words, title, qm = "jp"){
  if (lv){ REC.lastLevel = lv; saveRec(); }
  setQM(qm);
  S.level = lv; S.title = title || ""; S.idx = 0; S.marks = []; S.isRetry = !!words; S.review = new Set();
  if (words){
    S.deck = shuffle(qm === "test" ? words.filter(canExam) : words).slice(0, ROUND);
  } else {
    // 1) 이 레벨의 오답 최대 4개  2) 아직 안 맞힌 새 단어  3) 모자라면 이미 맞힌 단어
    const rv = shuffle(wrongWords(qm).filter(w => w.level === lv)).slice(0, REVIEW_MAX);
    rv.forEach(w => S.review.add(w.id));
    const learned = new Set(learnedOf(qm)[lv]);
    const pool = S.bank[lv].filter(w => !S.review.has(w.id) && (qm !== "test" || canExam(w)));
    let fresh = shuffle(pool.filter(w => !learned.has(w.id))).slice(0, ROUND - rv.length);
    if (fresh.length < ROUND - rv.length) fresh = fresh.concat(shuffle(pool.filter(w => learned.has(w.id))).slice(0, ROUND - rv.length - fresh.length));
    S.deck = shuffle([...rv, ...fresh]);
  }
  newWord(); show("quizView");
}
function newWord(){
  S.phase = "answer"; S.recog = "";
  S.strokes = []; S.base = null;
  clearStamp(); $("flash").classList.remove("flipped"); $("flash").style.removeProperty("--back-h");
  $("hint").textContent = S.qm === "ko" ? "뜻을 한국어로 쓰세요" : "여기에 쓰세요";
  S.q = S.qm === "test" ? makeExam(S.deck[S.idx]) : null;
  redraw(); syncTools(); updateUI(); fitFront();
  if (S.qm === "test"){ document.querySelector(".q-card").scrollTop = 0; $("exam").scrollTop = 0; }
}

/* ================= 시험: JLPT 문자·어휘 형식 4지선다 =================
   ① 한자 읽기  ② 한자 표기  ③ 빈칸 채우기 — 예문 속 표제어로 문제를 만듦 */
const HAS_KANJI = /[\u3400-\u9fff々]/;
const exText = w => (w.ex || []).map(t => t[0]).join("");
const canExam = w => { const t = exText(w); return !!t && t.includes(w.word); };
const kanaOnly = s => !HAS_KANJI.test(s);
const DAK = {}; ["かが","きぎ","くぐ","けげ","こご","さざ","しじ","すず","せぜ","そぞ","ただ","ちぢ","つづ","てで","とど","はば","ひび","ふぶ","へべ","ほぼ"]
  .forEach(([a, b]) => { DAK[a] = b; DAK[b] = a; });
["はぱ","ひぴ","ふぷ","へぺ","ほぽ"].forEach(([a, b]) => { DAK[b] = a; });
const O_ROW = "おこごそぞとどのほぼぽもよろょ", E_ROW = "えけげせぜてでねへべぺめれ";
const SMALL2 = {"ゃ":"や","ゅ":"ゆ","ょ":"よ"}, LARGE2 = {"や":"ゃ","ゆ":"ゅ","よ":"ょ"};
function readingFakes(r){        // 실제 시험처럼 탁음·장음·촉음·요음을 살짝 바꾼 오답
  const out = new Set(), a = [...r];
  a.forEach((c, i) => {
    if (DAK[c] && a[i - 1] !== "っ") out.add(a.slice(0, i).join("") + DAK[c] + a.slice(i + 1).join(""));
    if (c === "は" || c === "ひ" || c === "ふ" || c === "へ" || c === "ほ") out.add(a.slice(0, i).join("") + String.fromCharCode(c.charCodeAt(0) + 2) + a.slice(i + 1).join(""));
    if (SMALL2[c]) out.add(a.slice(0, i).join("") + SMALL2[c] + a.slice(i + 1).join(""));
    if (LARGE2[c] && i > 0 && "きぎしじちにひびぴみり".includes(a[i - 1])) out.add(a.slice(0, i).join("") + LARGE2[c] + a.slice(i + 1).join(""));
    if (c === "っ") out.add(a.slice(0, i).join("") + a.slice(i + 1).join(""));
    if (c === "う" && i > 0 && O_ROW.includes(a[i - 1])) out.add(a.slice(0, i).join("") + a.slice(i + 1).join(""));
    if (c === "い" && i > 0 && E_ROW.includes(a[i - 1])) out.add(a.slice(0, i).join("") + a.slice(i + 1).join(""));
    if (i < a.length - 1 && O_ROW.includes(c) && !"うっんゃゅょ".includes(a[i + 1])) out.add(a.slice(0, i + 1).join("") + "う" + a.slice(i + 1).join(""));
    if (i > 0 && i < a.length - 1 && !"っんーゃゅょぁぃぅぇぉ".includes(a[i - 1]) && "かきくけこさしすせそたちつてとぱぴぷぺぽ".includes(c)) out.add(a.slice(0, i).join("") + "っ" + a.slice(i).join(""));
    if (c === "ん" && i > 0) out.add(a.slice(0, i).join("") + a.slice(i + 1).join(""));
  });
  out.delete(r); out.delete("");
  return shuffle([...out]);
}
let KUN = null, KLV = null;
const lvNum = lv => 6 - +String(lv).slice(1);      // N5→1 … N1→5 (어려울수록 큼)
function kunMap(){     // 한자 한 글자 단어에서 「한자 → 읽는 소리」 모음 (+ 그 한자가 처음 나오는 레벨)
  if (KUN) return KUN;
  KUN = {}; KLV = {};
  S.words.forEach(x => [...x.word].forEach(c => { if (HAS_KANJI.test(c)) KLV[c] = Math.min(KLV[c] || 9, lvNum(x.level)); }));
  S.words.forEach(x => { const m = x.word.match(/^(.)([ぁ-ん]*)$/);
    if (m && HAS_KANJI.test(m[1]) && x.reading.endsWith(m[2]) && x.reading.length > m[2].length)
      (KUN[m[1]] = KUN[m[1]] || new Set()).add(x.reading.slice(0, x.reading.length - m[2].length)); });
  return KUN;
}
const firstPos = w => String(w.pos || "").split(/[·・,\s]/)[0];
function pickOthers(list, n, ok){ const r = []; for (const x of shuffle(list)) { if (r.length >= n) break; if (ok(x) && !r.includes(x)) r.push(x); } return r; }
/* ---------- 한자 읽기 데이터(kanjiyomi.js)로 글자별 읽기를 나누고, 같은 소리 한자를 찾기 ---------- */
const kata2hira = t => String(t).replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
const KY = () => window.KYOMI || {};
const yomiOf = k => { const e = KY()[k]; return e ? [...e[0].split(","), ...e[1].split(",")].filter(Boolean) : []; };
const RENDAKU = {か:"が",き:"ぎ",く:"ぐ",け:"げ",こ:"ご",さ:"ざ",し:"じ",す:"ず",せ:"ぜ",そ:"ぞ",た:"だ",ち:"ぢ",つ:"づ",て:"で",と:"ど",は:"ば",ひ:"び",ふ:"ぶ",へ:"べ",ほ:"ぼ"};
const HANDAKU = {は:"ぱ",ひ:"ぴ",ふ:"ぷ",へ:"ぺ",ほ:"ぽ"};
function yomiVariants(r, first, last){        // 연탁(が행 등)·촉음화(っ) 변형까지
  const v = new Set([r]);
  if (!first){ if (RENDAKU[r[0]]) v.add(RENDAKU[r[0]] + r.slice(1)); if (HANDAKU[r[0]]) v.add(HANDAKU[r[0]] + r.slice(1)); }
  if (!last && /[つくちき]$/.test(r)) v.add(r.slice(0, -1) + "っ");
  return [...v];
}
function splitReading(word, reading){          // 優勝/ゆうしょう → [{ch:優, r:ゆう, base:ゆう}, {ch:勝, r:しょう, base:しょう}]
  const chs = [...word], rd = kata2hira(reading);
  const go = (i, pos) => {
    if (i === chs.length) return pos === rd.length ? [] : null;
    const ch = chs[i];
    if (!HAS_KANJI.test(ch)){ const h = kata2hira(ch); if (!rd.startsWith(h, pos)) return null; const r = go(i + 1, pos + h.length); return r ? [{ch, r:h, base:h}, ...r] : null; }
    for (const base of yomiOf(ch)) for (const v of yomiVariants(base, i === 0, i === chs.length - 1)){
      if (!rd.startsWith(v, pos)) continue;
      const r = go(i + 1, pos + v.length); if (r) return [{ch, r:v, base}, ...r];
    }
    return null;
  };
  return go(0, 0);
}
let READ_IDX = null;
function readIdx(){ if (READ_IDX) return READ_IDX; READ_IDX = {};
  Object.keys(KY()).forEach(k => yomiOf(k).forEach(r => (READ_IDX[r] = READ_IDX[r] || []).push(k))); return READ_IDX; }
const kanjiOk = (k, w) => { const e = KY()[k]; if (!e || !e[2]) return false; return e[2] >= +w.level.slice(1) - 1; };   // 문제 레벨보다 너무 어려운 한자 제외
// 표기 오답: 한 글자를 같은 소리의 다른 한자로 바꾼 가짜 표기 (예: 優勝 → 憂勝, 有勝)
function homophoneFakes(w){
  const seg = splitReading(w.word, w.reading); if (!seg) return [];
  const out = [];
  seg.forEach((t, i) => { if (!HAS_KANJI.test(t.ch)) return;
    shuffle((readIdx()[t.base] || []).filter(k => k !== t.ch && kanjiOk(k, w))).slice(0, 4).forEach(k => {
      const f = seg.map((u, j) => j === i ? k : u.ch).join("");
      if (!out.includes(f) && !S.words.some(x => x.word === f)) out.push(f); }); });
  // 서로 다른 글자를 바꾼 보기가 고루 섞이도록
  const byPos = seg.map((_, i) => out.filter(f => [...f][i] !== seg[i].ch));
  const mixed = []; for (let r = 0; mixed.length < out.length && r < 4; r++) byPos.forEach(l => { if (l[r] && !mixed.includes(l[r])) mixed.push(l[r]); });
  return mixed;
}
// 읽기 오답: 한 글자의 읽기를 그 한자의 다른 읽기로 바꾼 것 (예: 生活 せいかつ → しょうかつ)
function altReadingFakes(w){
  const seg = splitReading(w.word, w.reading); if (!seg) return [];
  const out = [];
  seg.forEach((t, i) => { if (!HAS_KANJI.test(t.ch)) return;
    yomiOf(t.ch).filter(r => r !== t.base && r.length >= 2).slice(0, 3).forEach(r => {
      const f = seg.map((u, j) => j === i ? r : u.r).join("");
      if (f !== kata2hira(w.reading) && !out.includes(f)) out.push(f); }); });
  return shuffle(out);
}
const sharesKanji = (a, b) => [...a].some(c => HAS_KANJI.test(c) && b.includes(c));

/* JLPT 문자·어휘 6유형 — 레벨별 출제 여부는 공식 구성(가이드북 표6)을 따름 */
const EXAM_TYPES = {
  read:  {jp:"漢字読み",     ko:"한자 읽기",    lv:["N1","N2","N3","N4","N5"]},
  write: {jp:"表記",         ko:"한자 표기",    lv:["N2","N3","N4","N5"]},
  form:  {jp:"語形成",       ko:"단어 만들기",  lv:["N2"]},
  blank: {jp:"文脈規定",     ko:"빈칸 채우기",  lv:["N1","N2","N3","N4","N5"]},
  para:  {jp:"言い換え類義", ko:"비슷한 말",    lv:["N1","N2","N3","N4","N5"]},
  usage: {jp:"用法",         ko:"쓰임새",       lv:["N1","N2","N3","N4"]}
};
const INS = {   // [N4·N5 쉬운 안내문, N3 이상 안내문]
  read:  ["＿＿＿の ことばは ひらがなで どう かきますか。", "＿＿＿の言葉の読み方として最もよいものを、1・2・3・4から一つえらびなさい。"],
  write: ["＿＿＿の ことばは どう かきますか。", "＿＿＿の言葉を漢字で書くとき、最もよいものを、1・2・3・4から一つえらびなさい。"],
  form:  ["（　　）に なにを いれますか。", "（　　）に入れるのに最もよいものを、1・2・3・4から一つえらびなさい。"],
  blank: ["（　　）に なにを いれますか。", "（　　）に入れるのに最もよいものを、1・2・3・4から一つえらびなさい。"],
  para:  ["＿＿＿の ことばと だいたい おなじ いみの ことばは どれですか。", "＿＿＿の言葉に意味が最も近いものを、1・2・3・4から一つえらびなさい。"],
  usage: ["つぎの ことばの つかいかたで いちばん いい ものを えらんで ください。", "次の言葉の使い方として最もよいものを、1・2・3・4から一つえらびなさい。"]
};
// 품사 묶음: 같은 묶음끼리만 보기로 섞음
const posGroup = w => { const p = firstPos(w);
  return /동사/.test(p) ? "verb" : p === "형용사" ? "adj" : p === "형용동사" ? "na" : p === "부사" ? "adv" : p === "명사" ? "noun" : p; };
// 한국어 뜻을 낱말 단위로 (괄호 설명·기호 제거)
const koToks = m => new Set(String(m).split(/[\/,;·、]/).map(x => x.replace(/[(（〔\[][^)）〕\]]*[)）〕\]]/g, "").replace(/[^가-힣]/g, "")).filter(x => x.length >= 2));
const overlap = (a, b) => { let n = 0; a.forEach(x => { if (b.has(x)) n++; }); return n; };
const ALLK = /^[㐀-鿿々]+$/;
// 비슷한 말 정답 후보: 뜻이 겹치되, 한자음이 같아 생긴 동음이의(市長·市場 → 시장)는 빼기
function synonymOf(w){
  const tw = koToks(w.meaning_ko), g = posGroup(w);
  const sinoLike = (x, t) => ALLK.test(x.word) && [...x.word].length === t.length;
  const c = S.words.filter(x => {
    if (x.word === w.word || x.reading === w.reading || posGroup(x) !== g || w.word.includes(x.word) || x.word.includes(w.word)) return false;
    const tx = koToks(x.meaning_ko), shared = [...tw].filter(t => tx.has(t));
    if (!shared.length) return false;
    if (shared.every(t => sinoLike(x, t) && sinoLike(w, t))) return false;
    if (g === "noun") return shared.length >= 2 || [...x.word].some(ch => HAS_KANJI.test(ch) && w.word.includes(ch));
    return true;
  });
  const sameLv = c.filter(x => lvNum(x.level) <= lvNum(w.level));
  return (sameLv.length ? sameLv : c)[Math.random() * (sameLv.length || c.length) | 0] || null;
}
// 단어 만들기(語形成): 접두·접미 한 글자를 빈칸으로
const AFFIX_PRE = [["不","無","非","未"], ["再","超","反","副","準"], ["高","低","最","超"], ["新","旧","元","前","初"], ["全","総","各","諸","主"], ["半","真","大","小"]];
const AFFIX_SUF = [["的","性","化","感"], ["者","家","員","手"], ["力","率","度","性"], ["費","料","代","金"], ["界","層","側","面"], ["観","論","法","式"], ["上","下","中","後"], ["製","産","用","風","状","型"]];
const ALL_PRE = [...new Set(AFFIX_PRE.flat())], ALL_SUF = [...new Set(AFFIX_SUF.flat())];
function affixOf(w){
  const wd = w.word, has = t => S.words.some(x => x.word === t);
  if ([...wd].length >= 3 && ALL_PRE.includes(wd[0]) && has(wd.slice(1))) return {side:"pre", a:wd[0], base:wd.slice(1)};
  if ([...wd].length >= 3 && ALL_SUF.includes(wd.slice(-1)) && has(wd.slice(0, -1))) return {side:"suf", a:wd.slice(-1), base:wd.slice(0, -1)};
  return null;
}
function examTypesFor(w){
  const hasK = HAS_KANJI.test(w.word) && w.reading && w.reading !== w.word;
  return Object.keys(EXAM_TYPES).filter(t => EXAM_TYPES[t].lv.includes(w.level) && (
    t === "read" || t === "write" ? hasK : t === "form" ? !!affixOf(w) : true));
}
function makeExam(w, force){
  const text = exText(w), at = text.indexOf(w.word);
  const before = esc(text.slice(0, at)), after = esc(text.slice(at + w.word.length));
  const formal = w.level === "N1" || w.level === "N2" || w.level === "N3";
  let types = examTypesFor(w);
  if (force && types.includes(force)) types = [force];
  for (const type of shuffle(types)){
    let correct, others = [], sent, hl = "";
    if (type === "read"){
      correct = w.reading;
      const alt = altReadingFakes(w).slice(0, 1 + (Math.random() < .5 ? 1 : 0));
      others = [...alt, ...readingFakes(w.reading).filter(r => !alt.includes(r))].slice(0, 3);
      if (others.length < 3) others = others.concat(pickOthers(S.words.map(x => x.reading), 3 - others.length,
        r => r !== correct && !others.includes(r) && Math.abs(r.length - correct.length) <= 1 && r[0] === correct[0]));
      sent = `${before}<u>${esc(w.word)}</u>${after}`;
    }
    if (type === "write"){
      correct = w.word;
      const len = [...w.word].length, ks = [...w.word].filter(c => HAS_KANJI.test(c));
      const same = x => x.word !== w.word && x.reading !== w.reading && [...x.word].length === len && HAS_KANJI.test(x.word);
      others = homophoneFakes(w).slice(0, 3);
      if (others.length < 3) others = others.concat(pickOthers(S.words, 3 - others.length, x => same(x) && !others.includes(x.word) && [...x.word].some(c => ks.includes(c))).map(x => x.word));
      // 한 글자 + 오쿠리가나 단어: 읽는 소리가 같은(또는 비슷한) 다른 한자로 바꾼 가짜 표기 (例: 濡れる → 塗れる)
      const m1 = w.word.match(/^(.)([ぁ-ん]*)$/);
      if (m1 && HAS_KANJI.test(m1[1]) && w.reading.endsWith(m1[2])){
        const kr = w.reading.slice(0, w.reading.length - m1[2].length), km = kunMap();
        const easy = k => KLV[k] <= lvNum(w.level) + 1;
        const sameR = Object.keys(km).filter(k => k !== m1[1] && easy(k) && km[k].has(kr));
        const nearR = Object.keys(km).filter(k => k !== m1[1] && easy(k) && [...km[k]].some(r => r[0] === kr[0] && r.length === kr.length));
        for (const k of [...shuffle(sameR), ...shuffle(nearR)]){
          if (others.length >= 3) break;
          const f = k + m1[2];
          if (!others.includes(f) && !S.words.some(x => x.word === f && x.reading === w.reading)) others.push(f);
        }
      }
      const kpool = S.bank[w.level].flatMap(x => [...x.word].filter(c => HAS_KANJI.test(c)));
      for (let t = 0; others.length < 3 && t < 40; t++){
        const a = [...w.word], idx = a.map((c, i) => HAS_KANJI.test(c) ? i : -1).filter(i => i >= 0);
        a[idx[Math.random() * idx.length | 0]] = kpool[Math.random() * kpool.length | 0];
        const f = a.join("");
        if (f !== w.word && !others.includes(f) && !S.words.some(x => x.word === f && x.reading === w.reading)) others.push(f);
      }
      sent = `${before}<u>${esc(w.reading)}</u>${after}`;
    }
    if (type === "form"){
      const af = affixOf(w); correct = af.a;
      const groups = af.side === "pre" ? AFFIX_PRE : AFFIX_SUF, all = af.side === "pre" ? ALL_PRE : ALL_SUF;
      const make = c => af.side === "pre" ? c + af.base : af.base + c;
      const fine = c => c !== af.a && !others.includes(c) && !S.words.some(x => x.word === make(c));   // 진짜 단어가 되는 보기는 빼기
      const near = groups.filter(g => g.includes(af.a)).flat();
      others = shuffle(near).filter(fine).slice(0, 3);
      if (others.length < 3) others = others.concat(shuffle(all).filter(fine).slice(0, 3 - others.length));
      const blank = `<span class="blank">（　　）</span>`;
      sent = before + (af.side === "pre" ? blank + esc(af.base) : esc(af.base) + blank) + after;
    }
    if (type === "blank"){
      correct = w.word;
      const pos = firstPos(w), len = [...w.word].length;
      const tw = koToks(w.meaning_ko), g = posGroup(w);
      const ok = x => x.word !== w.word && x.meaning_ko !== w.meaning_ko && !text.includes(x.word) && x.reading !== w.reading && !overlap(koToks(x.meaning_ko), tw);
      const near = lvNum(w.level), lvOk = x => Math.abs(lvNum(x.level) - near) <= 1;
      const ending = x => /[ぁ-ん]$/.test(w.word) ? x.word.slice(-1) === w.word.slice(-1) : true;    // 동사·형용사는 끝 글자도 맞추기
      others = pickOthers(S.words, 3, x => ok(x) && lvOk(x) && posGroup(x) === g && sharesKanji(x.word, w.word) && [...x.word].length === len).map(x => x.word);
      if (others.length < 3) others = others.concat(pickOthers(S.bank[w.level], 3 - others.length, x => ok(x) && !others.includes(x.word) && posGroup(x) === g && ending(x) && Math.abs([...x.word].length - len) <= 1).map(x => x.word));
      if (others.length < 3) others = others.concat(pickOthers(S.bank[w.level], 3 - others.length, x => ok(x) && !others.includes(x.word) && firstPos(x) === pos && Math.abs([...x.word].length - len) <= 1).map(x => x.word));
      if (others.length < 3) others = others.concat(pickOthers(S.bank[w.level], 3 - others.length, x => ok(x) && firstPos(x) === pos && !others.includes(x.word)).map(x => x.word));
      if (others.length < 3) others = others.concat(pickOthers(S.words, 3 - others.length, x => ok(x) && !others.includes(x.word)).map(x => x.word));
      sent = `${before}<span class="blank">（　　）</span>${after}`;
    }
    if (type === "para"){
      const syn = synonymOf(w); if (!syn) continue;
      correct = syn.word;
      const tw = koToks(w.meaning_ko), ts = koToks(syn.meaning_ko), g = posGroup(w);
      const ok = x => x.word !== w.word && x.word !== syn.word && posGroup(x) === g && !overlap(koToks(x.meaning_ko), tw) && !overlap(koToks(x.meaning_ko), ts);
      const lvOk = x => Math.abs(lvNum(x.level) - lvNum(w.level)) <= 1;
      others = pickOthers(S.words, 2, x => ok(x) && lvOk(x) && (sharesKanji(x.word, w.word) || sharesKanji(x.word, syn.word))).map(x => x.word);
      if (others.length < 3) others = others.concat(pickOthers(S.bank[w.level], 3 - others.length, x => ok(x) && !others.includes(x.word) && Math.abs([...x.word].length - [...syn.word].length) <= 1).map(x => x.word));
      if (others.length < 3) others = others.concat(pickOthers(S.bank[w.level], 3 - others.length, x => ok(x) && !others.includes(x.word)).map(x => x.word));
      sent = `${before}<u>${esc(w.word)}</u>${after}`;
    }
    if (type === "usage"){
      // 정답: 이 단어의 예문 / 오답: 같은 품사 다른 단어의 예문에 이 단어를 끼워 넣은 문장
      const g = posGroup(w), tw = koToks(w.meaning_ko);
      const nextOf = (t, wd) => t.charAt(t.indexOf(wd) + wd.length);
      const suru = (t, wd) => t.slice(t.indexOf(wd) + wd.length).startsWith("し") || t.slice(t.indexOf(wd) + wd.length).startsWith("する");
      const myNext = nextOf(text, w.word), mySuru = /サ변/.test(w.pos || "");
      const base = x => x.word !== w.word && posGroup(x) === g && firstPos(x) === firstPos(w) && canExam(x)
        && !overlap(koToks(x.meaning_ko), tw) && [...x.word].length >= 2 && !exText(x).includes(w.word)
        && (!suru(exText(x), x.word) || mySuru);                     // 「~する」 자리에는 する가 붙는 말만
      const pool = shuffle(S.bank[w.level].concat(S.words.filter(x => Math.abs(lvNum(x.level) - lvNum(w.level)) <= 1)));
      let src = pickOthers(pool, 3, x => base(x) && nextOf(exText(x), x.word) === myNext);       // 뒤 글자(조사)까지 같은 문장 우선
      if (src.length < 3) src = src.concat(pickOthers(pool, 3 - src.length, x => base(x) && !src.includes(x) && /[はがをにでとのもへ]/.test(nextOf(exText(x), x.word)) === /[はがをにでとのもへ]/.test(myNext)));
      if (src.length < 3) continue;
      correct = text; hl = w.word;
      others = src.map(x => exText(x).replace(x.word, w.word));
      sent = `<span class="target">${esc(w.word)}</span>`;
    }
    if (!correct || others.length < 3) continue;
    const opts = shuffle([correct, ...others.slice(0, 3)]);
    return {type, ins: INS[type][formal ? 1 : 0], sent, opts, answer: opts.indexOf(correct), picked: -1, hl};
  }
  return makeExam(w, "blank");     // 어떤 유형도 못 만들면 빈칸 채우기
}
// 결과 칸 정답 표시: 보기에 뜻이 안 붙는 유형(읽기·단어 만들기·쓰임새)은 뜻을 함께
function examAnswer(w){
  const q = S.q, a = q.opts[q.answer], rd = w.reading === w.word ? "" : ` (${esc(w.reading)})`;
  if (q.type === "read") return `<span class="jp">${esc(a)}</span> · ${esc(w.word)} · ${esc(w.meaning_ko)}`;
  if (q.type === "form") return `<span class="jp">${esc(a)}</span> → ${esc(w.word)}${rd} · ${esc(w.meaning_ko)}`;
  if (q.type === "usage") return `${q.answer + 1}번 문장 · ${esc(w.word)}${rd} · ${esc(w.meaning_ko)}`;
  if (q.type === "para") return `<span class="jp">${esc(a)}</span> ≒ ${esc(w.word)}`;
  return `<span class="jp">${esc(a)}</span>${rd}`;
}
function renderExam(w){
  const q = S.q, done = S.phase !== "answer", T = EXAM_TYPES[q.type];
  $("qIns").innerHTML = `<div class="q-type"><b>${T.jp}</b><span>${T.ko}</span></div>${esc(q.ins)}`;
  let sent = q.sent;
  if (done && (q.type === "blank" || q.type === "form")) sent = sent.replace('<span class="blank">（　　）</span>', `<u>${esc(q.opts[q.answer])}</u>`);
  $("qSent").innerHTML = sent;
  $("qSent").classList.toggle("usage", q.type === "usage");
  $("qKo").textContent = w.example_ko || ""; $("qKo").classList.toggle("show", done && !!w.example_ko);
  $("chipQ").textContent = w.level; $("rvTagQ").classList.toggle("on", S.review.has(w.id));
  const gloss = t => { if (!done || q.type === "read" || q.type === "form" || q.type === "usage") return "";
    const x = S.words.find(v => v.word === t); return x ? esc(x.meaning_ko) : ""; };
  const label = t => q.hl ? esc(t).split(esc(q.hl)).join(`<u>${esc(q.hl)}</u>`) : esc(t);
  $("qOpts").classList.toggle("sent-opts", q.type === "usage");
  $("qOpts").innerHTML = q.opts.map((t, i) => {
    const cls = !done ? "" : i === q.answer ? "right" : i === q.picked ? "wrong" : "dim";
    return `<button class="opt ${cls}" data-i="${i}" ${done ? "disabled" : ""}><span class="no">${i + 1}</span><span class="tx"><span class="w">${label(t)}</span><span class="gl">${gloss(t)}</span></span></button>`;
  }).join("");
  if (!done) $("qOpts").querySelectorAll(".opt").forEach(b => b.onclick = () => pickOption(+b.dataset.i));
  $("exam").classList.toggle("done", done);
  if (done && S.mode === "vertical") requestAnimationFrame(() => {   // 보기와 뜻이 다 보이도록 아래로
    const ex = $("exam"); ex.scrollTo({top: ex.scrollHeight, behavior: "smooth"}); });
}
function pickOption(i){
  if (S.phase !== "answer") return;
  const w = S.deck[S.idx];
  S.q.picked = i;
  S.recog = S.q.type === "usage" ? `${i + 1}번 문장` : S.q.opts[i];
  finishGrade(w, i === S.q.answer);
}

/* ================= 단어장 ================= */
/* 간격 반복: 외웠어요 → 1일 → 3일 → 7일 → 30일 → 90일 뒤에 한 번씩 「다시 확인」 */
const MEMO_DAYS = [1, 3, 7, 30, 90], DAY = 864e5;
const isDue = id => { const m = REC.memo[id]; return !!m && m.s < MEMO_DAYS.length && Date.now() - m.t >= MEMO_DAYS[m.s] * DAY; };
function startBook(lv, again){
  REC.lastLevel = lv; saveRec();
  setQM("book");
  S.level = lv; S.title = ""; S.marks = []; S.review = new Set(); S.isRetry = false;
  const all = S.bank[lv];
  const due = shuffle(all.filter(w => isDue(w.id)));
  const rest = shuffle(all.filter(w => !isDue(w.id) && !(REC.hideMemo && REC.memo[w.id])));
  S.deck = due.concat(rest); S.due = new Set(due.map(w => w.id));
  if (!S.deck.length){ alertBox("이 레벨의 단어를 모두 외웠어요. 건너뛰기를 끄면 다시 볼 수 있어요"); return; }
  S.idx = 0;
  S.phase = "book"; clearStamp(); $("flash").classList.remove("flipped");
  updateUI(); show("quizView");
  if (again) alertBox("한 바퀴 다 봤어요. 새로 섞어서 처음부터 보여드려요"); else showSwipeHint();
}
function bookGo(d, instant){
  const n = S.deck.length;
  if (d > 0 && S.idx >= n - 1) return startBook(S.level, true);     // 끝까지 보면 새로 섞어서 처음부터
  S.idx = Math.max(0, Math.min(n - 1, S.idx + d));
  const wasFlipped = $("flash").classList.contains("flipped");
  $("flash").classList.remove("flipped");
  if (wasFlipped && !instant){ fillFront(S.deck[S.idx]); updateBookBar(); syncMemo(S.deck[S.idx]); setTimeout(updateUI, 320); }
  else updateUI();
}
/* 스와이프: 왼쪽으로 밀면 다음, 오른쪽으로 밀면 이전. 살짝 탭하면 뒤집기 */
const SW = {x:0, y:0, dx:0, on:false, lock:null, moved:false, t:0, busy:false};
const flashEl = $("flash");
flashEl.addEventListener("pointerdown", e => {
  hideSwipeHint();
  if (S.phase !== "book" || SW.busy || (e.pointerType === "mouse" && e.button !== 0)) return;
  Object.assign(SW, {x:e.clientX, y:e.clientY, dx:0, on:true, lock:null, moved:false, t:performance.now()});
});
flashEl.addEventListener("pointermove", e => {
  if (!SW.on) return;
  const dx = e.clientX - SW.x, dy = e.clientY - SW.y;
  if (!SW.lock){ if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    SW.lock = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    if (SW.lock === "x"){ SW.moved = true; flashEl.classList.add("swiping"); try { flashEl.setPointerCapture(e.pointerId); } catch(_){} } }
  if (SW.lock !== "x") return;
  const edge = (dx > 0 && S.idx === 0);                 // 첫 장에서 오른쪽: 고무줄처럼 조금만
  SW.dx = edge ? dx * 0.25 : dx;
  flashEl.style.transform = `translateX(${SW.dx}px) rotate(${SW.dx / 40}deg)`;
});
function swipeEnd(){
  if (!SW.on) return; SW.on = false;
  flashEl.classList.remove("swiping");
  if (SW.lock !== "x") return;
  const w = flashEl.offsetWidth, v = Math.abs(SW.dx) / Math.max(1, performance.now() - SW.t);
  const d = SW.dx < 0 ? 1 : -1, go = (Math.abs(SW.dx) > w * 0.22 || (v > 0.5 && Math.abs(SW.dx) > 30)) && !(d < 0 && S.idx === 0);
  flashEl.classList.add("settle");
  if (!go){ flashEl.style.transform = ""; setTimeout(() => flashEl.classList.remove("settle"), 300); return; }
  SW.busy = true;
  flashEl.style.transform = `translateX(${-d * w * 1.15}px) rotate(${-d * 8}deg)`; flashEl.style.opacity = "0";
  setTimeout(() => {
    flashEl.classList.add("noflip"); flashEl.classList.remove("settle", "flipped");
    flashEl.style.transform = `translateX(${d * w * 0.35}px)`;
    bookGo(d, true);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      flashEl.classList.remove("noflip"); flashEl.classList.add("settle"); flashEl.style.transform = ""; flashEl.style.opacity = "";
      setTimeout(() => { flashEl.classList.remove("settle"); SW.busy = false; }, 300);
    }));
  }, 230);
}
flashEl.addEventListener("pointerup", swipeEnd);
flashEl.addEventListener("pointercancel", swipeEnd);
// 카드 아랫단 버튼: 카드 뒤집기 대신 외웠어요 / 잊었어요 / 아직 알아요
flashEl.querySelectorAll(".card-foot button").forEach(b => b.addEventListener("click", e => {
  e.stopPropagation();
  if (SW.moved){ SW.moved = false; return; }
  if (SW.busy) return;
  $({memo:"memoBtn", forgot:"forgotBtn", know:"knowBtn"}[b.dataset.act]).click();
}));
flashEl.addEventListener("click", () => {
  if (SW.moved){ SW.moved = false; return; }
  if (S.phase === "book" && !SW.busy) flashEl.classList.toggle("flipped");
});
// 처음 들어올 때만 잠깐 안내 → 터치하거나 시간이 지나면 서서히 사라짐
let hintTimer = 0;
function showSwipeHint(){ const h = $("swipeHint"); clearTimeout(hintTimer); h.classList.add("on"); hintTimer = setTimeout(hideSwipeHint, 2600); }
function hideSwipeHint(){ clearTimeout(hintTimer); $("swipeHint").classList.remove("on"); }
$("prevBtn").onclick = () => bookGo(-1);
$("memoBtn").onclick = () => {
  const w = S.deck[S.idx]; if (!w) return;
  if (REC.memo[w.id]) delete REC.memo[w.id]; else REC.memo[w.id] = {t: Date.now(), s: 0};
  saveRec(); syncMemo(w);
};
// 다시 확인 카드: 알면 다음 간격으로, 잊었으면 외웠어요 표시를 풀고 다음 카드로
$("knowBtn").onclick = () => { const w = S.deck[S.idx], m = REC.memo[w.id];
  if (m){ m.s++; m.t = Date.now(); } S.due.delete(w.id); saveRec(); bookGo(1); };
$("forgotBtn").onclick = () => { const w = S.deck[S.idx];
  delete REC.memo[w.id]; S.due.delete(w.id); saveRec(); alertBox("다시 외울 단어로 돌려놨어요"); bookGo(1); };
function syncMemo(w){
  const book = S.phase === "book" && !!w, due = book && S.due && S.due.has(w.id);
  const on = book && !!REC.memo[w.id];
  $("flash").classList.toggle("is-memo", on && !due);
  $("flash").classList.toggle("is-due", !!due);
  $("screen").classList.toggle("due", !!due);
  $("memoBtn").setAttribute("aria-pressed", on ? "true" : "false");
  document.querySelectorAll(".cf-memo").forEach(b => b.setAttribute("aria-pressed", on ? "true" : "false"));
}
$("hideMemo").onchange = e => { REC.hideMemo = e.target.checked; saveRec(); };

/* ================= 필기 칸 (손글씨 입력) ================= */
const cv = $("canvas"), ctx = cv.getContext("2d");
let drawing = null, view = {s:1, ox:0, oy:0};
function resizeCanvas(){
  const dpr = devicePixelRatio || 1;
  if (!cv.offsetWidth) return;
  cv.width = cv.offsetWidth * dpr; cv.height = cv.offsetHeight * dpr;
  redraw();
}
/* 획은 처음 쓴 크기 기준 좌표로 저장 → 칸 크기가 바뀌면 비율 유지한 채 축소해서 다시 그림 */
function redraw(){
  const cw = cv.offsetWidth, ch = cv.offsetHeight;
  if (!cw || !ch) return;
  if (!S.base || !S.strokes.length) S.base = [cw, ch];
  const sc = Math.min(cw / S.base[0], ch / S.base[1], 1);
  view = {s:sc, ox:(cw - S.base[0] * sc) / 2, oy:(ch - S.base[1] * sc) / 2};
  const dpr = devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  ctx.setTransform(dpr * sc, 0, 0, dpr * sc, dpr * view.ox, dpr * view.oy);
  ctx.strokeStyle = "#1D2433"; ctx.lineWidth = 7; ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const s of S.strokes){
    ctx.beginPath();
    s.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
    if (s.length === 1) ctx.lineTo(s[0][0] + .1, s[0][1]);
    ctx.stroke();
  }
}
function pt(e){
  const r = cv.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * cv.offsetWidth, y = (e.clientY - r.top) / r.height * cv.offsetHeight;
  return [(x - view.ox) / view.s, (y - view.oy) / view.s];
}
cv.addEventListener("pointerdown", e => {
  if (S.phase !== "answer") return;
  e.preventDefault(); cv.setPointerCapture(e.pointerId);
  drawing = [pt(e)]; drawing.t = [Date.now()]; S.strokes.push(drawing); redraw(); syncTools();
});
cv.addEventListener("pointermove", e => { if (!drawing) return; e.preventDefault(); drawing.push(pt(e)); drawing.t.push(Date.now()); redraw(); });
["pointerup", "pointercancel"].forEach(t => cv.addEventListener(t, () => { drawing = null; }));
function syncTools(){
  const has = S.strokes.length > 0, locked = S.phase !== "answer";
  $("undo").disabled = $("clear").disabled = locked || !has;
  $("sheet").classList.toggle("locked", locked);
  $("hint").style.display = has || locked ? "none" : "grid";
  if (S.phase === "answer") $("action").disabled = !has;
}
$("undo").onclick = () => { S.strokes.pop(); redraw(); syncTools(); };
$("clear").onclick = () => { S.strokes = []; redraw(); syncTools(); };
new ResizeObserver(() => resizeCanvas()).observe($("sheet"));

/* ================= 채점 ================= */
const SMALL = {"ぁ":"あ","ぃ":"い","ぅ":"う","ぇ":"え","ぉ":"お","っ":"つ","ゃ":"や","ゅ":"ゆ","ょ":"よ","ゎ":"わ","ゕ":"か","ゖ":"け"};
function normChar(c){
  if (c >= "ァ" && c <= "ヶ") c = String.fromCharCode(c.charCodeAt(0) - 0x60);   // 가타카나 → 히라가나
  if (SMALL[c]) c = SMALL[c];                                                       // 작은 글자 → 큰 글자 (손글씨로는 크기 구분 불가)
  if ("ー一－―‐-".includes(c)) c = "ー";                                             // 장음 기호와 一 구분 불가
  return c;
}
const normStr = s => [...String(s).replace(/[～〜~\s・]/g, "")].map(normChar);
function answers(w){
  const set = new Set([w.word, w.reading, ...(w.accept || [])].filter(Boolean));
  return [...set].map(normStr).filter(a => a.length);
}
/* 1순위: Google 손글씨 인식 (여러 글자를 통째로 인식)
   2순위: 기기 안 인식 (인터넷이 없거나 Google 응답이 없을 때만) */
const GOOGLE_HW = [
  ["https://inputtools.google.com/request?itc=ja-t-i0-handwrit&app=translate", "text/plain;charset=UTF-8"],
  ["https://inputtools.google.com/request?itc=ja-t-i0-handwrit&app=translate", "application/json; charset=UTF-8"],
  ["https://www.google.com/inputtools/request?ime=handwriting&app=mobilesearch&cs=1&oe=UTF-8", "text/plain;charset=UTF-8"],
  ["https://www.google.com/inputtools/request?ime=handwriting&app=mobilesearch&cs=1&oe=UTF-8", "application/json; charset=UTF-8"],
];
async function googleRecognize(strokes, lang = "ja"){
  const ink = strokes.map(s => [s.map(p => Math.round(p[0])), s.map(p => Math.round(p[1])), s.t ? s.t.map(t => t - s.t[0]) : s.map((_, i) => i * 16)]);
  const body = JSON.stringify({app_version:0.4, api_level:"537.36", device:navigator.userAgent, input_type:0, options:"enable_pre_space",
    requests:[{writing_guide:{writing_area_width:Math.round(S.base[0]), writing_area_height:Math.round(S.base[1])},
               pre_context:"", max_num_results:10, max_completions:0, language:lang, ink}]});
  // 지난번에 성공한 방식부터 시도
  let first = 0; try { first = +(localStorage.getItem("jlpt-hw-ep") || 0); } catch(_) {}
  const order = [first, ...GOOGLE_HW.keys()].filter((v, i, a) => a.indexOf(v) === i && GOOGLE_HW[v]);
  for (const k of order){
    const [url, type] = GOOGLE_HW[k];
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 3500);
    try {
      const res = await fetch(url, {method:"POST", mode:"cors", credentials:"omit", signal:ctl.signal, headers:{"Content-Type":type}, body});
      const j = await res.json();
      if (j[0] === "SUCCESS" && j[1] && j[1][0] && Array.isArray(j[1][0][1])){
        localStorage.setItem("jlpt-hw-ep", k);
        return j[1][0][1];
      }
    } catch(e) {
      if (e.name === "AbortError" && !navigator.onLine) break;
    } finally { clearTimeout(timer); }
  }
  return null;
}
async function waitLocal(){
  if (window.KanjiCanvas && KanjiCanvas.refPatterns.length) return;
  await new Promise(r => { const t = setInterval(() => { if (window.KanjiCanvas && KanjiCanvas.refPatterns.length){ clearInterval(t); r(); } }, 100); });
}
async function gradeHandwriting(w){
  const ans = answers(w), key = a => a.join("");
  const keys = new Set(ans.map(key));
  const cands = await googleRecognize(S.strokes);
  if (cands && cands.length){
    const hit = cands.find(c => keys.has(key(normStr(c))));
    S.recog = hit ? w.word : cands[0];
    return !!hit;
  }
  alertBox(navigator.onLine ? "온라인 인식에 연결하지 못해 기기 안 인식으로 채점했어요" : "인터넷이 없어 기기 안 인식으로 채점했어요");
  await waitLocal();
  const r = HWSEG.match(S.strokes, ans);
  S.recog = r.ok ? w.word : (r.guess || "？");
  return r.ok;
}

/* 뜻 쓰기: 한국어 뜻 비교 — 「/ , ·」로 나눈 뜻 중 하나와 같으면 정답. 괄호 속 설명은 있어도 없어도 됨, 「~하다」 유무도 허용 */
const normKo = t => String(t).replace(/[^가-힣a-zA-Z0-9]/g, "");
const koVariants = t => { const a = normKo(t); const v = new Set([a]); const m = a.match(/^(.+?)(하다|되다)$/); if (m) v.add(m[1]); return v; };
function koAnswers(w){
  const set = new Set();
  String(w.meaning_ko).split(/[\/,;·、]|\s~\s/).forEach(part => {
    [part.replace(/[(（〔\[][^)）〕\]]*[)）〕\]]/g, ""), part].forEach(p => { if (normKo(p)) koVariants(p).forEach(x => set.add(x)); });
  });
  return set;
}
async function gradeKorean(w){
  const cands = await googleRecognize(S.strokes, "ko");
  if (!cands || !cands.length) return null;        // 인식 불가 → 직접 채점
  const ans = koAnswers(w);
  const hit = cands.find(c => [...koVariants(c)].some(x => x && ans.has(x)));
  S.recog = hit ? w.meaning_ko : cands[0];
  return !!hit;
}

function recordResult(w, ok){
  const L = learnedOf(S.qm), K = wrongKey(S.qm);
  REC.total++; if (ok) REC.ok++;
  const d = today(); REC.days[d] = (REC.days[d] || 0) + 1;
  if (ok){
    if (!L[w.level].includes(w.id)) L[w.level].push(w.id);
    REC[K] = REC[K].filter(x => x !== w.id);
  } else if (!REC[K].includes(w.id)) REC[K].push(w.id);
  S.unmemo = null;
  if (!ok && REC.memo[w.id]){          // 외웠다고 표시했는데 틀렸으면 단어장에 다시 나오도록
    S.unmemo = {id: w.id, m: REC.memo[w.id]}; delete REC.memo[w.id];
    setTimeout(() => alertBox("틀린 단어라 「외웠어요」 표시를 풀었어요"), 600);
  }
  saveRec();
}
function undoWrong(w){   // 「맞게 썼어요」: 인식 오류 바로잡기
  const L = learnedOf(S.qm), K = wrongKey(S.qm);
  if (S.unmemo && S.unmemo.id === w.id){ REC.memo[w.id] = S.unmemo.m; S.unmemo = null; }
  REC.ok++;
  if (!L[w.level].includes(w.id)) L[w.level].push(w.id);
  REC[K] = REC[K].filter(x => x !== w.id);
  saveRec();
}

async function submit(){
  const w = S.deck[S.idx];
  S.phase = "grading"; syncTools(); $("action").disabled = true; setAct("채점 중…");
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
  const ok = S.qm === "ko" ? await gradeKorean(w) : await gradeHandwriting(w);
  $("flash").classList.add("flipped");
  if (ok === null){   // 인터넷이 없어 한국어를 인식할 수 없음 → 정답을 보고 직접 채점
    S.phase = "self"; updateUI(); fitBack(); return;
  }
  finishGrade(w, ok);
}
function finishGrade(w, ok){
  S.marks[S.idx] = ok; S.phase = "checked";
  recordResult(w, ok);
  updateUI();
  if (S.qm !== "test"){ fitBack(); stamp(ok); }
}
$("action").onclick = () => {
  if (S.phase === "book") return bookGo(1);
  if (S.phase === "answer") submit(); else if (S.phase === "checked") next();
};
$("back").onclick = () => show(S.tab);

function next(){
  S.idx++;
  if (S.idx >= S.deck.length){ S.phase = "finished"; updateUI(); }
  else newWord();
}

/* ================= 빨간 펜 표시 ================= */
function stamp(ok){
  const svg = $("stamp");
  svg.classList.remove("draw");
  svg.innerHTML = ok
    ? `<path d="M118 34 C 70 22, 26 58, 34 108 C 42 160, 112 178, 152 140 C 188 104, 168 44, 112 38" stroke-width="11"/>`
    : `<path d="M56 50 Q 100 98 146 152" stroke-width="12"/><path d="M148 48 Q 104 98 54 150" stroke-width="12"/>`;
  svg.querySelectorAll("path").forEach(p => { const len = p.getTotalLength(); p.style.strokeDasharray = len; p.style.strokeDashoffset = len; });
  requestAnimationFrame(() => svg.classList.add("draw"));
}
function clearStamp(){ $("stamp").innerHTML = ""; $("stamp").classList.remove("draw"); }

const MARK_OK = `<svg class="mark" viewBox="0 0 40 40"><circle cx="20" cy="20" r="14" fill="none" stroke="#12A15E" stroke-width="4"/></svg>`;
const MARK_NG = `<svg class="mark" viewBox="0 0 40 40"><path d="M10 10 L30 30 M30 10 L10 30" stroke="#EE4B30" stroke-width="4.5" stroke-linecap="round"/></svg>`;

/* 세로 화면: 뒷면(정답+예문) 높이에 맞춰 카드 크기 결정 */
function fitBack(){
  const flash = $("flash"), back = document.querySelector(".back");
  if (S.mode !== "vertical") { flash.style.removeProperty("--back-h"); return; }
  const prev = back.style.cssText;
  back.style.cssText = "position:static; visibility:hidden; transform:none; overflow:visible; height:auto";
  const need = back.offsetHeight;
  back.style.cssText = prev;
  const mh = $("main").clientHeight;
  flash.style.setProperty("--back-h", Math.min(Math.max(need, mh * 0.42), mh * 0.74) + "px");
}

function fitFront(){
  const flash = $("flash"), front = document.querySelector(".front");
  if (S.mode !== "vertical" || S.qm !== "ko") { flash.style.removeProperty("--front-h"); return; }
  const fj = front.querySelector(".f-jp"), prev = front.style.cssText, prevJ = fj.style.cssText;
  front.style.cssText = "position:static; visibility:hidden; overflow:visible; height:auto";
  fj.style.cssText = "height:auto";
  const need = front.offsetHeight;
  front.style.cssText = prev; fj.style.cssText = prevJ;
  const mh = $("main").clientHeight;
  if (!mh) return;      // 화면이 아직 안 보일 때는 나중에 다시 계산
  flash.style.setProperty("--front-h", Math.min(Math.max(need, mh * 0.34), mh * 0.6) + "px");
}

/* ================= 화면 갱신 ================= */
const esc = t => String(t).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);

function updateUI(){
  const fin = S.phase === "finished";
  const cur = S.deck[Math.min(S.idx, S.deck.length - 1)];
  const lv = (cur && cur.level) || S.level || "N5";
  const scr = $("screen");
  scr.style.setProperty("--lv", LV[lv].c); scr.style.setProperty("--lv-strong", LV[lv].s); scr.style.setProperty("--lv-d", LV[lv].d);

  const sub = S.isRetry ? "틀린 단어" : (MODES[S.qm].title || LV[S.level].t);
  $("qtitle").innerHTML = S.title ? esc(S.title) + (S.qm === "ko" ? `<span>뜻 쓰기</span>` : "") : `${S.level}<span>${sub}</span>`;
  const nOk = S.marks.filter(m => m === true).length, nNg = S.marks.filter(m => m === false).length;
  $("tally").innerHTML = `<span class="t-ok"><svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>${nOk}</span>
    <span class="t-ng"><svg viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>${nNg}</span>`;
  updateBookBar(fin);

  $("main").style.display = fin ? "none" : "";
  $("bottom").style.display = fin ? "none" : "";
  $("result").classList.toggle("show", fin);
  if (fin) return renderResult();

  const w = cur;
  fillFront(w);
  $("hint2").textContent = w.hint || ""; $("hint2").style.display = w.hint ? "" : "none";
  $("meaning").textContent = w.meaning_ko;
  $("pos").textContent = w.pos || "";
  $("meaningB").textContent = w.meaning_ko;
  $("posB").textContent = w.pos || "";
  $("kanji").textContent = w.word;
  $("reading").textContent = w.reading === w.word ? "" : w.reading;
  $("exJp").innerHTML = renderExample(w.ex || [], w.word, w.reading);
  $("exKo").textContent = w.example_ko || "";
  document.querySelector(".b-ex").style.display = (w.ex && w.ex.length) ? "" : "none";
  $("chipF").textContent = $("chipB").textContent = w.level;
  const isRv = S.review.has(w.id);
  $("rvTagF").classList.toggle("on", isRv); $("rvTagB").classList.toggle("on", isRv);
  if (S.qm === "test") renderExam(w);
  syncMemo(w);
  if (S.phase === "book"){
    $("prevBtn").disabled = S.idx === 0;
    $("action").disabled = false;
    setAct(S.idx >= S.deck.length - 1 ? "처음부터" : "다음 단어");
    return;
  }
  syncTools();

  const v = $("verdict"), act = $("action");
  // 시험: 보기마다 뜻이 붙으므로 결과 칸에는 읽기 문제일 때만 뜻을 덧붙임
  const ansHTML = S.qm === "test" ? examAnswer(w)
    : S.qm === "ko" ? esc(w.meaning_ko)
    : `<span class="jp">${esc(w.word)}</span>` + (w.reading === w.word ? "" : ` (${esc(w.reading)})`);
  if (S.phase === "self"){
    v.className = "verdict show";
    v.innerHTML = `<div class="txt"><div class="h">직접 채점</div><div class="s">인터넷이 없어 인식하지 못했어요</div></div>
      <div class="self-btns"><button class="fix-btn" id="selfOk">맞았어요</button><button class="fix-btn" id="selfNg">틀렸어요</button></div>`;
    $("selfOk").onclick = () => finishGrade(w, true);
    $("selfNg").onclick = () => { S.recog = "—"; finishGrade(w, false); };
    setAct("채점하고 넘어가기"); act.disabled = true;
    return;
  }
  if (S.phase === "answer"){
    v.className = "verdict";
    setAct(S.qm === "test" ? "보기를 고르세요" : "제출"); act.disabled = S.qm === "test" || !S.strokes.length;
  } else {
    const ok = S.marks[S.idx];
    v.className = "verdict show " + (ok ? "ok" : "ng");
    v.innerHTML = `${ok ? MARK_OK : MARK_NG}<div class="txt"><div class="h">${ok ? "정답" : "오답"}</div>
      <div class="s">${ok ? "정답 " : `${S.qm === "test" ? "고른 답" : "인식"} <span class="jp">${esc(S.recog)}</span> · 정답 `}${ok && S.qm === "jp" ? `<span class="jp">${esc(w.word)}</span>` : ansHTML}</div></div>
      ${ok || S.qm === "test" ? "" : `<button class="fix-btn" id="fixBtn">맞게 썼어요</button>`}`;
    if (!ok && S.qm !== "test") $("fixBtn").onclick = () => { S.marks[S.idx] = true; undoWrong(w); stamp(true); updateUI(); };
    setAct(S.idx + 1 < S.deck.length ? (S.qm === "test" ? "다음 문제" : "다음 단어") : "결과 보기");
    act.disabled = false;
  }
}

// 다음/제출 버튼 글자만 바꾸기 (단어장의 › 아이콘은 유지)
function setAct(t){ $("actionLabel").textContent = t; }
function updateBookBar(fin){
  $("bar").style.width = (fin ? 100 : S.phase === "book" ? (S.idx + 1) / S.deck.length * 100 : (S.idx / S.deck.length) * 100) + "%";
}
/* 앞면: 일본어 쓰기는 뜻, 뜻 쓰기·단어장은 단어 + 예문 */
function fillFront(w){
  $("fReading").textContent = w.reading === w.word ? "" : w.reading;
  $("fKanji").textContent = w.word;
  $("flash").style.setProperty("--len", Math.max(2, [...w.word].length));
  const hasEx = w.ex && w.ex.length;
  $("fEx").innerHTML = hasEx ? renderExample(w.ex, w.word, w.reading) : "";
  $("fExBox").style.display = hasEx ? "" : "none";
}

/* 예문: [본문, 후리가나] 토큰 → <ruby>, 표제어(활용형이면 어간)에 형광펜 */
function renderExample(tokens, word, reading){
  const full = tokens.map(t => t[0]).join("");
  const stem = s => s.replace(/[ぁ-ん]+$/, "");
  let a = -1, b = -1;
  for (const c of [word, stem(word), reading, reading.slice(0, -1)]){
    if (c && full.includes(c)){ a = full.indexOf(c); b = a + c.length; break; }
  }
  let html = "", pos = 0, open = false;
  const toggle = want => { if (want !== open){ html += want ? "<mark>" : "</mark>"; open = want; } };
  for (const [base, rt] of tokens){
    const s0 = pos, s1 = pos + base.length; pos = s1;
    if (rt){ toggle(a >= 0 && s0 < b && s1 > a); html += `<ruby>${esc(base)}<rt>${esc(rt)}</rt></ruby>`; }
    else for (let k = 0; k < base.length; k++){ toggle(a >= 0 && s0 + k >= a && s0 + k < b); html += esc(base[k]); }
  }
  toggle(false);
  return html;
}

function renderResult(){
  const total = S.deck.length, score = S.marks.filter(Boolean).length;
  const wrong = S.deck.filter((_, i) => !S.marks[i]);
  $("scoreNum").innerHTML = `${score}<small> / ${total}</small>`;
  $("scoreMsg").textContent = score === total ? "전부 맞혔어요" : `${wrong.length}개를 틀렸어요`;
  $("review").innerHTML = wrong.length
    ? `<h3>틀린 단어</h3>` + wrong.map(rowHTML).join("")
    : `<div class="perfect">틀린 단어가 없어요.<br>다음 레벨에 도전해 보세요.</div>`;
  const acts = $("actions"); acts.innerHTML = "";
  const add = (label, cls, fn) => { const b = document.createElement("button"); b.className = "btn " + cls; b.textContent = label; b.onclick = fn; acts.appendChild(b); };
  const qm = S.qm;
  if (wrong.length) add("틀린 단어만 다시 풀기", "primary", () => start(S.level, wrong, S.title, qm));
  add(S.level ? "새 단어로 계속하기" : "오답노트 다시 풀기", wrong.length ? "ghost" : "primary",
      () => S.level ? start(S.level, null, "", qm) : start(null, wrongWords(qm), "오답노트", qm));
  add("홈으로", "ghost", () => show(S.tab));
}

/* ================= 시작 ================= */
(async function boot(){
  applyMode();
  if ("serviceWorker" in navigator){
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !window.__reloaded){ window.__reloaded = true; location.reload(); } });
    navigator.serviceWorker.register("sw.js", {updateViaCache:"none"}).then(r => r.update()).catch(() => {});
  }
  let gram = null;
  try { gram = await DB.get("grammar"); } catch(_) {}
  if (gram) useGrammar(gram);
  let reading = null;
  try { reading = await DB.get("reading"); } catch(_) {}
  if (reading) useReading(reading);
  let words = null;
  try { words = await DB.get("words"); } catch(_) {}
  if (words && words.length){ useWords(words); show("mainView"); }
  else show("setupView");
})();
