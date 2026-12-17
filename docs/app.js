// app.js — 화면, 한국어/영어 전환, 판정(advisor.py 이식), 피드백
"use strict";

// ---------------- 설정 ----------------
const APP_VERSION = "1.5.2";
const ORT_VERSION = "1.29.0";
const CDN = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const TIFF_LIBS = { pakoUrl: "https://cdn.jsdelivr.net/npm/pako@1.0.11/dist/pako_inflate.min.js", utifUrl: "https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.js" };
const ENGINE = Object.assign({}, TIFF_LIBS, window.LOCAL_ORT
  ? { ortUrl: new URL(window.LOCAL_ORT + "ort.wasm.min.js", location.href).href, wasmPaths: new URL(window.LOCAL_ORT, location.href).href }
  : { ortUrl: CDN + "ort.wasm.min.js", wasmPaths: CDN });
// 피드백 받을 곳: Google 설문 (2026-12-03 개설, 로그인·이메일 수집 없음). 항목 번호는 설문의 entry.xxxx. formUrl을 비우면 GitHub 이슈로 보낸다.
const FEEDBACK = {
  formUrl: "https://docs.google.com/forms/d/e/1FAIpQLSdimr_lyEyhXcFbP64QeKR0RFrb_3e5p4uhtYNCxvBsF4a3rw/viewform",
  entries: { summary: "entry.1893405636", comment: "entry.1725748936", microscope: "entry.1009163047", cell: "entry.1699271372" },
  issueUrl: "https://github.com/NATHANIELPARK/culture-assist/issues/new",
};
const DEFAULTS = {
  target_low: 0.60, target_high: 0.80, cycle_single: 7, cycle_clump: 5, min_images: 2, spread_warn: 0.20,
  step_min: 0.5, step_max: 3.0, density_min: 1.0e4, density_max: 4.0e4, plan_target: 0.75,
};
const FIELD_OK = [1500, 4000];      // 4X 사진 가로 실제 길이(µm)로 그럴듯한 범위. 벗어나면 '검증 범위 밖' 표시
const FIELD_OK10 = [600, 1400];     // 10X 사진 가로 실제 길이(µm) 범위 (원 개발 현미경 약 987 µm)
// 파일 이름으로 배율 짐작: "10x", "100x" → 10X / "4x", "40x" → 4X (밀도 표기 "1x10^4"는 무시)
// 파일 이름의 배양 일수 (D3, D7 …). "6x10^4" 같은 밀도 표기와 섞이지 않게 앞뒤가 구분자일 때만
function dayFromName(n) { const m = n.replace(/\.[^.]+$/, "").match(/(?:^|[\s_\-()\[\]])D(\d{1,2})(?=$|[\s_\-()\[\].])/i); return m ? +m[1] : null; }
function magFromName(n) { if (/(?<![\d^x.])(10|100)x(?![\d^])/i.test(n)) return 10; if (/(?<![\d^x.])(4|40)x(?![\d^])/i.test(n)) return 4; return null; }

