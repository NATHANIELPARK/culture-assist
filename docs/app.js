// app.js — 화면, 한국어/영어 전환, 판정(advisor.py 이식), 피드백
"use strict";

// ---------------- 설정 ----------------
const APP_VERSION = "1.0.0";
const ORT_VERSION = "1.29.0";
const CDN = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const TIFF_LIBS = { pakoUrl: "https://cdn.jsdelivr.net/npm/pako@1.0.11/dist/pako_inflate.min.js", utifUrl: "https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.js" };
const ENGINE = Object.assign({}, TIFF_LIBS, window.LOCAL_ORT
  ? { ortUrl: new URL(window.LOCAL_ORT + "ort.wasm.min.js", location.href).href, wasmPaths: new URL(window.LOCAL_ORT, location.href).href }
  : { ortUrl: CDN + "ort.wasm.min.js", wasmPaths: CDN });
// 피드백 받을 곳. Google 설문을 만든 뒤 formUrl과 항목 번호(entry.xxxx)를 채우면 그 설문이 열린다. 비어 있으면 GitHub 이슈로 보낸다.
const FEEDBACK = {
  formUrl: "",
  entries: { summary: "", eye: "", measured: "", microscope: "", objective: "", cell: "", method: "", day: "", comment: "" },
  issueUrl: "https://github.com/NATHANIELPARK/culture-assist/issues/new",
};
const DEFAULTS = {
  target_low: 0.60, target_high: 0.80, cycle_single: 7, cycle_clump: 5, min_images: 2, spread_warn: 0.20,
  step_min: 0.5, step_max: 3.0, density_min: 1.0e4, density_max: 4.0e4, plan_target: 0.75,
};
const FIELD_OK = [1500, 4000];      // 4X 사진 가로 실제 길이(µm)로 그럴듯한 범위. 벗어나면 '검증 범위 밖' 표시

