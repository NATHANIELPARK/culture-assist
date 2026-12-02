// worker.js — 사진 해석과 측정을 화면과 분리해서 돌림 (측정 중에도 화면이 멈추지 않게)
// 사진은 이 작업 공간 안에서만 다루며 네트워크로 보내지 않는다. 네트워크 요청은 측정 엔진(onnxruntime)과 모델 파일을 받는 것뿐이다.
/* global ort, Confluency */
let session = null, conf = null;

async function init(cfg) {
  conf = cfg;
  importScripts(cfg.ortUrl, "measure.js");
  ort.env.wasm.wasmPaths = cfg.wasmPaths;
  ort.env.wasm.numThreads = 1;
  session = await ort.InferenceSession.create(cfg.modelUrl, { executionProviders: ["wasm"] });
}

const isTiff = (f) => /\.tiff?$/i.test(f.name) || f.type === "image/tiff";

// TIFF: 브라우저가 직접 열지 못하므로 UTIF로 해석. 흑백 값은 채널 평균(파이썬의 tifffile 경로와 같게),
// OME 메타데이터에 PhysicalSizeX(µm/px)가 있으면 그 값을 쓴다.
function decodeTiff(buf) {
  if (typeof UTIF === "undefined") importScripts(conf.pakoUrl, conf.utifUrl);
  const ifds = UTIF.decode(buf), ifd = ifds[0];
  UTIF.decodeImage(buf, ifd, ifds);
  const W = ifd.width, H = ifd.height, n = W * H;
  const spp = ifd.t277 ? ifd.t277[0] : 1, bps = ifd.t258 ? ifd.t258[0] : 8, photo = ifd.t262 ? ifd.t262[0] : 1;
  const planar = ifd.t284 ? ifd.t284[0] : 1, le = new Uint8Array(buf)[0] === 0x49, d = ifd.data, g = new Float32Array(n);
  if ((photo === 1 || photo === 2) && planar === 1 && (bps === 8 || bps === 16) && d.length >= n * spp * bps / 8) {
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < spp; c++) { const k = i * spp + c; s += bps === 8 ? d[k] : dv.getUint16(2 * k, le); }
      g[i] = s / spp;
    }
  } else {                                           // 그 밖의 형식은 8비트 RGBA로 바꾼 뒤 RGB 평균
    const rgba = UTIF.toRGBA8(ifd);
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (rgba[j] + rgba[j + 1] + rgba[j + 2]) / 3;
  }
  const desc = ifd.t270 ? String(ifd.t270[0] || "") : "";
  const m = /PhysicalSizeX="([\d.]+)"/.exec(desc);
  return { g, W, H, umMeta: m ? parseFloat(m[1]) : null };
}

async function decode(file) {
  if (isTiff(file)) return decodeTiff(await file.arrayBuffer());
  const bmp = await createImageBitmap(file, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext("2d");
  x.drawImage(bmp, 0, 0);
  const d = x.getImageData(0, 0, bmp.width, bmp.height);
  return { g: Confluency.toGray(d.data, bmp.width * bmp.height), W: bmp.width, H: bmp.height };
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") { await init(m.cfg); self.postMessage({ type: "ready" }); return; }
    if (m.type === "probe") {                       // 스케일 바 길이만 먼저 확인
      const { g, W, H, umMeta } = await decode(m.file);
      self.postMessage({ type: "probe", id: m.id, W, H, umMeta: umMeta || null, barPx: Confluency.findScaleBar(Confluency.rescale255(g), W, H) });
      return;
    }
    if (m.type === "measure") {
      const { g, W, H } = await decode(m.file);
      const r = await Confluency.measure(session, ort, g, W, H, m.umPerPx, (s) => self.postMessage({ type: "step", id: m.id, step: s }));
      const g8 = Confluency.rescale255(r.gs);
      const view = new Uint8ClampedArray(r.W * r.H * 4);
      for (let i = 0, j = 0; i < g8.length; i++, j += 4) {   // 결과 그림: 흑백 사진 + 콜로니 영역(노랑 테두리, 옅은 채움) + 측정 제외 영역(회색)
        const v = g8[i];
        view[j] = v; view[j + 1] = v; view[j + 2] = v; view[j + 3] = 255;
        if (r.zone[i]) { view[j] = view[j + 1] = view[j + 2] = 90; }
        else if (r.mask[i]) {
          const y = (i / r.W) | 0, x = i - y * r.W;
          const edge = x === 0 || y === 0 || x === r.W - 1 || y === r.H - 1 || !r.mask[i - 1] || !r.mask[i + 1] || !r.mask[i - r.W] || !r.mask[i + r.W];
          if (edge) { view[j] = 255; view[j + 1] = 214; view[j + 2] = 0; }
          else { view[j] = v * 0.8 + 51; view[j + 1] = v * 0.8 + 43; view[j + 2] = v * 0.8; }
        }
      }
      self.postMessage({ type: "result", id: m.id, conf: r.conf, raw: r.raw, warn: r.warn, n: r.n, W: r.W, H: r.H, view }, [view.buffer]);
    }
  } catch (err) {
    self.postMessage({ type: "error", id: m.id, message: String(err && err.message || err) });
  }
};