// ---------------- 문구 ----------------
const T = {
  ko: {
    title: "iPSC 면적 비율 점검",
    tagline: "계대일 위상차 사진에서 콜로니 면적 비율(confluency)을 재고, 파종 밀도(seeding density)를 제안합니다.",
    privacy: "사진은 이 브라우저 안에서만 처리됩니다. 어디에도 업로드되지 않습니다. 사이트 방문 수만 익명으로 셉니다(쿠키 없음, 사진·측정값과 무관).",
    scopeTitle: "검증 범위와 한계", helpBtn: "검증 범위", closeBtn: "닫기",
    scope1: "연구용입니다. GMP 출하 판정이나 임상 결정에 쓰지 마세요.",
    scope2: "검증 범위: 인간 iPSC, single cell culture, 4X 위상차, 계대일(D6–D7), 한 실험실의 사진.",
    scope3: "연구자 판단 대비 평균 오차 4.4 pt, 최대 12.2 pt (사전에 나눠 둔 사진 12장). 연구자 판단 자체도 사람마다 다릅니다.",
    scope6: "10X 사진을 함께 넣으면 콜로니별 세포 상태(good / bad / 과밀)를 판정합니다. 한 실험실·판정자 1명이 판정한 콜로니로 학습했고, 다른 실험실 사진에서는 확인하지 않았습니다. 연구용 참고입니다.",
    scope5: "bright field 이미지는 지원하지 않습니다. 공개 데이터 테스트에서 실제보다 크게 낮게 측정됐습니다(특히 confluency 30% 이상). 위상차(phase contrast) 사진을 올려 주세요.",
    scope4: "다음 파종 밀도 제안은 계산 모델이며, 실제로 밀도를 바꿔 심어 확인하지 않았습니다.",
    step1: "1. 사진 넣기", step1Help: "같은 plate를 같은 날 찍은 사진을 여러 장 넣으세요(권장 4장 이상). 한 plate 안에서도 사진마다 약 12%p 차이가 납니다.",
    drop: "사진을 끌어다 놓거나 눌러서 고르세요 (JPG, PNG, TIFF)",
    step2: "2. 사진 배율", scaleBar: "사진의 스케일 바로", scaleBarLen: "스케일 바 길이 (µm)", umpx: "µm/px 직접 입력", umpxVal: "µm/px",
    scaleHelp: "사진 아래쪽의 검정 또는 흰색 가로 막대를 찾아 길이를 잽니다. 막대가 없으면 µm/px를 직접 넣어 주세요. 배율은 파일 이름(4x, 10x)으로 짐작하고, 이름에 없으면 4X로 봅니다. 결과 표에서 사진마다 바꿀 수 있습니다.",
    scaleBarLen10: "10X 사진의 스케일 바 길이 (µm)", umpxVal10: "10X 사진의 µm/px",
    colMag: "배율", rerun: "이 배율로 다시",
    fieldInfo10: (w) => `10X · 시야 가로 약 ${w} µm`, flagRange10: "10X가 아닐 수 있음 (검증 범위 밖)",
    csTitle: "세포 상태 (10X)", csCols: (n) => `검사한 부분 ${n}곳`, csGood: "good", csBad: "bad", csOver: "과밀", csTrans: "과밀→분화 진행 중",
    csNone: "콜로니를 찾지 못함",
    csEarly: "D3 이하(ROCK inhibitor 72시간 이내)입니다. 콜로니 외곽과 세포 모양만으로는 판정할 수 없는 시기라 아래 판정은 참고만 하세요.",
    csAOver: (n) => `과밀로 보이는 부분 ${n}곳 — 계대가 필요합니다. 외곽 세포가 밀려나와 spiky해진 상태입니다. 즉시 계대하거나 콜로니 picking을 권합니다.`,
    csATrans: (n) => `과밀에서 분화로 넘어가는 중으로 보이는 부분 ${n}곳 — 과밀 스트레스로 외곽 세포가 길쭉해지기 시작했습니다. 즉시 계대·picking을 권합니다.`,
    csABad: (n) => `세포 상태 확인이 필요한 부분 ${n}곳 — 내부 cell-to-cell interaction 미흡이나 분화가 의심됩니다. 결과 그림의 빨간 칸을 직접 확인하고, 분화한 콜로니는 picking으로 제거하세요.`,
    csAGood: "검사한 모든 부분의 세포 상태가 양호합니다.",
    csFew: (n, N) => `조치가 필요해 보이는 부분이 ${n}곳(전체 ${N}곳 중)뿐입니다. 한두 곳은 잘못 표시될 수 있으니 결과 그림에서 해당 칸을 직접 확인하세요.`,
    csHow: "결과 그림을 누르면 크게 열립니다. 칸 색: 초록 good · 빨강 bad · 보라 과밀. 큰 그림에서 궁금한 자리를 누르면 그 자리만 다시 판정합니다.",
    csPoint: (v, p) => `누른 자리: ${v} (good ${p[0]} · bad ${p[1]} · 과밀 ${p[2]})`, csPointRun: "누른 자리 판정 중…",
    envTitle: "배양 환경 점검",
    envD7: "D7 이후에는 iPSC 특성상 세포 수가 급격히 늘고 대사 노폐물이 쌓여 pH가 낮아집니다. 배지 색을 확인하고 계대 시점을 점검하세요.",
    envOverHigh: (m) => `4X 면적 비율 평균 ${m}%로 허용 상한보다 높고 과밀 콜로니가 있습니다. 다음 계대에서는 배양 일수를 줄이거나 seeding density를 낮추세요.`,
    envLowBad: (m) => `계대일인데 4X 면적 비율 평균이 ${m}%로 낮고 상태가 부족한 콜로니가 있습니다. 배양을 하루 더 늘리기보다, 다음에는 seeding density를 높이고 배양 일수를 줄이는 쪽을 권합니다.`,
    envDebris: "debris가 많은 사진은 debris가 없는 부분의 세포로 판단하세요. 기록·보고나 다른 용도로 쓸 사진은 DPBS로 wash한 뒤 다시 촬영하는 것이 좋습니다.",
    env4xOnly: "면적 비율과 seeding density 제안에는 같은 날 찍은 4X 사진이 필요합니다.",
    csScope: (h) => `판정 모델: 판정자가 표시한 ${h.trained_on.n}개 지점(good ${h.trained_on.counts.good} · bad ${h.trained_on.counts.bad} · 과밀 ${h.trained_on.counts.over}, ${h.trained_on.plates}개 plate)로 학습. 처음 보는 plate로 검증했을 때 good 대 조치 필요 AUC ${h.cv.auc_action.toFixed(3)}, bad 대 과밀 AUC ${h.cv.auc_bad_vs_over.toFixed(2)}. 사진 전체를 격자로 나눠 판정했을 때, 판정자가 표시한 지점 기준으로 조치 필요 부분을 찾은 비율 ${Math.round(h.region.sens * 100)}%, good 부분을 good으로 본 비율 ${Math.round(h.region.spec * 100)}%. 콜로니 외곽은 더 확실할 때만 표시해 정상 외곽의 ${Math.round(h.region.rim_good_ok * 100)}%를 good으로 보고, 외곽의 과밀은 ${Math.round(h.region.rim_over * 100)}%를 찾습니다. 한 실험실 사진으로만 검증했습니다.`,
    csLoading: "세포 상태 모델을 불러오는 중… (처음 한 번)",
    csCell: (c) => `good ${c.good} · bad ${c.bad} · 과밀 ${c.over}곳` + (c.edge ? ` · 외곽 ${c.edge}곳(직접 확인)` : ""),
    csHold: "D3 이하 — 판정 보류 (ROCK inhibitor 72시간 이내)",
    csHoldN: (n) => `D3 이하 10X 사진 ${n}장은 판정하지 않았습니다. ROCK inhibitor 72시간 이내에는 콜로니 외곽과 세포 모양으로 상태를 판단할 수 없습니다.`,
    csEdge: (n) => `콜로니 외곽 ${n}곳은 회색으로 표시하고 집계에서 뺐습니다. 지금 모델은 정상 콜로니의 외곽 학습 자료가 부족해 외곽을 잘못 경고하는 경향이 있습니다. 과밀은 주로 외곽에서 보이니, 외곽 세포가 밀려나오는지는 직접 확인하세요.`,
    mixedDays: (ds, d, n) => `사진 날짜가 섞여 있습니다(${ds.map((x) => "D" + x).join(", ")}). 면적 비율·계대 판단·파종 밀도는 가장 늦은 D${d}의 4X 사진 ${n}장으로만 계산했습니다.`,
    otherDay: (d) => `D${d} — 계대 판단에서 제외(가장 늦은 날만 사용)`,
    earlyDay: (d) => `D${d} — 콜로니 형성 전: 세포가 뭉친 부분만 세고 낱개 세포는 세지 않습니다`,
    earlyNote: "D2 이하 사진은 single cell이 아직 콜로니를 이루기 전이라, 면적 비율은 '세포가 뭉쳐 콜로니가 되기 시작한 부분'만 셉니다. 부착률이나 세포가 바닥을 덮은 정도를 재는 값이 아니며, 계대 판단은 D3 이후 사진으로 하세요.",
    singleNote: "면적 비율은 콜로니만 셉니다. 주변에 다른 세포가 없어 아직 콜로니를 이루지 못하고 납작하게 퍼진 single cell(대개 iPSC)은 세지 않고, 콜로니를 이루면 그때부터 셉니다.",
    step3: "3. 배양 정보 (선택)", seeded: "이번 파종 밀도 (cells/cm²)", method: "배양 방식", single: "single cell", clump: "clump",
    day: "배양 일차 (비우면 계대일)", run: "측정하기", running: "측정 중…", loading: "측정 엔진을 불러오는 중…",
    results: "결과", colImg: "사진", colConf: "면적 비율", colFlags: "확인할 점", colEye: "연구자 판단 %",
    fieldInfo: (w, meta) => `시야 가로 약 ${w} µm${meta ? " (TIFF 정보)" : ""}`,
    flagWarn: "배경이 고르지 않아 오차가 클 수 있음", flagRange: "4X가 아닐 수 있음 (검증 범위 밖)", flagNoBar: "스케일 바를 찾지 못함 → µm/px 입력 필요",
    summary: "판단", mean: "평균", spread: "사진 간 차이", nextDensity: "다음 파종 밀도 제안",
    feedbackTitle: "피드백 보내기", feedbackHelp: "위 표에 '연구자 판단 %'를 적어 주시면 외부 실험실 검증 자료가 됩니다. 측정값과 아래에 적은 숫자·문장만 보내며, 사진은 보내지 않습니다.",
    microscope: "현미경·카메라 (예: Nikon Ts2 + DS-Fi3)", objective: "대물렌즈", cell: "세포 (예: 인간 iPSC, 계대 수)", comment: "의견이나 요청",
    consent: "위 숫자와 문장을 개발자에게 보내는 데 동의합니다.", send: "피드백 보내기", copy: "내용 복사", copied: "복사했습니다",
    sendNote: "Google 설문이 새 창으로 열리고 내용이 미리 채워집니다. 로그인 없이 확인 후 제출만 누르면 됩니다.",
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
    planTitle: "성장 예측과 일정표 (실험 기능)",
    planCaution: "검증되지 않은 예측입니다. 위에서 잰 면적 비율 한 점을 기준으로 단순한 성장 모델을 맞춘 것이며, 실제로 그대로 자라는지 확인한 적이 없습니다. 참고용으로만 쓰고, 실제 사진으로 확인하며 조정하세요.",
    planNeed: "'이번 파종 밀도'를 입력하면 이번 측정값을 기준으로 다음 passage의 성장 예측과 일정표를 만듭니다.",
    plDensity: "다음 파종 밀도 (cells/cm²)", plAdjust: "목표에 맞추는 방법", plKeep: "입력한 밀도와 주기 그대로", plByDensity: "주기 고정, 파종 밀도 조절", plByDays: "밀도 고정, 배양 일수 조절",
    plStart: "seeding 날짜", plArea: "배양 용기",
    scDay: "일차", scDate: "날짜", scAct: "작업", scPred: "예측 면적", scNote: "메모",
    a_seed: "seeding", a_feed: "배지 교체", a_pass: "계대",
    s_cells: (n, d, a) => `세포 ${n}개 (${d} cells/cm² × ${a} cm²), ROCK inhibitor 포함 배지`,
    s_pass: "DPBS 세척 2회 → 해리 효소 처리 → 세포 회수·계수 → ROCK inhibitor 포함 배지로 seeding (시간·부피는 기관 SOP)",
    nt_d1: "ROCK inhibitor 없는 배지로 교체 · 부착 밀도 확인", nt_early: "관찰만: 세포 모양으로 판정하지 않는 기간(72시간)",
    nt_late: "사진으로 면적 비율 확인 → 예측과 다르면 계대일 조정", nt_pass: "계대 전 사진 4장 이상 → 면적 비율 점검",
    nt_over: "예측상 이미 허용 상한 초과 → 사진으로 확인하고 계대를 당길지 검토",
    ps_sum: (c, d, r, t) => `계대일 D${c} · 파종 밀도 ${d} cells/cm² · 계대일 예측 면적 비율 ${r}% (목표 ${t}%)`,
    ps_density: (c, r) => `배양 일수 D${c}을 고정하고 파종 밀도를 조절했습니다${r ? ` (성장률 범위에 따라 ${r})` : ""}.`,
    ps_days: (c0, c, a, b) => `파종 밀도를 고정하고 계대일을 D${c0}에서 D${c}로 조절했습니다 (성장률 범위에 따라 D${a}–D${b}).`,
    ps_cap: (w, c, d) => `이 파종 밀도로 목표에 도달하려면 D${w}까지 키워야 하는데 배양 일수 상한(D${c})을 넘습니다. D${c}에 계대하고, 다음에는 파종 밀도를 약 ${d} cells/cm²로 올리세요.`,
    ps_unrel: "이 파종 밀도는 이번에 측정한 밀도와 차이가 커서 예측을 믿기 어렵습니다.",
    ps_out: (d, a, b) => `파종 밀도 ${d}는 설정한 일반 범위(${a}–${b} cells/cm²) 밖입니다. 그대로 따르지 말고 기관 기준을 확인하세요.`,
    ps_clump: "clump culture는 자료가 없어 single cell 모델을 그대로 적용한 값입니다.",
    ps_anchor: (d, c, n) => `기준점: D${d}, 면적 비율 ${c}%, 파종 밀도 ${n} cells/cm² (이번 측정)`,
    ch_y: "면적 비율 (%)", ch_x: "일차", ch_band: "예측 범위", ch_range: "허용 범위", ch_meas: "이번 측정",
    exTitle: "사진이 없다면 예시로 해 보기:", exLow: "적은 밀도", exMed: "중간 밀도", exHigh: "많은 밀도",
    exCredit: "예시 사진: 미국 국립표준기술연구소(NIST)가 공개한 iPSC(WTC-11) 10X 위상차 사진을 4X 한 장 크기로 잘라 1.714 µm/px로 줄이고 200 µm 스케일 바를 넣은 것입니다(2026-12-03 가공). 실제 4X 사진은 아닙니다. 밀도마다 같은 웰의 세 자리입니다.",
    exLoading: "예시 사진을 불러오는 중…",
    err: "측정 실패", noFiles: "사진을 넣어 주세요.",
  },
  en: {
    title: "iPSC Confluency Check",
    tagline: "Measures colony confluency on passage-day phase-contrast images and suggests the next seeding density.",
    privacy: "Images are processed only inside this browser and are never uploaded. Only an anonymous page-visit count is recorded (no cookies; unrelated to your images or results).",
    scopeTitle: "Validated scope and limits", helpBtn: "Scope & limits", closeBtn: "Close",
    scope1: "Research use only. Do not use for GMP release or clinical decisions.",
    scope2: "Validated on: human iPSC, single-cell culture, 4X phase contrast, passage day (D6–D7), images from one lab.",
    scope3: "Mean error 4.4 pt (max 12.2 pt) against a researcher's visual estimate on 12 held-out images. Visual estimates also differ between people.",
    scope6: "If you also add 10X images, each colony's cell state (good / bad / over-confluent) is judged. The model was trained on colonies labeled by one researcher in one lab and has not been checked on images from other labs. For research reference only.",
    scaleBarLen10: "Scale bar length on 10X images (µm)", umpxVal10: "µm/px of 10X images",
    colMag: "Mag.", rerun: "Re-run at this magnification",
    fieldInfo10: (w) => `10X · field width about ${w} µm`, flagRange10: "May not be 10X (outside validated range)",
    csTitle: "Cell state (10X)", csCols: (n) => `${n} regions checked`, csGood: "good", csBad: "bad", csOver: "over-confluent", csTrans: "over-confluent → differentiating",
    csNone: "No colony found",
    csEarly: "Day 3 or earlier (within 72 h of ROCK inhibitor). Colony edges and cell shape cannot be judged yet, so treat the result below as reference only.",
    csAOver: (n) => `${n} regions look over-confluent — passage needed. Edge cells are being pushed out and look spiky. Passage now or pick colonies.`,
    csATrans: (n) => `${n} regions look like they are moving from over-confluence into differentiation — edge cells are starting to elongate under crowding stress. Passage or pick now.`,
    csABad: (n) => `${n} regions need a closer look — weak cell-to-cell interaction or suspected differentiation. Check the red tiles in the result image, and pick out differentiated colonies.`,
    csAGood: "All checked regions look healthy.",
    csFew: (n, N) => `Only ${n} of ${N} regions look like they need action. One or two can be false alarms, so check those tiles in the result image.`,
    csHow: "Click a result image to enlarge it. Tile colors: green good · red bad · purple over-confluent. In the large view, click any spot to judge just that spot.",
    csPoint: (v, p) => `Clicked spot: ${v} (good ${p[0]} · bad ${p[1]} · over ${p[2]})`, csPointRun: "Judging the clicked spot…",
    envTitle: "Culture check",
    envD7: "From day 7, iPSC numbers rise sharply and metabolic waste builds up, lowering the pH. Check the medium color and the passage timing.",
    envOverHigh: (m) => `Mean 4X confluency is ${m}%, above the upper limit, and there are over-confluent colonies. Next time, shorten the culture days or lower the seeding density.`,
    envLowBad: (m) => `It is passage day, but mean 4X confluency is only ${m}% and some colonies are not in good shape. Rather than culturing one more day, raise the seeding density and shorten the culture days next time.`,
    envDebris: "If an image has a lot of debris, judge the cells in a debris-free area. For records, reports or other uses, wash with DPBS and take the image again.",
    env4xOnly: "Confluency and the seeding-density suggestion need 4X images taken on the same day.",
    csScope: (h) => `Model: trained on ${h.trained_on.n} rater-marked spots (good ${h.trained_on.counts.good} · bad ${h.trained_on.counts.bad} · over ${h.trained_on.counts.over}, ${h.trained_on.plates} plates). On unseen plates: good vs action-needed AUC ${h.cv.auc_action.toFixed(3)}, bad vs over-confluent AUC ${h.cv.auc_bad_vs_over.toFixed(2)}. Judging whole images tile by tile, against the points the rater marked: action-needed regions found ${Math.round(h.region.sens * 100)}%, good regions kept good ${Math.round(h.region.spec * 100)}%. Colony-edge tiles are flagged only when the model is more certain: ${Math.round(h.region.rim_good_ok * 100)}% of healthy edges stay good and ${Math.round(h.region.rim_over * 100)}% of over-confluent edges are found. Validated on one lab's images only.`,
    csLoading: "Loading the cell-state model… (first time only)",
    csCell: (c) => `good ${c.good} · bad ${c.bad} · over ${c.over}` + (c.edge ? ` · edge ${c.edge} (check yourself)` : ""),
    csHold: "Day 3 or earlier — not judged (within 72 h of ROCK inhibitor)",
    csHoldN: (n) => `${n} 10X images from day 3 or earlier were not judged. Within 72 h of ROCK inhibitor, colony edges and cell shape cannot tell the cell state.`,
    csEdge: (n) => `${n} colony-edge regions are shown in grey and left out of the counts. The current model has too few healthy colony edges in its training data and tends to flag edges wrongly. Over-confluence shows mostly at the edge, so check by eye whether edge cells are being pushed out.`,
    mixedDays: (ds, d, n) => `Images from different days (${ds.map((x) => "D" + x).join(", ")}). Confluency, the passage decision and the seeding suggestion use only the ${n} 4X images from the latest day, D${d}.`,
    otherDay: (d) => `D${d} — left out of the passage decision (latest day only)`,
    earlyDay: (d) => `D${d} — before colonies form: only clustered cells are counted, not single cells`,
    singleNote: "Confluency counts colonies only. Flattened single cells that have not formed a colony yet (usually iPSCs with no neighbors nearby) are not counted until they form one.",
    earlyNote: "Day 2 or earlier: single cells have not formed colonies yet, so confluency counts only where cells have started to cluster into colonies. It does not measure attachment or how much of the surface the cells cover; make passage decisions from day 3 onward.",
    scope5: "Bright-field images are not supported: in a public-data test they read far lower than the labels (especially above 30% confluency). Please use phase-contrast images.",
    scope4: "The seeding-density suggestion comes from a calculation model and has not been tested by actually seeding at the suggested density.",
    step1: "1. Add images", step1Help: "Add several images of the same plate taken on the same day (4 or more recommended). Images of one plate differ by about 12 pt.",
    drop: "Drop images here or click to choose (JPG, PNG, TIFF)",
    step2: "2. Image scale", scaleBar: "From the scale bar", scaleBarLen: "Scale bar length (µm)", umpx: "Enter µm/px", umpxVal: "µm/px",
    scaleHelp: "Finds the solid black or white horizontal bar near the bottom of the image and measures its length. If there is no bar, enter µm/px. The magnification is guessed from the file name (4x, 10x); if the name has neither, 4X is assumed. You can change it per image in the results table.",
    step3: "3. Culture info (optional)", seeded: "Seeding density this passage (cells/cm²)", method: "Culture method", single: "single cell", clump: "clump",
    day: "Day after seeding (blank = passage day)", run: "Measure", running: "Measuring…", loading: "Loading the measurement engine…",
    results: "Results", colImg: "Image", colConf: "Confluency", colFlags: "Check", colEye: "Researcher estimate %",
    fieldInfo: (w, meta) => `Field width ≈ ${w} µm${meta ? " (from TIFF)" : ""}`,
    flagWarn: "Uneven background; error may be large", flagRange: "May not be 4X (outside validated range)", flagNoBar: "No scale bar found → enter µm/px",
    summary: "Decision", mean: "Mean", spread: "Spread between images", nextDensity: "Suggested next seeding density",
    feedbackTitle: "Send feedback", feedbackHelp: "If you fill in 'Researcher estimate %' in the table, it becomes validation data from another lab. Only the measured values and what you type below are sent, never the images.",
    microscope: "Microscope / camera (e.g., Nikon Ts2 + DS-Fi3)", objective: "Objective", cell: "Cells (e.g., human iPSC, passage)", comment: "Comments or requests",
    consent: "I agree to send the numbers and text above to the developer.", send: "Send feedback", copy: "Copy text", copied: "Copied",
    sendNote: "A Google Form opens in a new window with everything filled in. No sign-in needed; review and submit.",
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
    planTitle: "Growth forecast and schedule (experimental)",
    planCaution: "This forecast is not validated. It fits a simple growth model to the single confluency value measured above, and has never been checked against real growth. Use it as a reference only and adjust based on actual images.",
    planNeed: "Enter 'Seeding density this passage' to get a growth forecast and schedule for the next passage based on this measurement.",
    plDensity: "Next seeding density (cells/cm²)", plAdjust: "How to hit the target", plKeep: "Use the density and cycle as entered", plByDensity: "Fix the cycle, adjust density", plByDays: "Fix the density, adjust days",
    plStart: "Seeding date", plArea: "Culture vessel",
    scDay: "Day", scDate: "Date", scAct: "Task", scPred: "Predicted", scNote: "Note",
    a_seed: "Seeding", a_feed: "Medium change", a_pass: "Passage",
    s_cells: (n, d, a) => `${n} cells (${d} cells/cm² × ${a} cm²), medium with ROCK inhibitor`,
    s_pass: "DPBS wash ×2 → dissociation enzyme → collect and count → seed in medium with ROCK inhibitor (times and volumes per your SOP)",
    nt_d1: "Change to medium without ROCK inhibitor · check attachment density", nt_early: "Observe only: no morphology-based judgment in the first 72 h",
    nt_late: "Check confluency with images → adjust the passage day if it differs from the forecast", nt_pass: "Take 4+ images before passaging → confluency check",
    nt_over: "Forecast already above the upper limit → check with images and consider passaging earlier",
    ps_sum: (c, d, r, t) => `Passage on D${c} · seeding ${d} cells/cm² · predicted confluency on passage day ${r}% (target ${t}%)`,
    ps_density: (c, r) => `Culture length fixed at D${c}; seeding density adjusted${r ? ` (${r} across the growth-rate range)` : ""}.`,
    ps_days: (c0, c, a, b) => `Seeding density fixed; passage day moved from D${c0} to D${c} (D${a}–D${b} across the growth-rate range).`,
    ps_cap: (w, c, d) => `Reaching the target at this density would take until D${w}, beyond the limit (D${c}). Passage on D${c} and raise the next seeding density to about ${d} cells/cm².`,
    ps_unrel: "This seeding density is far from the measured one; the forecast is unreliable.",
    ps_out: (d, a, b) => `Seeding density ${d} is outside your typical range (${a}–${b} cells/cm²). Do not follow it as is; check your lab criteria.`,
    ps_clump: "No clump-culture data exist; the single-cell model is applied as is.",
    ps_anchor: (d, c, n) => `Anchor: D${d}, confluency ${c}%, seeding ${n} cells/cm² (this measurement)`,
    ch_y: "Confluency (%)", ch_x: "Day", ch_band: "Forecast range", ch_range: "Target range", ch_meas: "This measurement",
    exTitle: "No images? Try an example:", exLow: "Low density", exMed: "Medium density", exHigh: "High density",
    exCredit: "Example images: iPSC (WTC-11) 10X phase-contrast images published by the U.S. National Institute of Standards and Technology (NIST), cropped to one 4X field, resized to 1.714 µm/px, and given a 200 µm scale bar (modified 2026-12-03). They are not true 4X images. Each density shows three fields from one well.",
    exLoading: "Loading example images…",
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


// ---------------- 성장 예측과 일정표 (growth.py, scheduler.py 이식 · 검증되지 않은 실험 기능) ----------------
// 모델: C(t, N) = 1 − exp(−N·κ(t)), κ(t) = κ_ref·g^(t − t_ref). 기준점(κ_ref)은 사용자가 방금 잰 값(일차, 면적 비율, 파종 밀도).
const G_RANGE = [1.3, 1.5, 1.7], MIN_DAY = 2;
const AREAS = [["6-well (1 well)", 9.6], ["12-well (1 well)", 3.8], ["24-well (1 well)", 1.9], ["60 mm", 21.0], ["100 mm", 56.7], ["T25", 25.0], ["T75", 75.0]];
const Gm = {
  k(a) { const c = Math.min(Math.max(a.conf, 0.005), 0.97); return -Math.log(1 - c) / a.density; },
  conf(day, dens, g, a) { return 1 - Math.exp(-dens * Gm.k(a) * Math.pow(g, day - a.day)); },
  dayToReach(target, dens, g, a) { return Math.max(MIN_DAY, a.day + Math.log((-Math.log(1 - target) / dens) / Gm.k(a)) / Math.log(g)); },
  densityForDay(day, target, a) { const v = G_RANGE.map((g) => -Math.log(1 - target) / (Gm.k(a) * Math.pow(g, day - a.day))); return [Math.min(...v), v[1], Math.max(...v)]; },
  inRange(dens, a, day) { const r = dens / a.density; return day !== null && Math.abs(day - a.day) <= 1 ? r >= 0.125 && r <= 8 : r >= 0.4 && r <= 3; },
};
function makePlan(start, method, density, area, c, anchor, adjust) {
  const cyc0 = Math.round(c["cycle_" + method]), target = Math.min(Math.max(c.plan_target, c.target_low), c.target_high);
  const info = { adjust, target, cyc0, inputDensity: density };
  let cyc = cyc0;
  if (adjust === "density") { const v = Gm.densityForDay(cyc, target, anchor); info.densityRange = [v[0], v[2]]; density = v[1]; }
  else if (adjust === "days") {
    const d = G_RANGE.map((g) => Gm.dayToReach(target, density, g, anchor));
    info.dayRange = [Math.min(...d), Math.max(...d)];
    const want = Math.max(Math.round(d[1]), 3);              // 72시간 이내에는 계대하지 않음
    info.wanted = want; info.capped = want > cyc0;            // 주기보다 오래 키우지 않음(비특이적 분화 위험)
    cyc = Math.min(want, cyc0);
  }
  const rows = [];
  for (let d = 0; d <= cyc; d++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + d);
    let act, step = "", note = "";
    if (d === 0) { act = "a_seed"; step = T[lang].s_cells(fmt(density * area), fmt(density), area); }
    else if (d === cyc) { act = "a_pass"; step = t("s_pass"); note = t("nt_pass"); }
    else { act = "a_feed"; note = d === 1 ? t("nt_d1") : d <= 3 ? t("nt_early") : d >= cyc - 2 ? t("nt_late") : ""; }
    let pred = null;
    if (d >= MIN_DAY) {
      const v = G_RANGE.map((g) => Gm.conf(d, density, g, anchor)).sort((a, b) => a - b);
      pred = [v[0], v[2], Gm.conf(d, density, G_RANGE[1], anchor)];
      if (d < cyc && v[0] >= c.target_high) note = (note ? note + " · " : "") + t("nt_over");
    }
    rows.push({ d, date, act, step, note, pred });
  }
  Object.assign(info, { cyc, density, atCycle: rows[rows.length - 1].pred, densityForStd: Gm.densityForDay(cyc0, target, anchor)[1],
    reliable: Gm.inRange(density, anchor, adjust === "density" ? cyc : null) });
  return { rows, info };
}
function drawChart(el, rows, anchor, c) {
  const W = 640, H = 270, L = 46, R = 12, Tp = 14, B = 52;
  const days = rows.filter((r) => r.pred), d0 = MIN_DAY, d1 = Math.max(rows[rows.length - 1].d, anchor.day);
  const x = (d) => L + (d - d0) / Math.max(d1 - d0, 1) * (W - L - R), y = (v) => Tp + (1 - v) * (H - Tp - B);
  const up = days.map((r) => `${x(r.d).toFixed(1)},${y(r.pred[1]).toFixed(1)}`), lo = days.map((r) => `${x(r.d).toFixed(1)},${y(r.pred[0]).toFixed(1)}`).reverse();
  let s = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-label="${t("planTitle")}">`;
  s += `<rect class="band" x="${L}" y="${y(c.target_high)}" width="${W - L - R}" height="${y(c.target_low) - y(c.target_high)}" fill="var(--soft)"/>`;
  for (let v = 0; v <= 1.0001; v += 0.2) s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v * 100)}</text>`;
  for (let d = d0; d <= d1; d++) s += `<text x="${x(d)}" y="${H - B + 16}" text-anchor="middle">D${d}</text>`;
  if (days.length > 1) {
    s += `<polygon class="rng" points="${up.concat(lo).join(" ")}" fill="var(--accent)" fill-opacity="0.14"/>`;
    s += `<polyline points="${days.map((r) => `${x(r.d).toFixed(1)},${y(r.pred[2]).toFixed(1)}`).join(" ")}" class="ln" pathLength="1" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  if (anchor.day >= d0 && anchor.day <= d1) s += `<circle class="pt" cx="${x(anchor.day)}" cy="${y(anchor.conf)}" r="5" fill="var(--panel)" stroke="var(--ink)" stroke-width="2"/>`;
  s += `<text x="${L}" y="${H - 4}">${t("ch_x")} · ${t("ch_y")} · ▨ ${t("ch_band")} · ▭ ${t("ch_range")} · ○ ${t("ch_meas")}</text></svg>`;
  const sig = JSON.stringify([days.map((r) => r.pred.map((v) => +v.toFixed(3))), anchor.day, +anchor.conf.toFixed(3)]);   // 같은 값이면 다시 움직이지 않음
  el.classList.toggle("anim", sig !== el.dataset.sig); el.dataset.sig = sig;
  el.innerHTML = s;
}
let planDirty = false;
function renderPlan(a, seeded, day) {
  const box = $("#plan");
  if (!a || a.mean === undefined) { box.hidden = true; return; }
  box.hidden = false;
  const method = $("#method").value, cyc = cfg["cycle_" + method];
  $("#planNeed").hidden = !!seeded; $("#planBody").hidden = !seeded;
  if (!seeded) return;
  const anchor = { day: day === null ? cyc : day, conf: a.mean, density: seeded };
  if (!planDirty) $("#plDensity").value = Math.round(a.next || seeded);
  const density = parseFloat($("#plDensity").value) || seeded;
  const sv = $("#plStart").value, start = sv ? new Date(sv + "T00:00:00") : new Date();
  const area = parseFloat($("#plArea").value), adjust = $("#plAdjust").value || null;
  $("#plDensity").disabled = adjust === "density";
  const { rows, info } = makePlan(start, method, density, area, cfg, anchor, adjust);
  const pc = (v) => Math.round(v * 100);
  const rg = (a, b) => (pc(a) === pc(b) ? `${pc(a)}` : `${pc(a)}–${pc(b)}`);   // 범위가 한 값으로 모이면 한 번만 표시
  $("#planSum").textContent = T[lang].ps_sum(info.cyc, fmt(info.density), rg(info.atCycle[0], info.atCycle[1]), pc(info.target));
  const notes = [T[lang].ps_anchor(anchor.day, pc(anchor.conf), fmt(anchor.density))];
  if (adjust === "density") notes.push(T[lang].ps_density(info.cyc, fmt(info.densityRange[0]) === fmt(info.densityRange[1]) ? "" : `${fmt(info.densityRange[0])}–${fmt(info.densityRange[1])}`));
  if (adjust === "days") notes.push(info.capped ? T[lang].ps_cap(info.wanted, info.cyc, fmt(info.densityForStd)) : T[lang].ps_days(info.cyc0, info.cyc, info.dayRange[0].toFixed(1), info.dayRange[1].toFixed(1)));
  if (!info.reliable) notes.push(t("ps_unrel"));
  const outD = (d) => d < cfg.density_min || d > cfg.density_max;
  if (outD(info.density)) notes.push(T[lang].ps_out(fmt(info.density), fmt(cfg.density_min), fmt(cfg.density_max)));
  else if (adjust === "days" && info.capped && outD(info.densityForStd)) notes.push(T[lang].ps_out(fmt(info.densityForStd), fmt(cfg.density_min), fmt(cfg.density_max)));
  if (method === "clump") notes.push(t("ps_clump"));
  const ul = $("#planNotes"); ul.innerHTML = "";
  notes.forEach((n) => { const li = document.createElement("li"); li.textContent = n; ul.appendChild(li); });
  drawChart($("#chart"), rows, anchor, cfg);
  const tb = $("#sched"); tb.innerHTML = "";
  const df = new Intl.DateTimeFormat(lang === "ko" ? "ko-KR" : "en-US", { month: "short", day: "numeric", weekday: "short" });
  rows.forEach((r) => {
    const tr = document.createElement("tr"); if (r.act === "a_pass") tr.className = "pass";
    [`D${r.d}`, df.format(r.date), t(r.act) + (r.step ? " — " + r.step : ""), r.pred ? `${rg(r.pred[0], r.pred[1])}%` : "–", r.note].forEach((v) => { const td = document.createElement("td"); td.textContent = v; tr.appendChild(td); });
    tb.appendChild(tr);
  });
}

// ---------------- 측정 ----------------
const state = { files: [], rows: [], done: false };
// 사진 여러 장을 동시에 처리: 작업 공간(worker)을 최대 4개까지 띄우고 사진을 나눠 맡긴다.
// GitHub Pages는 한 작업 공간 안의 멀티스레드를 막기 때문에(교차 출처 격리 불가) 작업 공간 수로 속도를 낸다.
// 휴대폰은 1개만 (2개를 띄우면 메모리 사용이 약 2배로 늘어 탭이 꺼질 위험, 2026-12-13 측정). window.POOL_N으로 강제할 수 있다(시험용).
const POOL_MAX = window.POOL_N || Math.max(1, Math.min(matchMedia("(pointer: coarse)").matches ? 1 : 4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
const pool = [];                 // 작업 공간 Promise 목록
let seq = 0;
const pending = new Map();
function spawn() {
  return new Promise((resolve) => {
    const w = new Worker("worker.js"); w.load = 0;
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ready") { resolve(w); return; }
      if (m.type === "step") { const r = state.rows.find((x) => x.id === m.id); if (r) { r.stepName = m.step; } return; }
      const p = pending.get(m.id); if (p) { pending.delete(m.id); w.load--; p(m); }
    };
    w.postMessage({ type: "init", cfg: Object.assign({ modelUrl: new URL("colony_unet.onnx", location.href).href, stateModelUrl: new URL("cellstate_backbone.onnx", location.href).href, stateHeadUrl: new URL("cellstate_head.json", location.href).href }, ENGINE) });
  });
}
function engine(n = 1) {
  n = Math.min(POOL_MAX, Math.max(1, n));
  while (pool.length < n) pool.push(spawn());
  return Promise.all(pool);
}
async function ask(msg) {
  const ws = await engine();
  const w = ws.reduce((a, b) => (a.load <= b.load ? a : b));   // 일이 가장 적은 작업 공간에 맡김
  return new Promise((res) => { const id = ++seq; w.load++; pending.set(id, res); w.postMessage(Object.assign({ id }, msg)); });
}

async function run() {
  if (!state.files.length) { $("#status").textContent = t("noFiles"); return; }
  const c = readCfg(); if (!c) return; cfg = c; saveCfg(cfg);
  $("#run").disabled = true; $("#status").textContent = t("loading");
  await engine(state.files.length);
  state.rows = state.files.map((f, i) => ({ id: "r" + i, file: f, name: f.name, mag: magFromName(f.name) || 4, day: dayFromName(f.name) }));
  state.done = false; planDirty = false; renderResults();
  const total = state.rows.length; let next = 0, finished = 0;
  $("#status").textContent = `${t("running")} 0/${total}`;
  const runner = async () => {
    while (next < total) {
      const r = state.rows[next++];
      await runRow(r);
      $("#status").textContent = `${t("running")} ${++finished}/${total}`;
    }
  };
  await Promise.all(Array.from({ length: Math.min(POOL_MAX, total) }, runner));
  state.done = true; $("#status").textContent = ""; $("#run").disabled = false; renderResults();
}
// 사진 한 장: 배율에 맞는 스케일로 µm/px를 정하고, 4X는 면적 비율, 10X는 면적 + 콜로니별 세포 상태
async function runRow(r) {
  ["conf", "raw", "warn", "n", "view", "W", "H", "error", "noBar", "outRange", "regions", "meta", "eye"].forEach((k) => { if (k !== "eye" || r.mag === 10) delete r[k]; });
  const mode = document.querySelector("input[name=scale]:checked").value, ten = r.mag === 10;
  const barLen = parseFloat($(ten ? "#barUm10" : "#barUm").value), umpx = parseFloat($(ten ? "#umpx10" : "#umpx").value);
  const pr = await ask({ type: "probe", file: r.file });
  if (pr.type === "error") { r.error = pr.message; renderResults(); return; }
  r.W0 = pr.W; r.H0 = pr.H;
  if (pr.umMeta) { r.umPerPx = pr.umMeta; r.meta = true; }            // TIFF 메타데이터에 µm/px가 있으면 그 값을 씀
  else if (mode === "bar") { if (!pr.barPx || !(barLen > 0)) { r.noBar = true; renderResults(); return; } r.umPerPx = barLen / pr.barPx; }
  else { if (!(umpx > 0)) { r.noBar = true; renderResults(); return; } r.umPerPx = umpx; }
  r.field = r.umPerPx * r.W0;
  const ok = ten ? FIELD_OK10 : FIELD_OK; r.outRange = r.field < ok[0] || r.field > ok[1];
  if (ten && !state.stateLoaded) $("#status").textContent = t("csLoading");
  const res = await ask({ type: ten ? "state" : "measure", file: r.file, umPerPx: r.umPerPx, key: r.id });
  if (res.type === "error") r.error = res.message; else { Object.assign(r, res); if (ten) { state.stateLoaded = true; state.stateModel = res.model; } }
  renderResults();
}

function renderResults() {
  const box = $("#results"); box.hidden = !state.rows.length;
  const tb = $("#rows"); tb.innerHTML = "";
  const all4 = state.rows.filter((r) => r.conf !== undefined && r.mag !== 10);
  const days4 = [...new Set(all4.map((r) => r.day).filter((d) => d !== null && d !== undefined))].sort((a, b) => a - b);
  const last4 = days4.length > 1 ? days4[days4.length - 1] : null;      // 날짜가 섞였을 때만 가장 늦은 날로 거름
  state.rows.forEach((r, i) => {
    const tr = document.createElement("tr");
    const flags = [];
    if (r.noBar) flags.push(t("flagNoBar"));
    if (r.warn) flags.push(t("flagWarn"));
    if (r.outRange) flags.push(t(r.mag === 10 ? "flagRange10" : "flagRange"));
    if (r.field) flags.push(r.mag === 10 ? T[lang].fieldInfo10(fmt(r.field)) : T[lang].fieldInfo(fmt(r.field), r.meta));
    if (r.mag !== 10 && last4 !== null && r.day !== last4 && r.conf !== undefined) flags.push(T[lang].otherDay(r.day ?? "?"));
    if (r.mag !== 10 && r.day !== null && r.day !== undefined && r.day <= 2 && r.conf !== undefined) flags.push(T[lang].earlyDay(r.day));
    if (r.error) flags.push(t("err") + ": " + r.error);
    const td0 = document.createElement("td");
    if (r.view) {
      const cv = document.createElement("canvas"); cv.width = r.W; cv.height = r.H; cv.className = "thumb";
      cv.getContext("2d").putImageData(new ImageData(r.view, r.W, r.H), 0, 0);
      cv.title = r.name; cv.onclick = () => openView(r); td0.appendChild(cv);
    }
    const nm = document.createElement("div"); nm.className = "fname"; nm.textContent = `#${i + 1} ${r.name}`; td0.appendChild(nm);
    const td1 = document.createElement("td"); td1.className = "num";
    if (r.mag === 10 && r.regions) { const c = countCols([r]); td1.textContent = isHold(r) ? t("csHold") : r.regions.length ? T[lang].csCell(c) : t("csNone"); td1.className = "num cs"; }
    else td1.textContent = r.conf !== undefined ? (r.conf * 100).toFixed(1) + "%" : r.error || r.noBar ? "–" : "…";
    const sel = document.createElement("select"); sel.className = "mag";
    [4, 10].forEach((m) => { const o = document.createElement("option"); o.value = m; o.textContent = m + "X"; if (r.mag === m) o.selected = true; sel.appendChild(o); });
    sel.title = t("rerun"); sel.disabled = !state.done;
    sel.onchange = async () => { r.mag = +sel.value; state.done = false; renderResults(); $("#status").textContent = t("running"); await runRow(r); state.done = true; $("#status").textContent = ""; renderResults(); };
    td0.appendChild(sel);
    const td2 = document.createElement("td"); td2.textContent = flags.join(" · ");
    const td3 = document.createElement("td");
    if (r.mag !== 10) {
      const inp = document.createElement("input"); inp.type = "number"; inp.min = 0; inp.max = 100; inp.step = 1; inp.className = "eye";
      inp.value = r.eye ?? ""; inp.oninput = () => { r.eye = inp.value === "" ? undefined : +inp.value; };
      td3.appendChild(inp);
    }
    [td0, td1, td2, td3].forEach((td) => tr.appendChild(td));
    tb.appendChild(tr);
  });
  const ok = last4 === null ? all4 : all4.filter((r) => r.day === last4);
  const sum = $("#summary");
  renderCellState(ok);
  if (!state.done || !ok.length) { sum.hidden = true; $("#plan").hidden = true; return; }
  const seeded = parseFloat($("#seeded").value) || null, dayV = $("#day").value.trim(), day = dayV === "" ? (days4.length ? days4[days4.length - 1] : null) : parseFloat(dayV);
  const a = advise(ok.map((r) => r.conf), seeded, $("#method").value, day, ok.filter((r) => r.warn).length, cfg);
  sum.hidden = false;
  $("#action").textContent = a.action + (a.statusKey ? " — " + t(a.statusKey) : "");
  $("#action").dataset.status = a.statusKey || "";
  $("#mean").textContent = a.mean !== undefined ? (a.mean * 100).toFixed(1) + "%" : "–";
  $("#spread").textContent = a.spread !== null && a.spread !== undefined ? (a.spread * 100).toFixed(1) + (lang === "ko" ? "%p" : " pt") : "–";
  $("#next").textContent = a.next ? fmt(a.next) + " cells/cm²" : "–";
  const ul = $("#notes"); ul.innerHTML = "";
  if (last4 !== null) a.notes.unshift(T[lang].mixedDays(days4, last4, ok.length));
  if (day !== null && day <= 2) a.notes.unshift(t("earlyNote"));
  a.notes.push(t("singleNote"));
  a.notes.forEach((n) => { const li = document.createElement("li"); li.textContent = n; ul.appendChild(li); });
  state.advice = a;
  renderPlan(a, seeded, day);
}

