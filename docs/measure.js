// measure.js — 4X 위상차 iPSC 사진의 면적 비율(confluency) 측정. culture-assist의 confluency.py를 브라우저용으로 옮긴 것.
// 사진은 브라우저 안에서만 처리하고 어디에도 보내지 않는다.
// 단계: 흑백 변환 → 스케일 바로 배율 확인 → 1.714 µm/px로 크기 맞춤 → U-Net 예측 → 배경 누출 보정 → 구멍 채움·작은 조각 제거
(function (root) {
  "use strict";
  const UM = 1.714;                 // 측정 배율 (µm/px)
  const TEX_WIN = 25, TEX_REL = 0.5;
  const TEX_BG_TRIG = 2.5, TEX_BG = 2.0;   // 예측 영역의 질감 기준이 배경의 2.5배 미만이면(예측 대부분이 빈 바닥) 배경의 2배를 하한으로 추가
  const LEAK_WARN = 0.15;
  const PIECE_UM2 = 10000.0, HOLE_UM2 = 5000.0;
  const FIELD_4X = 2468.6;          // 원 개발 현미경의 4X 사진 가로 실제 길이(µm)

  // ---------- 기본 도구 ----------
  function toGray(rgba, n) {          // Pillow의 RGB→L 변환과 같은 정수 계산
    const g = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (rgba[j] * 19595 + rgba[j + 1] * 38470 + rgba[j + 2] * 7471 + 0x8000) >> 16;
    return g;
  }
  function minMax(a) { let lo = Infinity, hi = -Infinity; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; }
  function rescale255(a) {
    const [lo, hi] = minMax(a), d = (hi - lo) + 1e-6, o = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) { let v = (a[i] - lo) / d * 255; o[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
    return o;
  }
  function percentile(vals, q) {      // numpy 기본(선형 보간)
    const s = Float64Array.from(vals).sort(), n = s.length;
    if (!n) return NaN;
    const x = q / 100 * (n - 1), i = Math.floor(x), f = x - i;
    return i + 1 < n ? s[i] + (s[i + 1] - s[i]) * f : s[i];
  }
  function roundHalfEven(x) { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r; }
  const refl = (i, n) => {             // scipy 'reflect' (d c b a | a b c d), 여러 번 넘어가도 처리
    const p = 2 * n;
    i = ((i % p) + p) % p;
    return i < n ? i : p - 1 - i;
  };

  // ---------- 크기 맞춤 (Pillow resize, 실수 영상) ----------
  function coeffs(inSize, outSize, support0, filt) {
    const scale = inSize / outSize, fs = Math.max(scale, 1.0), support = support0 * fs, ss = 1.0 / fs;
    const bounds = new Int32Array(outSize * 2), ks = [];
    for (let xx = 0; xx < outSize; xx++) {
      const c = (xx + 0.5) * scale;
      let xmin = Math.trunc(c - support + 0.5); if (xmin < 0) xmin = 0;
      let xmax = Math.trunc(c + support + 0.5); if (xmax > inSize) xmax = inSize; xmax -= xmin;
      const k = new Float64Array(xmax); let ww = 0;
      for (let x = 0; x < xmax; x++) { const w = filt((x + xmin - c + 0.5) * ss); k[x] = w; ww += w; }
      if (ww !== 0) for (let x = 0; x < xmax; x++) k[x] /= ww;
      bounds[2 * xx] = xmin; bounds[2 * xx + 1] = xmax; ks.push(k);
    }
    return { bounds, ks };
  }
  const BILINEAR = [1.0, x => { x = Math.abs(x); return x < 1 ? 1 - x : 0; }];
  const BOX = [0.5, x => (x >= -0.5 && x < 0.5 ? 1 : 0)];
  function resize(g, W, H, W1, H1, F) {
    const ch = coeffs(W, W1, F[0], F[1]), cv = coeffs(H, H1, F[0], F[1]);
    const t = new Float32Array(W1 * H);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W1; x++) {
        const xmin = ch.bounds[2 * x], n = ch.bounds[2 * x + 1], k = ch.ks[x]; let s = 0;
        for (let i = 0; i < n; i++) s += g[row + xmin + i] * k[i];
        t[y * W1 + x] = s;
      }
    }
    const o = new Float32Array(W1 * H1);
    for (let y = 0; y < H1; y++) {
      const ymin = cv.bounds[2 * y], n = cv.bounds[2 * y + 1], k = cv.ks[y];
      for (let x = 0; x < W1; x++) { let s = 0; for (let i = 0; i < n; i++) s += t[(ymin + i) * W1 + x] * k[i]; o[y * W1 + x] = s; }
    }
    return o;
  }

  // ---------- 필터 (scipy.ndimage, reflect) ----------
  function correlate1d(a, W, H, k, r, axis) {
    const o = new Float32Array(a.length), buf = new Float64Array(Math.max(W, H) + 2 * r);
    const L = axis === 0 ? H : W, M = axis === 0 ? W : H;
    for (let m = 0; m < M; m++) {
      for (let i = -r; i < L + r; i++) { const j = refl(i, L); buf[i + r] = axis === 0 ? a[j * W + m] : a[m * W + j]; }
      for (let i = 0; i < L; i++) {
        let s = 0; for (let t = 0; t <= 2 * r; t++) s += buf[i + t] * k[t];
        if (axis === 0) o[i * W + m] = s; else o[m * W + i] = s;
      }
    }
    return o;
  }
  function gaussian(a, W, H, sigma) {
    const r = Math.trunc(4.0 * sigma + 0.5), k = new Float64Array(2 * r + 1); let s = 0;
    for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-0.5 * i * i / (sigma * sigma)); s += k[i + r]; }
    for (let i = 0; i < k.length; i++) k[i] /= s;
    return correlate1d(correlate1d(a, W, H, k, r, 0), W, H, k, r, 1);
  }
  function box1d(a, W, H, size, axis) {      // uniform_filter1d (홀수 크기), 누적합으로 빠르게
    const r = (size - 1) >> 1, o = new Float32Array(a.length);
    const L = axis === 0 ? H : W, M = axis === 0 ? W : H, buf = new Float64Array(L + 2 * r);
    for (let m = 0; m < M; m++) {
      for (let i = -r; i < L + r; i++) { const j = refl(i, L); buf[i + r] = axis === 0 ? a[j * W + m] : a[m * W + j]; }
      let s = 0; for (let t = 0; t < size; t++) s += buf[t];
      for (let i = 0; i < L; i++) {
        if (axis === 0) o[i * W + m] = s / size; else o[m * W + i] = s / size;
        if (i + 1 < L) s += buf[i + size] - buf[i];
      }
    }
    return o;
  }
  const uniform = (a, W, H, size) => box1d(box1d(a, W, H, size, 0), W, H, size, 1);

  // ---------- 이진 영상 (4-이웃, 바깥은 0) ----------
  function erode(m, W, H) {
    const o = new Uint8Array(m.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      o[i] = m[i] && x > 0 && m[i - 1] && x < W - 1 && m[i + 1] && y > 0 && m[i - W] && y < H - 1 && m[i + W] ? 1 : 0;
    }
    return o;
  }
  function dilate(m, W, H) {
    const o = new Uint8Array(m.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      o[i] = m[i] || (x > 0 && m[i - 1]) || (x < W - 1 && m[i + 1]) || (y > 0 && m[i - W]) || (y < H - 1 && m[i + W]) ? 1 : 0;
    }
    return o;
  }
  function opening(m, W, H, it) { for (let i = 0; i < it; i++) m = erode(m, W, H); for (let i = 0; i < it; i++) m = dilate(m, W, H); return m; }
  function closing(m, W, H, it) { for (let i = 0; i < it; i++) m = dilate(m, W, H); for (let i = 0; i < it; i++) m = erode(m, W, H); return m; }
  function openRect(m, W, H, kh, kw) {      // 직사각형(kh×kw) 열기 = 직사각형이 통째로 들어가는 자리의 합집합
    const run = new Int32Array(m.length), E = new Uint8Array(m.length);
    for (let y = 0; y < H; y++) { let c = 0; for (let x = W - 1; x >= 0; x--) { c = m[y * W + x] ? c + 1 : 0; run[y * W + x] = c; } }
    for (let y = 0; y + kh <= H; y++) for (let x = 0; x + kw <= W; x++) {
      let ok = 1; for (let d = 0; d < kh && ok; d++) if (run[(y + d) * W + x] < kw) ok = 0;
      E[y * W + x] = ok;
    }
    const hz = new Uint8Array(m.length);
    for (let y = 0; y < H; y++) { let last = -1e9; for (let x = 0; x < W; x++) { if (E[y * W + x]) last = x; hz[y * W + x] = x - last < kw ? 1 : 0; } }
    const o = new Uint8Array(m.length);
    for (let x = 0; x < W; x++) { let last = -1e9; for (let y = 0; y < H; y++) { if (hz[y * W + x]) last = y; o[y * W + x] = y - last < kh ? 1 : 0; } }
    return o;
  }
  function label(m, W, H) {                // 4-이웃 연결 성분 → {lab, n, area[], box[]}
    const lab = new Int32Array(m.length), stack = new Int32Array(m.length), area = [0], box = [null];
    let n = 0;
    for (let s = 0; s < m.length; s++) {
      if (!m[s] || lab[s]) continue;
      n++; let top = 0, cnt = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
      stack[top++] = s; lab[s] = n;
      while (top) {
        const i = stack[--top], y = (i / W) | 0, x = i - y * W; cnt++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && m[i - 1] && !lab[i - 1]) { lab[i - 1] = n; stack[top++] = i - 1; }
        if (x < W - 1 && m[i + 1] && !lab[i + 1]) { lab[i + 1] = n; stack[top++] = i + 1; }
        if (y > 0 && m[i - W] && !lab[i - W]) { lab[i - W] = n; stack[top++] = i - W; }
        if (y < H - 1 && m[i + W] && !lab[i + W]) { lab[i + W] = n; stack[top++] = i + W; }
      }
      area.push(cnt); box.push([y0, x0, y1 + 1, x1 + 1]);
    }
    return { lab, n, area, box };
  }
  function fillHoles(m, W, H) {            // 가장자리와 이어지지 않은 배경을 채움
    const inv = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) inv[i] = m[i] ? 0 : 1;
    const L = label(inv, W, H), edge = new Uint8Array(L.n + 1);
    for (let x = 0; x < W; x++) { edge[L.lab[x]] = 1; edge[L.lab[(H - 1) * W + x]] = 1; }
    for (let y = 0; y < H; y++) { edge[L.lab[y * W]] = 1; edge[L.lab[y * W + W - 1]] = 1; }
    const o = new Uint8Array(m.length);
    for (let i = 0; i < m.length; i++) o[i] = m[i] || (L.lab[i] && !edge[L.lab[i]]) ? 1 : 0;
    return o;
  }

  // ---------- 스케일 바 ----------
  function findBarWith(a, W, H, tol, rh) {
    const [lo, hi] = minMax(a); let best = null;
    for (const dark of [true, false]) {
      const m = new Uint8Array(a.length);
      for (let i = 0; i < a.length; i++) m[i] = dark ? a[i] <= lo + tol : a[i] >= hi - tol;
      const o = openRect(m, W, H, rh, Math.max(20, Math.floor(W / 30))), L = label(o, W, H);
      for (let i = 1; i <= L.n; i++) {
        const [y0, x0, y1, x1] = L.box[i], h = y1 - y0, w = x1 - x0;
        if (h <= H * 0.02 && w >= 6 * Math.max(h, 2) && y0 > H * 0.5 && (best === null || w > best)) best = w;
      }
    }
    return best;
  }
  // a: 0~255. 사진 아래쪽 절반의 순검정/순백 가로 막대 → 길이(px).
  // 1) 기본: 3px 이상 두께, 최대·최소 밝기 ±12  2) JPG 압축으로 막대 가장자리가 번진 경우 ±30  3) 1~2px 얇은 막대(구형 카메라).
  // 앞 단계에서 찾으면 그 값을 쓴다 (±30을 처음부터 쓰면 밝은 배경을 막대로 잡는 경우가 있어 기본 단계 다음에만 시도).
  function findScaleBar(a, W, H) {
    return findBarWith(a, W, H, 12, 3) ?? findBarWith(a, W, H, 30, 3) ?? findBarWith(a, W, H, 12, 1);
  }
  function scalebarZone(g8, W, H) {        // 측정에서 뺄 스케일 바와 글자 영역
    const zone = new Uint8Array(g8.length), pl = percentile(g8, 0.01) + 12, ph = percentile(g8, 99.99) - 12;
    for (const dark of [true, false]) {
      const m = new Uint8Array(g8.length);
      for (let i = 0; i < g8.length; i++) m[i] = dark ? g8[i] <= pl : g8[i] >= ph;
      const o = openRect(m, W, H, 3, 50), L = label(o, W, H);
      for (let i = 1; i <= L.n; i++) {
        const [y0, x0, y1, x1] = L.box[i], h = y1 - y0, w = x1 - x0;
        if (h <= 20 && w >= 5 * h)
          for (let y = Math.max(0, y0 - 45); y < Math.min(H, y1 + 6); y++)
            for (let x = Math.max(0, x0 - 6); x < Math.min(W, x1 + 6); x++) zone[y * W + x] = 1;
      }
    }
    return zone;
  }

  // ---------- 질감 ----------
  function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function texture(gs, W, H) {             // 국소 표준편차 / 국소 밝기 (colony_lowmag.segment와 같은 식)
    const r = rng(0), g = new Float32Array(gs.length);
    for (let i = 0; i < gs.length; i += 2) {   // 아주 약한 잡음(σ=0.7): JPG의 평평한 배경 때문에 통계가 깨지는 것을 막음
      const u = Math.max(r(), 1e-12), v = r(), m = Math.sqrt(-2 * Math.log(u)) * 0.7;
      g[i] = gs[i] + m * Math.cos(2 * Math.PI * v); if (i + 1 < gs.length) g[i + 1] = gs[i + 1] + m * Math.sin(2 * Math.PI * v);
    }
    const bg = gaussian(g, W, H, 60), f = new Float32Array(g.length), f2 = new Float32Array(g.length);
    for (let i = 0; i < g.length; i++) { f[i] = g[i] - bg[i]; f2[i] = f[i] * f[i]; }
    const m = uniform(f, W, H, 7), m2 = uniform(f2, W, H, 7), sd = new Float32Array(g.length);
    for (let i = 0; i < g.length; i++) sd[i] = Math.sqrt(Math.max(m2[i] - m[i] * m[i], 0)) / (bg[i] + 1);
    return sd;
  }

  // ---------- 모델 ----------
  async function predict(session, ort, g8, W, H) {
    let s = 0; for (let i = 0; i < g8.length; i++) s += g8[i];
    const mean = s / g8.length; let v = 0; for (let i = 0; i < g8.length; i++) v += (g8[i] - mean) ** 2;
    const sd = Math.sqrt(v / g8.length) + 1e-6;
    const Hp = H + (8 - H % 8) % 8, Wp = W + (8 - W % 8) % 8, x = new Float32Array(Hp * Wp);
    const mir = (i, n) => (i < n ? i : 2 * n - 2 - i);   // numpy.pad 'reflect' (가장자리 값은 반복하지 않음)
    for (let y = 0; y < Hp; y++) { const yy = mir(y, H); for (let xx = 0; xx < Wp; xx++) x[y * Wp + xx] = (g8[yy * W + mir(xx, W)] - mean) / sd; }
    const out = await session.run({ x: new ort.Tensor("float32", x, [1, 1, Hp, Wp]) });
    const lg = out.logit.data, m = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) m[y * W + xx] = lg[y * Wp + xx] > 0 ? 1 : 0;
    return m;
  }

  // ---------- 측정 ----------
  // gray: 흑백(0~255) Float32Array, W0×H0. umPerPx: 원본 사진의 µm/px (스케일 바 또는 사용자 입력에서)
  async function measure(session, ort, gray, W0, H0, umPerPx, onStep) {
    const step = onStep || (() => {});
    const s = umPerPx / UM, W = roundHalfEven(W0 * s), H = roundHalfEven(H0 * s);
    step("resize");
    const gs = resize(gray, W0, H0, W, H, s > 0.5 ? BILINEAR : BOX);
    const g8 = rescale255(gs);
    step("model");
    const body = await predict(session, ort, g8, W, H);
    step("correct");
    const zone = scalebarZone(g8, W, H);
    let den = 0, rawN = 0, bodyN = 0;
    for (let i = 0; i < body.length; i++) { if (!zone[i]) { den++; if (body[i]) rawN++; } if (body[i]) bodyN++; }
    let keep = body.slice();
    if (bodyN > 100) {
      const sm = uniform(texture(gs, W, H), W, H, TEX_WIN), inBody = [];
      for (let i = 0; i < body.length; i++) if (body[i]) inBody.push(sm[i]);
      const ref = percentile(inBody, 75);
      let thr = TEX_REL * ref;
      const outside = [];
      for (let i = 0; i < body.length; i++) if (!body[i] && !zone[i]) outside.push(sm[i]);
      if (outside.length > 0.05 * body.length) { const bg = percentile(outside, 50); if (ref < TEX_BG_TRIG * bg) thr = Math.max(thr, TEX_BG * bg); }
      for (let i = 0; i < keep.length; i++) keep[i] = body[i] && sm[i] >= thr ? 1 : 0;
      keep = closing(opening(keep, W, H, 4), W, H, 3);
    }
    const filled = fillHoles(keep, W, H), holes = new Uint8Array(keep.length);
    for (let i = 0; i < keep.length; i++) holes[i] = filled[i] && !keep[i] ? 1 : 0;
    const LH = label(holes, W, H);
    for (let i = 0; i < keep.length; i++) { const l = LH.lab[i]; if (l && LH.area[l] * UM * UM < HOLE_UM2) keep[i] = 1; }
    for (let i = 0; i < keep.length; i++) if (zone[i]) keep[i] = 0;
    const LP = label(keep, W, H);
    for (let i = 0; i < keep.length; i++) { const l = LP.lab[i]; if (l && LP.area[l] * UM * UM < PIECE_UM2) keep[i] = 0; }
    let fin = 0; for (let i = 0; i < keep.length; i++) if (keep[i]) fin++;
    const conf = fin / den, raw = rawN / den;
    return { conf, raw, leak: raw - conf, warn: raw - conf > LEAK_WARN, n: label(keep, W, H).n, mask: keep, zone, gs, W, H };
  }

  root.Confluency = { UM, FIELD_4X, toGray, rescale255, findScaleBar, measure, _t: { resize, BILINEAR, BOX, gaussian, uniform, percentile, label, fillHoles, openRect, roundHalfEven } };
})(typeof window !== "undefined" ? window : globalThis);
