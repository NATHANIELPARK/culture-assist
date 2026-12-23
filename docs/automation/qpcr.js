// qPCR plate 구성 화면. 데이터는 build_qpcr.py가 만든 qpcr.json.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  let Q, R, clock = 0, playing = false, last = 0;
  const ROWS = "ABCDEFGH", CW = 34, X0 = 96, Y0 = 54;

  function draw() {
    const nc = R.samples.length * R.reps, nr = R.targets.length;
    let g = "";
    R.samples.forEach((s, si) => { const x = X0 + si * R.reps * CW; g += `<text x="${x + R.reps * CW / 2 - CW / 2}" y="12" class="qh" text-anchor="middle">${esc(s === "NC" ? "NC (물)" : s)}</text><line x1="${x - CW / 2 + 4}" x2="${x + R.reps * CW - CW / 2 - 4}" y1="18" y2="18" class="qr"/>`; });
    for (let c = 0; c < nc; c++) g += `<text x="${X0 + c * CW}" y="32" class="ax" text-anchor="middle">${c + 1}</text>`;
    R.targets.forEach((t, ti) => { g += `<text x="${X0 - CW / 2 - 6}" y="${Y0 + ti * CW + 4}" class="qh" text-anchor="end">${ROWS[ti]} · ${esc(t)}</text>`; for (let c = 0; c < nc; c++) g += `<circle id="q-${ROWS[ti]}${c + 1}" cx="${X0 + c * CW}" cy="${Y0 + ti * CW}" r="13" class="qw"/>`; });
    $("#qplate").setAttribute("viewBox", `0 0 ${X0 + nc * CW} ${Y0 + nr * CW}`); $("#qplate").innerHTML = g;
  }
  function tick() {
    const st = {}; let ph = "", lastText = "";
    for (const e of R.events) { if (e.t > clock) break; if (e.k === "phase") ph = e.text; else lastText = e.text; if (e.k === "disp") st[e.w] = e; }
    document.querySelectorAll("#qplate .qw").forEach((c) => { const e = st[c.id.slice(2)]; c.setAttribute("class", "qw" + (e ? (e.bad ? " bad" : e.tpl ? " full" : " mm") : "")); });
    $("#qclock").textContent = mmss(clock); $("#qseek").value = Math.round(1000 * clock / R.summary.dur);
    $("#qnow").innerHTML = `<b>${esc(ph || "준비")}</b><br><span class="muted">${esc(lastText)}</span>`;
    let n = 0; document.querySelectorAll("#qiss li[data-t]").forEach((li) => { const on = +li.dataset.t <= clock + 0.05; li.classList.toggle("pending", !on); if (on) n++; });
    $("#qisscount").textContent = `${n} / ${R.issues.length}`;
  }
  function load(id) {
    R = Q.runs.find((r) => r.id === id); clock = 0; playing = false; $("#qplay").textContent = "재생";
    const m = R.summary;
    $("#qsum").innerHTML = `<dt>걸리는 시간</dt><dd class="num">${mmss(m.dur)} <span class="muted small">(추정)</span></dd><dt>쓴 팁</dt><dd class="num">${m.tips}개</dd><dt>믿을 수 없게 된 well</dt><dd class="num" style="color:${m.bad_wells ? "var(--bad)" : "var(--ok)"}">${m.bad_wells} / ${m.wells}</dd><dt>master mix 준비량</dt><dd class="num">타깃당 ${m.mm_stock_ul} µL</dd>`;
    $("#qiss").innerHTML = R.issues.map((i) => `<li class="${i.level} pending" data-t="${i.t}"><button class="link t" data-qj="${i.t}">${mmss(i.t)}</button>${esc(i.text)}</li>`).join("");
    $("#qlayout").value = R.layout.map((r) => r.join("\t")).join("\n");
    $("#qcode").textContent = R.code;
    draw(); tick();
  }
  function frame(ts) { if (!playing) return; const dt = Math.max(0, Math.min(0.1, (ts - last) / 1000)); last = ts; clock += dt * 30; if (clock >= R.summary.dur) { clock = R.summary.dur; playing = false; $("#qplay").textContent = "처음부터"; } tick(); if (playing) requestAnimationFrame(frame); }
  window.initQpcr = async function () {
    if (Q) return;
    try { Q = await (await fetch("qpcr.json")).json(); } catch (e) { $("#qnow").textContent = "데이터를 불러오지 못했습니다. 새로 고침해 주세요."; return; }
    $("#qsc").innerHTML = Q.runs.map((r) => `<option value="${r.id}">${esc(r.title)}${r.summary.bad_wells ? " — 문제 well " + r.summary.bad_wells : " — 문제 없음"}</option>`).join("");
    $("#qsc").onchange = (e) => load(e.target.value);
    $("#qplay").onclick = () => { if (clock >= R.summary.dur) clock = 0; playing = !playing; $("#qplay").textContent = playing ? "멈춤" : "재생"; if (playing) { last = performance.now(); requestAnimationFrame(frame); } };
    $("#qseek").oninput = (e) => { clock = R.summary.dur * e.target.value / 1000; tick(); };
    $("#qiss").onclick = (e) => { const j = e.target.dataset.qj; if (j !== undefined) { clock = Math.max(0, +j - 3); tick(); } };
    $("#qcopy").onclick = async () => { try { await navigator.clipboard.writeText($("#qlayout").value); $("#qcopy").textContent = "복사됨"; } catch (e) { $("#qlayout").select(); $("#qcopy").textContent = "직접 복사해 주세요"; } };
    $("#qcodeBtn").onclick = () => $("#qcodeDlg").showModal();
    load(Q.runs[0].id);
  };
})();
