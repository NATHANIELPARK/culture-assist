// 여러 날 일정 화면. 데이터는 schedule.py가 만든 schedule.json.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let D;
  function load(id) {
    const r = D.runs.find((x) => x.id === id), t = r.total, peak = Math.max(...r.days.map((d) => d.robot_min), 1);
    $("#snote").textContent = r.note;
    $("#ssum").innerHTML = `<dt>사람 손이 필요한 날</dt><dd class="num">${t.human_days}일 / ${r.days.length}일 <span class="muted small">(${t.human}건)</span></dd><dt>그중 주말</dt><dd class="num" style="color:${t.weekend_human ? "var(--bad)" : "var(--ok)"}">${t.weekend_human}일</dd><dt>로봇 작업</dt><dd class="num">합계 ${t.robot_h}시간 · 가장 긴 날 ${t.peak_min}분</dd><dt>배지</dt><dd class="num">${t.media_l} L</dd><dt>팁</dt><dd class="num">${t.tips}개</dd>`;
    $("#stable").innerHTML = `<tr><th>날</th><th>로봇이 하는 일</th><th class="num">로봇 시간</th><th>사람이 해야 하는 일</th><th class="num">배지 mL</th></tr>` + r.days.map((d) => `<tr class="${d.weekend ? "wkd" : ""}"><td class="num" style="white-space:nowrap">${d.day}일차 ${d.wd}</td><td>${d.tasks.map(esc).join("<br>") || "–"}${d.flags.map((f) => `<br><span style="color:var(--${f[0]})">${esc(f[1])}</span>`).join("")}</td><td class="num"><span class="bar" style="width:${Math.round(48 * d.robot_min / peak)}px"></span> ${d.robot_min}분</td><td>${d.human.map(esc).join("<br>") || "–"}</td><td class="num">${d.media_ml}</td></tr>`).join("");
  }
  window.initSchedule = async function () {
    if (D) return;
    try { D = await (await fetch("schedule.json")).json(); } catch (e) { $("#snote").textContent = "데이터를 불러오지 못했습니다. 새로 고침해 주세요."; return; }
    const m = D.meta;
    $("#smeta").textContent = `계산에 쓴 값: 배지 교체 ${m.mc_min}분/장, 계대 ${m.ps_min}분/장, qPCR plate 구성 ${m.qpcr_min}분(앞 화면들의 시뮬레이션 결과). 배가 시간 ${m.td}일은 파종 ${m.seed.toLocaleString()} cells/cm²(가정)와 D7 수율 가정을 이은 값이고, ${m.pass_at.toLocaleString()} cells/cm²(가정)에 닿는 ${m.pass_day}일마다 계대합니다. 매일 배지 교체, 주말 근무 없음, QC 보류 비율 ${Math.round(m.qc_hold * 100)}%도 가정입니다.`;
    $("#ssc").innerHTML = D.runs.map((r) => `<option value="${r.id}">${esc(r.title)} — 주말에 사람 ${r.total.weekend_human}일</option>`).join("");
    $("#ssc").onchange = (e) => load(e.target.value);
    load(D.runs[0].id);
  };
})();