// D3 이하(파일 이름 또는 화면의 배양 일수)는 판정하지 않음
function isHold(r) { const v = $("#day").value.trim(), d = r.day ?? (v === "" ? null : parseFloat(v)); return d !== null && d <= 3; }
function countCols(rows) {                           // 부분(칸) 단위 집계
  const c = { good: 0, bad: 0, over: 0, trans: 0, overOnly: 0, badOnly: 0, n: 0, edge: 0 };
  rows.forEach((r) => (r.regions || []).forEach((k) => {
    if (k.edge) { c.edge++; return; }
    c[k.verdict]++; c.n++;
    if (k.transition) c.trans++; else if (k.verdict === "over") c.overOnly++; else if (k.verdict === "bad") c.badOnly++;
  }));
  return c;
}
function renderCellState(rows4) {
  const box = $("#cellstate"), tenAll = state.rows.filter((r) => r.mag === 10 && r.regions);
  if (!state.done || !tenAll.length) { box.hidden = true; return; }
  box.hidden = false;
  const ten = tenAll.filter((r) => !isHold(r)), held = tenAll.length - ten.length;
  const d10 = ten.map((r) => r.day).filter((d) => d !== null && d !== undefined);
  const c = countCols(ten), dayV = $("#day").value.trim(), day = dayV === "" ? (d10.length ? Math.max(...d10) : null) : parseFloat(dayV);
  $("#csCount").textContent = T[lang].csCols(c.n);
  $("#csGood").textContent = c.good; $("#csBad").textContent = c.bad; $("#csOver").textContent = c.over;
  const al = [];
  if (held) al.push(["warn", T[lang].csHoldN(held)]);
  if (ten.length && day !== null && day <= 3) al.push(["warn", t("csEarly")]);
  const act = c.bad + c.over;
  if (act && act <= Math.max(1, Math.round(c.n * 0.1))) al.push(["warn", T[lang].csFew(act, c.n)]);   // good 부분도 약 10%는 잘못 표시됨
  else {
    if (c.overOnly) al.push(["over", T[lang].csAOver(c.overOnly)]);
    if (c.trans) al.push(["over", T[lang].csATrans(c.trans)]);
    if (c.badOnly) al.push(["bad", T[lang].csABad(c.badOnly)]);
  }
  if (c.n && !act) al.push(["good", t("csAGood")]);
  if (c.edge) al.push(["info", T[lang].csEdge(c.edge)]);
  al.push(["info", t("csHow")]);
  $("#csAlerts").innerHTML = ""; al.forEach(([k, s]) => { const li = document.createElement("li"); li.className = "al " + k; li.textContent = s; $("#csAlerts").appendChild(li); });
  const env = [], m = rows4.length ? rows4.reduce((a, r) => a + r.conf, 0) / rows4.length : null, cyc = cfg["cycle_" + $("#method").value];
  if (day !== null && day >= 7) env.push(t("envD7"));
  if (m !== null && m > cfg.target_high && c.over) env.push(T[lang].envOverHigh((m * 100).toFixed(1)));
  if (m !== null && m < cfg.target_low && (day === null || day >= cyc) && (c.bad || c.trans)) env.push(T[lang].envLowBad((m * 100).toFixed(1)));
  if (!rows4.length) env.push(t("env4xOnly"));
  env.push(t("envDebris"));
  $("#csEnv").innerHTML = ""; env.forEach((s) => { const li = document.createElement("li"); li.textContent = s; $("#csEnv").appendChild(li); });
  $("#csScope").textContent = state.stateHead ? T[lang].csScope(state.stateHead) : "";
}