// ---------------- 문구 ----------------
const T = {
  ko: {
    title: "iPSC 면적 비율 점검",
    tagline: "계대일 위상차 사진에서 콜로니 면적 비율(confluency)을 재고, 다음 파종 밀도를 제안합니다.",
    privacy: "사진은 이 브라우저 안에서만 처리됩니다. 어디에도 업로드되지 않습니다.",
    scopeTitle: "검증 범위와 한계",
    scope1: "연구용입니다. GMP 출하 판정이나 임상 결정에 쓰지 마세요.",
    scope2: "검증 범위: 인간 iPSC, single cell culture, 4X 위상차, 계대일(D6–D7), 한 실험실의 사진.",
    scope3: "연구자 눈 추정 대비 평균 오차 4.4%p, 최대 12.2%p (사전에 나눠 둔 사진 12장). 눈 추정 자체도 사람마다 다릅니다.",
    scope4: "다음 파종 밀도 제안은 계산 모델이며, 실제로 밀도를 바꿔 심어 확인하지 않았습니다.",
    step1: "1. 사진 넣기", step1Help: "같은 plate를 같은 날 찍은 사진을 여러 장 넣으세요(권장 4장 이상). 한 plate 안에서도 사진마다 약 12%p 차이가 납니다.",
    drop: "사진을 끌어다 놓거나 눌러서 고르세요 (JPG, PNG, TIFF)",
    step2: "2. 사진 배율", scaleBar: "사진의 스케일 바로", scaleBarLen: "스케일 바 길이 (µm)", umpx: "µm/px 직접 입력", umpxVal: "µm/px",
    scaleHelp: "사진 아래쪽의 검정 또는 흰색 가로 막대를 찾아 길이를 잽니다. 막대가 없으면 µm/px를 직접 넣어 주세요.",
    step3: "3. 배양 정보 (선택)", seeded: "이번 파종 밀도 (cells/cm²)", method: "배양 방식", single: "single cell", clump: "clump",
    day: "배양 일차 (비우면 계대일)", run: "측정하기", running: "측정 중…", loading: "측정 엔진을 불러오는 중…",
    results: "결과", colImg: "사진", colConf: "면적 비율", colFlags: "확인할 점", colEye: "내 눈 추정 %",
    fieldInfo: (w, meta) => `시야 가로 약 ${w} µm${meta ? " (TIFF 정보)" : ""}`,
    flagWarn: "배경이 고르지 않아 오차가 클 수 있음", flagRange: "4X가 아닐 수 있음 (검증 범위 밖)", flagNoBar: "스케일 바를 찾지 못함 → µm/px 입력 필요",
    summary: "판단", mean: "평균", spread: "사진 간 차이", nextDensity: "다음 파종 밀도 제안",
    feedbackTitle: "피드백 보내기", feedbackHelp: "위 표에 '내 눈 추정 %'를 적어 주시면 외부 실험실 검증 자료가 됩니다. 측정값과 아래에 적은 숫자·문장만 보내며, 사진은 보내지 않습니다.",
    microscope: "현미경·카메라 (예: Nikon Ts2 + DS-Fi3)", objective: "대물렌즈", cell: "세포 (예: 인간 iPSC, 계대 수)", comment: "의견이나 요청",
    consent: "위 숫자와 문장을 개발자에게 보내는 데 동의합니다.", send: "피드백 보내기", copy: "내용 복사", copied: "복사했습니다",
    sendNote: "GitHub 이슈 화면이 열립니다. GitHub 계정이 없으면 '내용 복사' 후 이메일로 보내 주세요.",
    settings: "기관 기준 설정", sLow: "허용 하한 (%)", sHigh: "허용 상한 (%)", sPlan: "다음 파종 목표 (%)", sCycS: "single cell 주기 (일)", sCycC: "clump 주기 (일)",
    sDmin: "일반 파종 밀도 하한", sDmax: "일반 파종 밀도 상한", sReset: "기본값으로",
    footer: "만든 사람 Nathaniel Park · 연락 jubranp@gmail.com",
    act_hold: "판단 보류", act_feed: (c, d) => `배지 교체 (계대 예정일 D${c}까지 ${d}일)`, act_early: "연구자 확인: 예정일 전에 허용 상한 도달", act_pass: "계대",
    st_ok: "허용 범위", st_low: "허용 범위 미달", st_high: "허용 범위 초과(과밀)",
    n_few: (n, k) => `사진이 ${n}장입니다. 최소 ${k}장(권장 4장 이상)이 필요합니다.`,
    n_spread: (p) => `사진 간 차이가 ${p}%p입니다. 세포가 고르게 퍼지지 않았거나 촬영 위치가 치우쳤을 수 있어 평균을 덜 믿어야 합니다.`,
    n_warn: (k) => `${k}장은 배경이 고르지 않아 오차가 클 수 있습니다.`,
    n_early: (d, p) => `D${d}에 이미 ${p}%입니다. 계대를 당길지 확인하고, 다음에는 파종 밀도를 낮추세요.`,
    n_keep: "다음 passage도 같은 파종 밀도를 유지합니다.",
    n_model: (d, f, a, b) => `모델 계산으로는 ${d} cells/cm² (현재의 ${f}배, 범위 ${a}–${b})입니다.`,
    n_cap: (x, d) => `한 번에 ${x}배 넘게 바꾸지 않도록 ${d} cells/cm²로 제한했습니다. 결과를 보고 다시 조정하세요.`,
    n_assume: "이 환산은 '밀도가 달라도 콜로니 하나의 성장은 같다'는 가정에 기반하며, 계대일 구간에서는 검증하지 않았습니다.",
    n_range: (d, a, b, c) => `제안 밀도 ${d}는 설정한 일반 범위(${a}–${b}) 밖입니다. 이 범위로 심으면 ${c}일보다 일찍 허용 범위에 도달할 수 있으니 계대 주기도 함께 검토하세요.`,
    n_seed: "파종 밀도를 넣으면 다음 passage의 밀도를 제안합니다.",
    err: "측정 실패", noFiles: "사진을 넣어 주세요.",
  },
  en: {
    title: "iPSC Confluency Check",
    tagline: "Measures colony confluency on passage-day phase-contrast images and suggests the next seeding density.",
    privacy: "Images are processed only inside this browser. Nothing is uploaded.",
    scopeTitle: "Validated scope and limits",
    scope1: "Research use only. Do not use for GMP release or clinical decisions.",
    scope2: "Validated on: human iPSC, single-cell culture, 4X phase contrast, passage day (D6–D7), images from one lab.",
    scope3: "Mean error 4.4 pt (max 12.2 pt) against a researcher's visual estimate on 12 held-out images. Visual estimates also differ between people.",
    scope4: "The seeding-density suggestion comes from a calculation model and has not been tested by actually seeding at the suggested density.",
    step1: "1. Add images", step1Help: "Add several images of the same plate taken on the same day (4 or more recommended). Images of one plate differ by about 12 pt.",
    drop: "Drop images here or click to choose (JPG, PNG, TIFF)",
    step2: "2. Image scale", scaleBar: "From the scale bar", scaleBarLen: "Scale bar length (µm)", umpx: "Enter µm/px", umpxVal: "µm/px",
    scaleHelp: "Finds the solid black or white horizontal bar near the bottom of the image and measures its length. If there is no bar, enter µm/px.",
    step3: "3. Culture info (optional)", seeded: "Seeding density this passage (cells/cm²)", method: "Culture method", single: "single cell", clump: "clump",
    day: "Day after seeding (blank = passage day)", run: "Measure", running: "Measuring…", loading: "Loading the measurement engine…",
    results: "Results", colImg: "Image", colConf: "Confluency", colFlags: "Check", colEye: "Your estimate %",
    fieldInfo: (w, meta) => `Field width ≈ ${w} µm${meta ? " (from TIFF)" : ""}`,
    flagWarn: "Uneven background; error may be large", flagRange: "May not be 4X (outside validated range)", flagNoBar: "No scale bar found → enter µm/px",
    summary: "Decision", mean: "Mean", spread: "Spread between images", nextDensity: "Suggested next seeding density",
    feedbackTitle: "Send feedback", feedbackHelp: "If you fill in 'Your estimate %' in the table, it becomes validation data from another lab. Only the measured values and what you type below are sent, never the images.",
    microscope: "Microscope / camera (e.g., Nikon Ts2 + DS-Fi3)", objective: "Objective", cell: "Cells (e.g., human iPSC, passage)", comment: "Comments or requests",
    consent: "I agree to send the numbers and text above to the developer.", send: "Send feedback", copy: "Copy text", copied: "Copied",
    sendNote: "A GitHub issue page will open. Without a GitHub account, copy the text and send it by email.",
    settings: "Lab criteria", sLow: "Lower limit (%)", sHigh: "Upper limit (%)", sPlan: "Next-seeding target (%)", sCycS: "Single-cell cycle (days)", sCycC: "Clump cycle (days)",
    sDmin: "Typical density min", sDmax: "Typical density max", sReset: "Reset",
    footer: "Made by Nathaniel Park · Contact jubranp@gmail.com",
    act_hold: "Hold decision", act_feed: (c, d) => `Change medium (${d} day(s) until planned passage on D${c})`, act_early: "Researcher check: upper limit reached before the planned day", act_pass: "Passage",
    st_ok: "Within range", st_low: "Below range", st_high: "Above range (overgrown)",
    n_few: (n, k) => `Only ${n} image(s). At least ${k} are needed (4 or more recommended).`,
    n_spread: (p) => `Images differ by ${p} pt. Cells may be unevenly spread or fields were biased; trust the mean less.`,
    n_warn: (k) => `${k} image(s) have an uneven background; error may be large.`,
    n_early: (d, p) => `Already ${p}% on D${d}. Consider passaging earlier and lower the seeding density next time.`,
    n_keep: "Keep the same seeding density for the next passage.",
    n_model: (d, f, a, b) => `The model suggests ${d} cells/cm² (${f}× current, range ${a}–${b}).`,
    n_cap: (x, d) => `Limited to ${d} cells/cm² so the density changes by no more than ${x}× at once. Adjust again after seeing the result.`,
    n_assume: "This assumes each colony grows the same regardless of density. Not validated around passage day.",
    n_range: (d, a, b, c) => `Suggested density ${d} is outside your typical range (${a}–${b}). Seeding within that range may reach the target before day ${c}; review the passage cycle too.`,
    n_seed: "Enter the seeding density to get a suggestion for the next passage.",
    err: "Measurement failed", noFiles: "Please add images.",
  },
};
let lang = (() => {
  let saved = null;
  try { saved = localStorage.getItem("lang"); } catch { saved = null; }
  if (saved === "ko" || saved === "en") return saved;
  return (navigator.language || "").toLowerCase().startsWith("ko") ? "ko" : "en";
})();
const t = (k) => T[lang][k];
const fmt = (x) => Math.round(x).toLocaleString(lang === "ko" ? "ko-KR" : "en-US");
const $ = (s) => document.querySelector(s);

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = t(el.dataset.t); });
  document.querySelectorAll("[data-tp]").forEach((el) => { el.placeholder = t(el.dataset.tp); });
  document.title = t("title");
  $("#lang").textContent = lang === "ko" ? "English" : "한국어";
  if (state.done) renderResults();
}

