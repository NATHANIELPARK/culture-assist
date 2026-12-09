// cellstate.js — 10X 위상차 사진에서 콜로니별 세포 상태(good / bad / 과밀) 판정.
// 콜로니 영역(measure.js의 마스크)에서 일정 간격으로 조각을 잘라 분류하고 콜로니마다 평균을 낸다.
// 학습과 같은 전처리: 흑백 → 1~99 백분위 정규화 → 224 크기 bilinear(Pillow 실수 계수) → 회전·뒤집기 평균 → 백본 특징 → 표준화 + 로지스틱 회귀.
// 사진은 브라우저 안에서만 처리하고 어디에도 보내지 않는다.
(function (root) {
  "use strict";
  const C = root.Confluency, R = C._t;

  function patch(gray, W0, H0, cx, cy, S) {          // (cx,cy) 중심 S×S 조각. 사진 밖은 안쪽 중앙값으로 채움 (학습 조각과 같음)
    const o = new Float32Array(S * S), out = new Uint8Array(S * S), inside = [];
    const x0 = Math.round(cx - S / 2), y0 = Math.round(cy - S / 2);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const X = x0 + x, Y = y0 + y, i = y * S + x;
      if (X < 0 || Y < 0 || X >= W0 || Y >= H0) out[i] = 1; else { o[i] = gray[Y * W0 + X]; inside.push(o[i]); }
    }
    if (inside.length < o.length) {
      inside.sort((a, b) => a - b); const n = inside.length;
      const med = n % 2 ? inside[(n - 1) / 2] : (inside[n / 2 - 1] + inside[n / 2]) / 2;
      for (let i = 0; i < o.length; i++) if (out[i]) o[i] = med;
    }
    return o;
  }
  function normalize(a) {
    const lo = R.percentile(a, 1), hi = R.percentile(a, 99), d = hi - lo + 1e-6, o = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) { const v = (a[i] - lo) / d; o[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
    return o;
  }
  function center(a, S) {                              // 가운데 절반 (numpy a[S//4:3S//4, S//4:3S//4])
    const s0 = Math.floor(S / 4), s1 = Math.floor(3 * S / 4), n = s1 - s0, o = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) o[y * n + x] = a[(y + s0) * S + x + s0];
    return [o, n];
  }
  function rot90(a, n) {                               // numpy rot90 (반시계 90°): out[i][j] = a[j][n-1-i]
    const o = new Float32Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) o[i * n + j] = a[j * n + (n - 1 - i)];
    return o;
  }
  function flipLR(a, n) { const o = new Float32Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) o[i * n + j] = a[i * n + (n - 1 - j)]; return o; }
  function viewsOf(r, n, nr) {                         // [rot0..rot3, flip+rot0..rot3] 중 앞의 nr개
    const out = []; let v = r;
    for (let k = 0; k < 4; k++) { out.push(v); v = rot90(v, n); }
    v = flipLR(r, n);
    for (let k = 0; k < 4; k++) { out.push(v); v = rot90(v, n); }
    return out.slice(0, nr);
  }

  // 조각 하나 → [scales*rots] 개의 224×224 입력
  function inputs(a, S, head) {
    const z = head.size, out = [];
    const crops = [[a, S]]; if (head.scales === 2) crops.push(center(a, S));
    for (const [c, n] of crops) {
      const r = R.resize(c, n, n, z, z, R.BILINEAR);
      for (const v of viewsOf(r, z, head.rots)) out.push(v);
    }
    return out;
  }
  function softmax(s) { const m = Math.max(...s), e = s.map((v) => Math.exp(v - m)), t = e.reduce((a, b) => a + b, 0); return e.map((v) => v / t); }

  // 조각들의 상태 확률. patches: [{data: Float32Array S×S (0~255)}]
  async function classify(session, ort, head, list, S, onProgress) {
    const z = head.size, P = z * z, V = head.scales * head.rots, M = head.mean_rgb, SD = head.std_rgb, res = [];
    const D = head.feat_mean.length / head.scales;
    for (let p = 0; p < list.length; p++) {
      const vs = inputs(normalize(list[p]), S, head);
      const x = new Float32Array(V * 3 * P);
      vs.forEach((v, k) => { for (let c = 0; c < 3; c++) { const off = (k * 3 + c) * P; for (let i = 0; i < P; i++) x[off + i] = (v[i] - M[c]) / SD[c]; } });
      const o = await session.run({ x: new ort.Tensor("float32", x, [V, 3, z, z]) });
      const f = o.feat.data, feat = new Float32Array(head.scales * D);
      for (let s = 0; s < head.scales; s++) for (let r = 0; r < head.rots; r++) { const row = (s * head.rots + r) * D; for (let j = 0; j < D; j++) feat[s * D + j] += f[row + j] / head.rots; }
      const zf = feat.map((v, j) => (v - head.feat_mean[j]) / head.feat_scale[j]);
      const sc = head.coef.map((w, c) => w.reduce((acc, wj, j) => acc + wj * zf[j], head.intercept[c]));
      res.push(softmax(sc));
      if (onProgress) onProgress(p + 1, list.length);
    }
    return res;
  }

  // 콜로니 영역(측정 배율 마스크)에 격자로 조각 중심을 놓는다 → 원본 좌표.
  // 간격은 조각 크기의 1/3 (약 88 µm): 판정자가 찍은 지점과 조각 중심이 가까울수록 정확했다 (50 µm 이내 AUC 0.98, 그 밖 0.88).
  function sample(mask, W, H, W0, H0, head, maxAll) {
    const UM = C.UM, A = head.agg || {}, step = Math.max(2, Math.round(head.patch_um / (A.div || 3) / UM));
    const minCov = A.cov ?? 0.3, half = head.patch_um / 2 / UM;
    const ii = new Float64Array((W + 1) * (H + 1));      // 마스크 누적합: 조각 안 콜로니 비율
    for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += mask[y * W + x] ? 1 : 0; ii[(y + 1) * (W + 1) + x + 1] = ii[y * (W + 1) + x + 1] + row; } }
    const cover = (x, y) => {
      const x0 = Math.max(0, Math.floor(x - half)), x1 = Math.min(W - 1, Math.floor(x + half)), y0 = Math.max(0, Math.floor(y - half)), y1 = Math.min(H - 1, Math.floor(y + half));
      return (ii[(y1 + 1) * (W + 1) + x1 + 1] - ii[y0 * (W + 1) + x1 + 1] - ii[(y1 + 1) * (W + 1) + x0] + ii[y0 * (W + 1) + x0]) / ((x1 - x0 + 1) * (y1 - y0 + 1));
    };
    let pts = [];
    for (let y = Math.floor(step / 2); y < H; y += step) for (let x = Math.floor(step / 2); x < W; x += step)
      if (mask[y * W + x]) { const cv = cover(x, y); if (cv >= minCov) pts.push([x, y, cv]); }   // 콜로니 위 + 배경이 대부분이 아닌 자리
    if (pts.length > maxAll) { const k = pts.length / maxAll; pts = Array.from({ length: maxAll }, (_, i) => pts[Math.floor(i * k + k / 2)]); }
    const sx = W0 / W, sy = H0 / H;
    return { pts0: pts.map(([x, y, cv]) => [(x + 0.5) * sx, (y + 0.5) * sy, cv]), step0: step * sx };
  }
  function judge(p, head, rim) {                       // 한 부분: good 확률이 thr 미만이면 bad/과밀 중 큰 쪽
    // 외곽 칸(조각의 60% 미만이 콜로니)은 정상 외곽도 조치 필요로 보이기 쉬워 더 확실할 때만 표시 (외곽 good 오경보 27% → 4%)
    const A = head.agg || {}, thr = rim ? (A.thr_rim ?? 0.1) : (A.thr || 0.5);
    if (p[0] >= thr) return { verdict: "good", transition: false };
    return { verdict: p[1] >= p[2] ? "bad" : "over", transition: p[1] >= 0.3 && p[2] >= 0.3 };   // bad와 과밀이 비슷 → 과밀에서 분화로 넘어가는 중
  }

  // 전체: 콜로니 마스크 → 격자 조각 → 부분별 판정
  async function assess(session, ort, head, gray, W0, H0, umPerPx, meas, onProgress, maxAll = 90) {
    const S = Math.round(head.patch_um / umPerPx);
    const { pts0, step0 } = sample(meas.mask, meas.W, meas.H, W0, H0, head, maxAll);
    const probs = await classify(session, ort, head, pts0.map(([x, y]) => patch(gray, W0, H0, x, y, S)), S, onProgress);
    // 외곽 칸(조각의 콜로니 비율 < edge): 정상 콜로니 외곽 학습 자료가 부족해 따로 표시 (판정 지점 211개 중 외곽 good은 2개뿐)
    const A = head.agg || {}, edgeCov = A.edge ?? 0, rimCov = A.rim ?? 0.6;   // edge: 판정에서 빼는 칸(지금은 없음), rim: 기준을 높이는 외곽 칸
    const regions = pts0.map(([x, y, cv], i) => Object.assign({ x, y, p: probs[i], cov: cv, edge: cv < edgeCov, rim: cv < rimCov }, judge(probs[i], head, cv < rimCov)));
    return { regions, S, step0 };
  }
  // 사용자가 누른 자리 하나
  async function at(session, ort, head, gray, W0, H0, umPerPx, x, y) {   // 누른 자리는 사용자가 직접 보는 곳이라 기본 기준(0.5)
    const S = Math.round(head.patch_um / umPerPx), p = (await classify(session, ort, head, [patch(gray, W0, H0, x, y, S)], S))[0];
    return Object.assign({ x, y, p }, judge(p, head));
  }

  root.CellState = { assess, at, _t: { patch, normalize, inputs, rot90, flipLR, softmax, sample, classify } };
})(typeof window !== "undefined" ? window : globalThis);