let viewRow = null;
function openView(r) {
  const d = $("#viewer"), cv = $("#big"); viewRow = r;
  cv.width = r.W; cv.height = r.H; cv.getContext("2d").putImageData(new ImageData(r.view, r.W, r.H), 0, 0);
  cv.style.cursor = r.regions ? "crosshair" : "";
  $("#bigName").textContent = r.mag === 10 && r.regions ? `${r.name} — 10X · ${T[lang].csCell(countCols([r]))}` : `${r.name} — ${(r.conf * 100).toFixed(1)}%`;
  $("#bigPoint").textContent = "";
  d.showModal();
}
async function viewClick(e) {                        // 큰 그림에서 누른 자리 하나만 판정 (10X)
  const r = viewRow, cv = $("#big"); if (!r || !r.regions) return;
  const b = cv.getBoundingClientRect(), mx = (e.clientX - b.left) / b.width * r.W, my = (e.clientY - b.top) / b.height * r.H;
  const k = r.W0 / r.W, x = mx * k, y = my * k;
  $("#bigPoint").textContent = t("csPointRun");
  const res = await ask({ type: "point", file: r.file, umPerPx: r.umPerPx, key: r.id, x, y });
  if (viewRow !== r) return;
  if (res.type === "error") { $("#bigPoint").textContent = res.message; return; }
  const g = res.region, name = g.transition ? t("csTrans") : t({ good: "csGood", bad: "csBad", over: "csOver" }[g.verdict]);
  $("#bigPoint").textContent = T[lang].csPoint(name, g.p.map((v) => v.toFixed(2)));
  const ctx = cv.getContext("2d"), h = state.stateHead ? state.stateHead.patch_um / r.umPerPx / k / 2 : 20, c = { good: "#1a9e5a", bad: "#d6333b", over: "#7b3fc4" }[g.verdict];
  ctx.lineWidth = Math.max(2, r.W / 300); ctx.strokeStyle = "#fff"; ctx.strokeRect(mx - h - 1, my - h - 1, 2 * h + 2, 2 * h + 2);
  ctx.strokeStyle = c; ctx.strokeRect(mx - h, my - h, 2 * h, 2 * h);
}