// ---------------- 기준 설정 ----------------
function loadCfg() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem("cfg") || "{}"); } catch { s = {}; }
  return Object.assign({}, DEFAULTS, s);
}
function saveCfg(c) { try { localStorage.setItem("cfg", JSON.stringify(c)); } catch { /* 저장 못 해도 동작에는 문제없음 */ } }
let cfg = loadCfg();
const CFG_FIELDS = [["#sLow", "target_low", 100], ["#sHigh", "target_high", 100], ["#sPlan", "plan_target", 100], ["#sCycS", "cycle_single", 1], ["#sCycC", "cycle_clump", 1], ["#sDmin", "density_min", 1], ["#sDmax", "density_max", 1]];
function showCfg() { CFG_FIELDS.forEach(([id, k, m]) => { $(id).value = +(cfg[k] * m).toFixed(4); }); }
function readCfg() {
  const c = Object.assign({}, cfg);
  CFG_FIELDS.forEach(([id, k, m]) => { const v = parseFloat($(id).value); if (isFinite(v)) c[k] = v / m; });
  if (!(0 < c.target_low && c.target_low < c.target_high && c.target_high < 1)) return null;
  return c;
}

// ---------------- 판정 (advisor.py와 같은 규칙) ----------------
const densityFor = (cObs, nObs, cT) => { cObs = Math.min(Math.max(cObs, 0.01), 0.97); return nObs * Math.log(1 - cT) / Math.log(1 - cObs); };
function advise(confs, seeded, method, day, warns, c) {
  const cyc = c["cycle_" + method], out = { n: confs.length, notes: [], action: null };
  if (confs.length < c.min_images) { out.action = t("act_hold"); out.notes.push(T[lang].n_few(confs.length, c.min_images)); if (!confs.length) return out; }
  const m = confs.reduce((a, b) => a + b, 0) / confs.length;
  const sp = confs.length > 1 ? Math.max(...confs) - Math.min(...confs) : null;
  let se = null;
  if (confs.length > 1) { const v = confs.reduce((a, b) => a + (b - m) ** 2, 0) / (confs.length - 1); se = Math.sqrt(v) / Math.sqrt(confs.length); }
  Object.assign(out, { mean: m, spread: sp });
  if (sp !== null && sp > c.spread_warn) out.notes.push(T[lang].n_spread(Math.round(sp * 100)));
  if (warns) out.notes.push(T[lang].n_warn(warns));
  if (day !== null && day < cyc) {
    out.action = out.action || T[lang].act_feed(cyc, cyc - day);
    if (m >= c.target_high) { out.action = t("act_early"); out.notes.push(T[lang].n_early(day, Math.round(m * 100))); }
    return out;
  }
  const lo = c.target_low, hi = c.target_high;
  out.statusKey = lo <= m && m <= hi ? "st_ok" : m < lo ? "st_low" : "st_high";
  out.action = out.action || t("act_pass");
  if (!seeded) { out.notes.push(t("n_seed")); return out; }
  const mid = densityFor(m, seeded, Math.min(Math.max(c.plan_target, lo), hi));
  let rng = [densityFor(m, seeded, lo), densityFor(m, seeded, hi)].sort((a, b) => a - b);
  if (se) rng = [Math.min(rng[0], densityFor(Math.min(m + se, 0.97), seeded, lo)), Math.max(rng[1], densityFor(Math.max(m - se, 0.01), seeded, hi))];
  const f = mid / seeded, capped = Math.min(Math.max(f, c.step_min), c.step_max || Infinity);
  out.next = seeded * capped;
  if (out.statusKey === "st_ok") { out.notes.push(t("n_keep")); out.next = seeded; }
  else {
    out.notes.push(T[lang].n_model(fmt(mid), f.toFixed(1), fmt(rng[0]), fmt(rng[1])));
    if (capped !== f) out.notes.push(T[lang].n_cap(c.step_max, fmt(seeded * capped)));
    out.notes.push(t("n_assume"));
  }
  if (!(c.density_min <= out.next && out.next <= c.density_max)) out.notes.push(T[lang].n_range(fmt(out.next), fmt(c.density_min), fmt(c.density_max), cyc));
  return out;
}

