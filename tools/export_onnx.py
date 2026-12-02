# export_onnx.py — U-Net 가중치(models/colony_unet.pt)를 웹 페이지용 ONNX(docs/colony_unet.onnx)로 변환
# 실행(저장소 맨 위에서): pip install onnx onnxruntime && python tools/export_onnx.py
# 변환 뒤 같은 입력에서 PyTorch와 ONNX 출력이 같은지(콜로니/배경 판정이 바뀐 픽셀 수) 확인한다.
import os
import sys

import numpy as np

try:
    import torch
    import onnxruntime as ort
except ImportError as e:
    sys.exit(f"패키지 누락: {e} → pip install torch onnx onnxruntime")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.chdir(ROOT)
import colony_unet as U  # noqa: E402

OUT = os.path.join("docs", "colony_unet.onnx")


def main():
    m = U.load_model("cpu")
    os.makedirs("docs", exist_ok=True)
    torch.onnx.export(m, torch.randn(1, 1, 256, 320), OUT, input_names=["x"], output_names=["logit"], opset_version=17,
                      dynamic_axes={"x": {2: "h", 3: "w"}, "logit": {2: "h", 3: "w"}}, dynamo=False)
    s = ort.InferenceSession(OUT)
    for shape in [(1, 1, 256, 320), (1, 1, 632, 840)]:
        x = torch.randn(*shape)
        a = m(x).detach().numpy()
        b = s.run(None, {"x": x.numpy()})[0]
        print(f"{shape}: 최대 차이 {np.abs(a - b).max():.2e}, 판정이 바뀐 픽셀 {int(((a > 0) != (b > 0)).sum())}")
    print(f"저장: {OUT} ({os.path.getsize(OUT) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