// ---------------- 피드백 (숫자와 문장만) ----------------
function feedbackText() {
  const rows = state.rows.filter((r) => r.conf !== undefined);
  const lines = [
    `tool: culture-assist web ${APP_VERSION} (onnxruntime-web ${ORT_VERSION})`,
    `images: ${rows.length}`,
    ...rows.map((r, i) => r.mag === 10
      ? `#${i + 1} 10X regions ${r.regions ? (({ good, bad, over, trans }) => `${r.regions.length} (good ${good} bad ${bad} over ${over} trans ${trans})`)(countCols([r])) : "-"} | field ${Math.round(r.field || 0)} µm`
      : `#${i + 1} measured ${(r.conf * 100).toFixed(1)}% | researcher ${r.eye ?? "-"}% | field ${Math.round(r.field || 0)} µm${r.warn ? " | uneven bg" : ""}`),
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
    const e = FEEDBACK.entries, p = new URLSearchParams({ usp: "pp_url" });
    p.set(e.summary, text);
    if ($("#fbCom").value.trim()) p.set(e.comment, $("#fbCom").value.trim());
    if ($("#fbMic").value.trim()) p.set(e.microscope, `${$("#fbMic").value.trim()} / ${$("#fbObj").value}`);
    if ($("#fbCell").value.trim()) p.set(e.cell, $("#fbCell").value.trim());
    window.open(FEEDBACK.formUrl + "?" + p.toString(), "_blank", "noopener");
  } else {
    const p = new URLSearchParams({ title: "[feedback] confluency check", body: text, labels: "feedback" });
    window.open(FEEDBACK.issueUrl + "?" + p.toString(), "_blank", "noopener");
  }
}