// ---------------- 측정 ----------------
const state = { files: [], rows: [], done: false };
let worker = null, ready = null, seq = 0;
const pending = new Map();
function engine() {
  if (ready) return ready;
  worker = new Worker("worker.js");
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "ready") { pending.get("init")(); return; }
    if (m.type === "step") { const r = state.rows.find((x) => x.id === m.id); if (r) { r.stepName = m.step; } return; }
    const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m); }
  };
  ready = new Promise((res) => { pending.set("init", res); worker.postMessage({ type: "init", cfg: Object.assign({ modelUrl: new URL("colony_unet.onnx", location.href).href }, ENGINE) }); });
  return ready;
}
const ask = (msg) => new Promise((res) => { const id = ++seq; pending.set(id, res); worker.postMessage(Object.assign({ id }, msg)); });

async function run() {
  if (!state.files.length) { $("#status").textContent = t("noFiles"); return; }
  const c = readCfg(); if (!c) return; cfg = c; saveCfg(cfg);
  $("#run").disabled = true; $("#status").textContent = t("loading");
  await engine();
  state.rows = state.files.map((f, i) => ({ id: "r" + i, file: f, name: f.name }));
  state.done = false; renderResults();
  const mode = document.querySelector("input[name=scale]:checked").value;
  const barUm = parseFloat($("#barUm").value), umpx = parseFloat($("#umpx").value);
  for (const r of state.rows) {
    $("#status").textContent = `${t("running")} ${state.rows.indexOf(r) + 1}/${state.rows.length}`;
    const pr = await ask({ type: "probe", file: r.file });
    if (pr.type === "error") { r.error = pr.message; renderResults(); continue; }
    r.W0 = pr.W; r.H0 = pr.H;
    if (pr.umMeta) {                       // TIFF 메타데이터에 µm/px가 있으면 그 값을 씀
      r.umPerPx = pr.umMeta; r.meta = true;
    } else if (mode === "bar") {
      if (!pr.barPx || !(barUm > 0)) { r.noBar = true; renderResults(); continue; }
      r.umPerPx = barUm / pr.barPx;
    } else {
      if (!(umpx > 0)) { r.noBar = true; renderResults(); continue; }
      r.umPerPx = umpx;
    }
    r.field = r.umPerPx * r.W0;
    r.outRange = r.field < FIELD_OK[0] || r.field > FIELD_OK[1];
    const res = await ask({ type: "measure", file: r.file, umPerPx: r.umPerPx });
    if (res.type === "error") r.error = res.message; else Object.assign(r, res);
    renderResults();
  }
  state.done = true; $("#status").textContent = ""; $("#run").disabled = false; renderResults();
}

