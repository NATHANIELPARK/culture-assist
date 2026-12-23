// 생산 규모 비교 + 바이오리액터 공정 모의 화면. 데이터는 production.py가 만든 production.json.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const sci = (v) => { const e = Math.floor(Math.log10(v)), m = v / 10 ** e; return (m === 1 ? "" : m.toFixed(1) + " × ") + "10" + String(e).replace(/\d/g, (d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[d]); };
  const dh = (h) => `${Math.floor(h / 24)}일 ${String(Math.round(h % 24)).padStart(2, "0")}시간`;
  let P, R, hour = 0, playing = false, last = 0;

  const PANELS = [
    { key: "X", title: "세포 밀도", unit: "백만 cells/mL", f: (v) => v / 1e6, fmt: (v) => v.toFixed(2), lines: (r) => [{ v: r.target / 1e6, label: "목표" }], samples: true },
    { key: "viab", title: "생존율", unit: "%", min: 50, max: 100, fmt: (v) => v.toFixed(1), lines: () => [{ v: P.rules.viab_min, label: "기준", bad: true }], samples: true },
    { key: "G", key2: "L", title: "포도당 · 젖산", unit: "mM", min: 0, fmt: (v) => v.toFixed(1), names: ["포도당", "젖산"] },
    { key: "pH", title: "pH", unit: "", min: 6.5, max: 7.5, fmt: (v) => v.toFixed(2), lines: () => [{ v: P.alarm.ph_bad, label: "경보", bad: true }] },
    { key: "T", title: "온도", unit: "°C", min: 30, max: 38, fmt: (v) => v.toFixed(1), lines: () => [{ v: P.env.temp, label: "37" }] },
    { key: "DO", title: "용존산소", unit: "% 공기 포화", min: 0, max: 100, fmt: (v) => v.toFixed(0), lines: () => [{ v: P.alarm.do_warn, label: "주의", bad: true }] },
    { key: "d", title: "응집체 지름", unit: "µm", min: 0, fmt: (v) => v.toFixed(0), lines: () => [{ v: P.rules.agg_bad, label: "경보", bad: true }], samples: true },
    { key: "perf", title: "관류 속도", unit: "배양 부피/일", min: 0, max: 3.2, fmt: (v) => v.toFixed(2) },
  ];
  const W = 320, H = 118, L = 34, Rm = 8, T = 8, B = 18;

  function chart(pn, r) {
    const s = r.series, f = pn.f || ((v) => v), tmax = 168;
    const vals = s.flatMap((p) => [f(p[pn.key]), pn.key2 ? f(p[pn.key2]) : null]).filter((v) => v !== null).concat((pn.lines ? pn.lines(r) : []).map((l) => l.v));
    const lo = pn.min ?? Math.min(...vals), hi0 = pn.max ?? Math.max(...vals) * 1.08, hi = hi0 > lo ? hi0 : lo + 1;
    const x = (t) => L + (W - L - Rm) * t / tmax, y = (v) => T + (H - T - B) * (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo));
    const path = (k) => s.map((p, i) => (i ? "L" : "M") + x(p.t).toFixed(1) + " " + y(f(p[k])).toFixed(1)).join("");
    let g = "";
    for (let d = 0; d <= 7; d++) g += `<line x1="${x(d * 24)}" x2="${x(d * 24)}" y1="${T}" y2="${H - B}" class="grid"/><text x="${x(d * 24)}" y="${H - 5}" class="ax" text-anchor="middle">${d}</text>`;
    g += `<text x="${L - 4}" y="${y(hi) + 4}" class="ax" text-anchor="end">${+hi.toFixed(1)}</text><text x="${L - 4}" y="${y(lo)}" class="ax" text-anchor="end">${+lo.toFixed(1)}</text>`;
    for (const l of pn.lines ? pn.lines(r) : []) g += `<line x1="${L}" x2="${W - Rm}" y1="${y(l.v)}" y2="${y(l.v)}" class="ref ${l.bad ? "bad" : ""}"/><text x="${W - Rm}" y="${y(l.v) - 3}" class="ax ${l.bad ? "badt" : ""}" text-anchor="end">${l.label}</text>`;
    for (const fl of r.faults) g += `<rect x="${x(fl.from)}" y="${T}" width="${x(fl.to) - x(fl.from)}" height="${H - T - B}" class="fault"/>`;
    g += `<path d="${path(pn.key)}" class="ln"/>` + (pn.key2 ? `<path d="${path(pn.key2)}" class="ln two"/>` : "");
    if (pn.samples) for (const sm of r.samples) g += `<circle cx="${x(sm.t)}" cy="${y(f(sm[pn.key]))}" r="2.6" class="smp"/>`;
    g += `<line class="cur" x1="0" x2="0" y1="${T}" y2="${H - B}" data-x0="${L}" data-x1="${W - Rm}"/>`;
    return `<figure class="pn"><figcaption><b>${pn.title}</b> <span class="muted">${pn.unit}</span><span class="val num" data-val="${pn.key}"></span></figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${pn.title} 시간 변화">${g}</svg>${pn.names ? `<div class="legend2"><span>${pn.names[0]}</span><span class="two">${pn.names[1]}</span></div>` : ""}</figure>`;
  }

  function at(r, h) { const s = r.series; let i = Math.min(s.length - 1, Math.floor(h)); while (i > 0 && s[i].t > h) i--; return s[i]; }
  function tick() {
    const end = R.summary.hours, p = at(R, hour);
    document.querySelectorAll("#charts .cur").forEach((c) => { const x = +c.dataset.x0 + (+c.dataset.x1 - +c.dataset.x0) * Math.min(hour, end) / 168; c.setAttribute("x1", x); c.setAttribute("x2", x); });
    for (const pn of PANELS) { const e = document.querySelector(`[data-val="${pn.key}"]`), f = pn.f || ((v) => v); e.textContent = pn.fmt(f(p[pn.key])) + (pn.key2 ? " · " + pn.fmt(p[pn.key2]) : ""); }
    $("#pclock").textContent = dh(hour); $("#pseek").value = Math.round(1000 * hour / end);
    let n = 0; document.querySelectorAll("#piss li[data-t]").forEach((li) => { const on = +li.dataset.t <= hour + 0.05; li.classList.toggle("pending", !on); if (on) n++; });
    $("#pisscount").textContent = `${n} / ${R.issues.length}`;
    document.querySelectorAll("#psamples tr[data-t]").forEach((tr) => tr.classList.toggle("pending", +tr.dataset.t > hour + 0.05));
    const fl = R.faults.find((f) => f.from <= hour && hour < f.to);
    $("#pnow").innerHTML = `교반 <span class="num">${p.rpm}</span> rpm` + (fl ? ` · <b style="color:var(--bad)">${fl.kind === "pump" ? "관류 펌프 정지 중" : "히터 꺼짐"}</b>` : "");
  }
  function load(id) {
    R = typeof id === "string" ? P.runs.find((r) => r.id === id) : id; hour = 0; playing = false; $("#pplay").textContent = "재생";
    const m = R.summary;
    $("#pnote").textContent = R.note;
    $("#psum").innerHTML = `<dt>결과</dt><dd>${m.harvest ? `<span style="color:var(--ok)">${dh(m.hours)}에 수확</span>` : `<span style="color:var(--bad)">7일 안에 수확하지 못함</span>`}</dd><dt>최종 밀도</dt><dd class="num">${(m.X / 1e6).toFixed(1)}백만 cells/mL (${m.fold}배)</dd><dt>총 세포 수</dt><dd class="num">${sci(m.total)} <span class="muted small">(${R.vol_ml} mL)</span></dd><dt>생존율</dt><dd class="num">${m.viab}%</dd><dt>쓴 배지</dt><dd class="num">${m.media_l} L</dd><dt>문제</dt><dd><span style="color:var(--bad)">경보 ${m.bad}</span> · <span style="color:var(--warn)">주의 ${m.warn}</span></dd>`;
    $("#charts").innerHTML = PANELS.map((pn) => chart(pn, R)).join("");
    $("#piss").innerHTML = R.issues.length ? R.issues.map((i) => `<li class="${i.level} pending" data-t="${i.t}"><button class="link t" data-pj="${i.t}">${dh(i.t)}</button>${esc(i.text)} <span class="muted">— ${esc(i.how)}로 확인</span></li>`).join("") : `<li>발견된 문제가 없습니다.</li>`;
    $("#psamples").innerHTML = `<tr><th>시료</th><th class="num">백만/mL</th><th class="num">생존율</th><th class="num">응집체 µm</th><th class="num">포도당 mM</th><th>판단</th></tr>` + R.samples.map((s) => `<tr data-t="${s.t}"><td>${s.t / 24}일차</td><td class="num">${(s.X / 1e6).toFixed(2)}</td><td class="num" style="color:${s.viab < P.rules.viab_min ? "var(--bad)" : "inherit"}">${s.viab}</td><td class="num" style="color:${s.d > P.rules.agg_bad ? "var(--bad)" : s.d > P.rules.agg_warn ? "var(--warn)" : "inherit"}">${s.d}</td><td class="num">${s.G}</td><td>${esc(s.act.join(" / ") || "계속")}</td></tr>`).join("");
    tick();
  }
  function frame(ts) { if (!playing) return; const dt = Math.max(0, Math.min(0.1, (ts - last) / 1000)); last = ts; hour += dt * 12; if (hour >= R.summary.hours) { hour = R.summary.hours; playing = false; $("#pplay").textContent = "처음부터"; } tick(); if (playing) requestAnimationFrame(frame); }
  function scale() {
    const tgt = +$("#ptarget").value, rows = P.scale.filter((r) => r.target === tgt);
    $("#pscale").innerHTML = `<tr><th>방식</th><th class="num">필요한 용기</th><th class="num">배지 교체 1회에 여는 횟수</th><th class="num">1회 배지</th><th>자동화 수단</th></tr>` + rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="num">${r.kind === "3D" ? "1기 · " + (r.media_l < 1 ? (r.media_l * 1000).toFixed(0) + " mL" : r.media_l.toLocaleString() + " L") : r.units.toLocaleString() + "개"}</td><td class="num" style="color:${r.opens > 200 ? "var(--bad)" : r.opens > 20 ? "var(--warn)" : "inherit"}">${r.kind === "3D" ? "0 (닫힌 계)" : r.opens.toLocaleString() + "회"}</td><td class="num">${r.kind === "3D" ? "관류" : r.media_l.toLocaleString() + " L"}</td><td>${esc(r.robot)}</td></tr>`).join("");
  }
  function camp(id) {
    const c = P.campaigns.find((x) => x.id === id), m = c.summary, col = { ok: "var(--ok)", warn: "var(--warn)", bad: "var(--bad)" };
    $("#cnote").textContent = c.note;
    $("#csum").innerHTML = `<dt>결과</dt><dd style="color:${m.met ? "var(--ok)" : "var(--bad)"}">${esc(m.verdict)}</dd><dt>최종 생존 세포</dt><dd class="num">${m.final ? sci(+m.final.toPrecision(2)) + "개" : "–"} <span class="muted small">/ 목표 ${sci(c.goal)}개</span></dd><dt>걸린 기간</dt><dd class="num">${m.days}일</dd><dt>쓴 배지</dt><dd class="num">${m.media_l} L</dd>`;
    $("#cflow").innerHTML = c.blocks.map((b) => b.kind === "stage"
      ? `<li class="${b.level}"><b>${esc(b.title)}</b> <button class="link" data-stage="${b.run}">그래프 보기</button><br><span class="muted">${esc(b.detail)}</span></li>`
      : `<li class="${b.steps.some((x) => x.level === "bad") ? "bad" : b.steps.some((x) => x.level === "warn") ? "warn" : "ok"}"><b>${esc(b.title)}</b><ol class="steps">${b.steps.map((x) => `<li><span class="num muted">${x.min}분</span> ${esc(x.name)}${x.detail ? `<br><span style="color:${x.level === "ok" ? "var(--muted)" : col[x.level]}">${esc(x.detail)}</span>` : ""}</li>`).join("")}</ol></li>`).join("");
    $("#cflow").onclick = (e) => { const i = e.target.dataset.stage; if (i === undefined) return; const r = c.stages[+i]; $("#psc").value = ""; $("#pstage").textContent = `${c.title} · ${r.title}`; load(r); $("#charts").scrollIntoView({ behavior: "smooth", block: "center" }); };
  }
  window.initProduction = async function () {
    if (P) return;
    try { P = await (await fetch("production.json")).json(); } catch (e) { $("#pnote").textContent = "데이터를 불러오지 못했습니다. 새로 고침해 주세요."; return; }
    $("#ptarget").innerHTML = [...new Set(P.scale.map((r) => r.target))].map((t) => `<option value="${t}"${t === 1e10 ? " selected" : ""}>${sci(t)}개</option>`).join("");
    $("#ptarget").onchange = scale; scale();
    $("#pyield").textContent = `2D 수율은 배양 경험에서 잡은 가정값(100 mm dish에서 D7에 8.0 × 10⁶개 = ${P.yield_2d.toLocaleString()} cells/cm²), 배지는 ${P.media_per_cm2} mL/cm². 현탁 밀도는 문헌 범위의 양 끝(2 × 10⁶, 3.5 × 10⁷ cells/mL)입니다.`;
    $("#psc").innerHTML = P.runs.map((r) => `<option value="${r.id}">${esc(r.title)}${r.summary.bad ? " — 경보 " + r.summary.bad : r.summary.warn ? " — 주의 " + r.summary.warn : " — 문제 없음"}</option>`).join("");
    $("#psc").onchange = (e) => { $("#pstage").textContent = ""; load(e.target.value); };
    $("#csc").innerHTML = P.campaigns.map((c) => `<option value="${c.id}">${esc(c.title)} — ${esc(c.summary.met ? "목표 달성" : c.summary.stop ? "보류" : "목표 미달")}</option>`).join("");
    $("#csc").onchange = (e) => camp(e.target.value); camp(P.campaigns[0].id);
    $("#pplay").onclick = () => { if (hour >= R.summary.hours) hour = 0; playing = !playing; $("#pplay").textContent = playing ? "멈춤" : "재생"; if (playing) { last = performance.now(); requestAnimationFrame(frame); } };
    $("#pseek").oninput = (e) => { hour = R.summary.hours * e.target.value / 1000; tick(); };
    $("#piss").onclick = (e) => { const j = e.target.dataset.pj; if (j !== undefined) { hour = Math.max(0, +j - 2); tick(); } };
    load(P.runs[0].id);
  };
})();