// ---------------- 예시 사진 (NIST 공개 자료를 가공) ----------------
async function loadExample(dens) {
  $("#status").textContent = t("exLoading");
  try {
    const files = await Promise.all([1, 2, 3].map(async (i) => {
      const name = `${dens}-${i}.jpg`, r = await fetch(`examples/${name}`);
      if (!r.ok) throw new Error(name);
      return new File([await r.blob()], name, { type: "image/jpeg" });
    }));
    setFiles(files);
    document.querySelector("input[name=scale][value=bar]").checked = true;
    $("#barUm").disabled = false; $("#umpx").disabled = true; $("#barUm").value = 200;
    $("#day").value = ""; $("#seeded").value = "";
    run();
  } catch (e) { $("#status").textContent = t("err") + ": " + e.message; }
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
    $("#barUm").disabled = !bar; $("#umpx").disabled = bar; $("#barUm10").disabled = !bar; $("#umpx10").disabled = bar;
  }));
  $("#run").onclick = run;
  fetch("cellstate_head.json").then((r) => r.json()).then((h) => { state.stateHead = h; }).catch(() => { /* 없으면 10X 판정 설명만 빠짐 */ });
  document.querySelectorAll("[data-ex]").forEach((b) => (b.onclick = () => loadExample(b.dataset.ex)));
  ["#seeded", "#method", "#day"].forEach((s) => ($(s).oninput = () => state.done && renderResults()));
  CFG_FIELDS.forEach(([id]) => ($(id).onchange = () => { const c = readCfg(); if (c) { cfg = c; saveCfg(cfg); if (state.done) renderResults(); } }));
  $("#sReset").onclick = () => { cfg = Object.assign({}, DEFAULTS); saveCfg(cfg); showCfg(); if (state.done) renderResults(); };
  AREAS.forEach(([n, v]) => { const o = document.createElement("option"); o.value = v; o.textContent = `${n} · ${v} cm²`; if (n === "100 mm") o.selected = true; $("#plArea").appendChild(o); });
  { const n = new Date(); $("#plStart").value = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`; }
  $("#plDensity").oninput = () => { planDirty = true; if (state.done) renderResults(); };
  ["#plAdjust", "#plStart", "#plArea"].forEach((q) => ($(q).onchange = () => state.done && renderResults()));
  $("#consent").onchange = () => { $("#send").disabled = !$("#consent").checked; };
  $("#send").onclick = sendFeedback;
  $("#copyFb").onclick = async () => { try { await navigator.clipboard.writeText(feedbackText()); $("#copyFb").textContent = t("copied"); setTimeout(() => ($("#copyFb").textContent = t("copy")), 1500); } catch { /* 복사 실패 시 무시 */ } };
  $("#close").onclick = () => $("#viewer").close();
  $("#big").addEventListener("click", viewClick);
  if (new URLSearchParams(location.search).has("lang")) { lang = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "ko"; applyLang(); }
});

// 도움말·의견 보내기 대화창
const openDlg = (id) => { const d = document.querySelector(id); if (d.showModal) d.showModal(); else d.setAttribute("open", ""); };
document.querySelectorAll("dialog.sheet").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close ? d.close() : d.removeAttribute("open"); }));
document.querySelector("#helpBtn").onclick = () => openDlg("#helpDlg");
document.querySelector("#fbBtn").onclick = () => openDlg("#fbDlg");