function renderResults() {
  const box = $("#results"); box.hidden = !state.rows.length;
  const tb = $("#rows"); tb.innerHTML = "";
  state.rows.forEach((r, i) => {
    const tr = document.createElement("tr");
    const flags = [];
    if (r.noBar) flags.push(t("flagNoBar"));
    if (r.warn) flags.push(t("flagWarn"));
    if (r.outRange) flags.push(t("flagRange"));
    if (r.field) flags.push(T[lang].fieldInfo(fmt(r.field), r.meta));
    if (r.error) flags.push(t("err") + ": " + r.error);
    const td0 = document.createElement("td");
    if (r.view) {
      const cv = document.createElement("canvas"); cv.width = r.W; cv.height = r.H; cv.className = "thumb";
      cv.getContext("2d").putImageData(new ImageData(r.view, r.W, r.H), 0, 0);
      cv.title = r.name; cv.onclick = () => openView(r); td0.appendChild(cv);
    }
    const nm = document.createElement("div"); nm.className = "fname"; nm.textContent = `#${i + 1} ${r.name}`; td0.appendChild(nm);
    const td1 = document.createElement("td"); td1.className = "num";
    td1.textContent = r.conf !== undefined ? (r.conf * 100).toFixed(1) + "%" : r.error || r.noBar ? "–" : "…";
    const td2 = document.createElement("td"); td2.textContent = flags.join(" · ");
    const td3 = document.createElement("td");
    const inp = document.createElement("input"); inp.type = "number"; inp.min = 0; inp.max = 100; inp.step = 1; inp.className = "eye";
    inp.value = r.eye ?? ""; inp.oninput = () => { r.eye = inp.value === "" ? undefined : +inp.value; };
    td3.appendChild(inp);
    [td0, td1, td2, td3].forEach((td) => tr.appendChild(td));
    tb.appendChild(tr);
  });
  const ok = state.rows.filter((r) => r.conf !== undefined);
  const sum = $("#summary");
  if (!state.done || !ok.length) { sum.hidden = true; return; }
  const seeded = parseFloat($("#seeded").value) || null, dayV = $("#day").value.trim(), day = dayV === "" ? null : parseFloat(dayV);
  const a = advise(ok.map((r) => r.conf), seeded, $("#method").value, day, ok.filter((r) => r.warn).length, cfg);
  sum.hidden = false;
  $("#action").textContent = a.action + (a.statusKey ? " — " + t(a.statusKey) : "");
  $("#action").dataset.status = a.statusKey || "";
  $("#mean").textContent = a.mean !== undefined ? (a.mean * 100).toFixed(1) + "%" : "–";
  $("#spread").textContent = a.spread !== null && a.spread !== undefined ? (a.spread * 100).toFixed(1) + (lang === "ko" ? "%p" : " pt") : "–";
  $("#next").textContent = a.next ? fmt(a.next) + " cells/cm²" : "–";
  const ul = $("#notes"); ul.innerHTML = "";
  a.notes.forEach((n) => { const li = document.createElement("li"); li.textContent = n; ul.appendChild(li); });
  state.advice = a;
}

function openView(r) {
  const d = $("#viewer"), cv = $("#big");
  cv.width = r.W; cv.height = r.H; cv.getContext("2d").putImageData(new ImageData(r.view, r.W, r.H), 0, 0);
  $("#bigName").textContent = `${r.name} — ${(r.conf * 100).toFixed(1)}%`;
  d.showModal();
}

// ---------------- 피드백 (숫자와 문장만) ----------------
function feedbackText() {
  const rows = state.rows.filter((r) => r.conf !== undefined);
  const lines = [
    `tool: culture-assist web ${APP_VERSION} (onnxruntime-web ${ORT_VERSION})`,
    `images: ${rows.length}`,
    ...rows.map((r, i) => `#${i + 1} measured ${(r.conf * 100).toFixed(1)}% | eye ${r.eye ?? "-"}% | field ${Math.round(r.field || 0)} µm${r.warn ? " | uneven bg" : ""}`),
    `microscope: ${$("#fbMic").value}`, `objective: ${$("#fbObj").value}`, `cells: ${$("#fbCell").value}`,
    `method: ${$("#method").value} | day: ${$("#day").value || "passage"}`,
    `comment: ${$("#fbCom").value}`,
  ];
  return lines.join("\n");
}
function sendFeedback() {
  if (!$("#consent").checked) return;
  const text = feedbackText();
  if (FEEDBACK.formUrl && FEEDBACK.entries.summary) {
    const p = new URLSearchParams({ usp: "pp_url" }); p.set(FEEDBACK.entries.summary, text);
    window.open(FEEDBACK.formUrl + "?" + p.toString(), "_blank", "noopener");
  } else {
    const p = new URLSearchParams({ title: "[feedback] confluency check", body: text, labels: "feedback" });
    window.open(FEEDBACK.issueUrl + "?" + p.toString(), "_blank", "noopener");
  }
}

// ---------------- 연결 ----------------
function setFiles(list) {
  state.files = [...list].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|bmp|webp|tiff?)$/i.test(f.name));
  $("#count").textContent = state.files.length ? `${state.files.length}` : "";
  $("#run").disabled = !state.files.length;
}
document.addEventListener("DOMContentLoaded", () => {
  showCfg(); applyLang();
  $("#lang").onclick = () => { lang = lang === "ko" ? "en" : "ko"; try { localStorage.setItem("lang", lang); } catch { /* 무시 */ } applyLang(); };
  const dz = $("#drop"), fi = $("#file");
  dz.onclick = () => fi.click();
  dz.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fi.click(); } };
  fi.onchange = () => setFiles(fi.files);
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("over"); };
  dz.ondragleave = () => dz.classList.remove("over");
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove("over"); setFiles(e.dataTransfer.files); };
  document.querySelectorAll("input[name=scale]").forEach((r) => (r.onchange = () => {
    const bar = $("input[name=scale]:checked").value === "bar";
    $("#barUm").disabled = !bar; $("#umpx").disabled = bar;
  }));
  $("#run").onclick = run;
  ["#seeded", "#method", "#day"].forEach((s) => ($(s).oninput = () => state.done && renderResults()));
  CFG_FIELDS.forEach(([id]) => ($(id).onchange = () => { const c = readCfg(); if (c) { cfg = c; saveCfg(cfg); if (state.done) renderResults(); } }));
  $("#sReset").onclick = () => { cfg = Object.assign({}, DEFAULTS); saveCfg(cfg); showCfg(); if (state.done) renderResults(); };
  $("#consent").onchange = () => { $("#send").disabled = !$("#consent").checked; };
  $("#send").onclick = sendFeedback;
  $("#copyFb").onclick = async () => { try { await navigator.clipboard.writeText(feedbackText()); $("#copyFb").textContent = t("copied"); setTimeout(() => ($("#copyFb").textContent = t("copy")), 1500); } catch { /* 복사 실패 시 무시 */ } };
  $("#close").onclick = () => $("#viewer").close();
  if (new URLSearchParams(location.search).has("lang")) { lang = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "ko"; applyLang(); }
});
