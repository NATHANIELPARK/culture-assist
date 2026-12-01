# app.py — iPSC 배양 보조 도구 데모: ① 계대일 점검·파종 밀도 제안  ② 성장 예측  ③ 배양 일정표
# 실행: python app.py → http://localhost:7860
# 필요 파일: confluency.py, advisor.py, growth.py, scheduler.py, colony_unet.py, colony_lowmag.py, models/colony_unet.pt (+ 선택: settings.json)
import os
import sys
import datetime as dt

import numpy as np

try:
    import gradio as gr
    from PIL import Image
    from scipy import ndimage as ndi
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import confluency as F
    import advisor as A
    import growth as G
    import scheduler as S
except ImportError as e:
    sys.exit(f"패키지/파일 누락: {e}")

CFG = A.load_settings()
METHODS = {"single cell culture": "single", "clump culture": "clump"}
# 그래프 한글 글꼴: 시스템에 한글 글꼴이 없으면(예: WSL) Windows 글꼴 파일을 직접 등록. 그래도 없으면 영어 라벨로 그림
KOREAN = False
for path in ("/mnt/c/Windows/Fonts/malgun.ttf", "C:/Windows/Fonts/malgun.ttf", "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
             "/System/Library/Fonts/Supplemental/AppleGothic.ttf", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"):
    if os.path.exists(path):
        try:
            matplotlib.font_manager.fontManager.addfont(path)
            plt.rcParams["font.family"] = matplotlib.font_manager.FontProperties(fname=path).get_name()
            KOREAN = True
            break
        except Exception:
            continue
L = ({"band": "성장률 범위(하루 1.3~1.7배)", "mid": "중간(하루 1.5배)", "ok": "허용 범위", "cyc": "계대 예정일 D", "obs": "관찰값", "x": "seeding 후 일차", "y": "면적 비율 (%)"}
     if KOREAN else
     {"band": "growth-rate range (x1.3-1.7/day)", "mid": "middle (x1.5/day)", "ok": "allowed range", "cyc": "planned passage D", "obs": "observed", "x": "days after seeding", "y": "confluency (%)"})
plt.rcParams["axes.unicode_minus"] = False


def overlay(r):
    g = r["gs"]
    g8 = np.clip((g - g.min()) / (np.ptp(g) + 1e-6) * 255, 0, 255).astype(np.uint8)
    rgb = np.repeat(g8[..., None], 3, 2)
    rgb[r["mask"] ^ ndi.binary_erosion(r["mask"], iterations=3)] = [255, 220, 0]
    return Image.fromarray(rgb)


def run_check(files, seeded, method, day):
    if not files:
        return "같은 plate를 찍은 4X 사진을 올려 주세요 (4장 이상 권장).", None, None
    confs, rows, gallery, warns = [], [], [], 0
    for f in files:
        path = f if isinstance(f, str) else f.name
        name = path.replace("\\", "/").split("/")[-1]
        try:
            r = F.measure(path)
        except Exception as e:
            rows.append([name, "-", "측정 불가", str(e)])
            continue
        if r["mag"] != 4:
            rows.append([name, f"{r['mag']}X", "제외", "4X 사진만 면적 비율 계산에 사용"])
            continue
        confs.append(r["conf"])
        warns += int(r["warn"])
        rows.append([name, "4X", f"{r['conf']*100:.0f}%", "배경이 고르지 않음 — 오차가 클 수 있음" if r["warn"] else ""])
        gallery.append((overlay(r), f"{name} · {r['conf']*100:.0f}%"))
    d = float(day) if day else None
    o = A.advise(confs, float(seeded) if seeded else None, METHODS[method], d, warns, CFG)
    md = f"## {o['action']}" + (f" — {o['status']}" if o.get("status") else "") + "\n"
    if "mean" in o:
        md += f"- 면적 비율 평균 **{o['mean']*100:.0f}%** (사진 {o['n']}장" + (f", 사진 간 차이 {o['spread']*100:.0f}%p)" if o["spread"] is not None else ")")
        md += f" · 허용 범위 {CFG['target_low']*100:.0f}~{CFG['target_high']*100:.0f}%\n"
    if o.get("next_density"):
        md += f"- 다음 파종 밀도 제안: **{o['next_density']:,.0f} cells/cm²**\n"
    md += "".join(f"- {n}\n" for n in o["notes"])
    return md, rows, gallery


def run_sim(density, method, obs_day, obs_conf):
    density = float(density or 0)
    if density <= 0:
        return "파종 밀도를 넣어 주세요.", None
    anchor = None
    if obs_day and obs_conf:
        anchor = {"day": float(obs_day), "conf": float(obs_conf) / 100, "density": density}
    cyc = int(CFG["cycle_" + METHODS[method]])
    lo, hi = CFG["target_low"], CFG["target_high"]
    days = np.arange(G.MIN_DAY, max(cyc + 3, 10) + 0.01, 0.25)
    fig, ax = plt.subplots(figsize=(7, 3.6), dpi=110)
    ys = np.array([[G.confluency(t, density, g, anchor) * 100 for t in days] for g in G.G_RANGE])
    ax.fill_between(days, ys.min(0), ys.max(0), alpha=0.25, color="#3b6fb6", label=L["band"])
    ax.plot(days, ys[1], color="#3b6fb6", label=L["mid"])
    ax.axhspan(lo * 100, hi * 100, color="#4caf50", alpha=0.15, label=L["ok"])
    ax.axvline(cyc, color="#888", ls="--", lw=1, label=f"{L['cyc']}{cyc}")
    if anchor:
        ax.plot([anchor["day"]], [anchor["conf"] * 100], "o", color="#d9534f", label=L["obs"])
    ax.set_xlabel(L["x"])
    ax.set_ylabel(L["y"])
    ax.set_ylim(0, 100)
    ax.legend(fontsize=8, loc="upper left")
    fig.tight_layout()
    w = G.passage_window(density, lo, hi, anchor)
    v = sorted(G.confluency(cyc, density, g, anchor) for g in G.G_RANGE)
    dl, dm, dh = G.density_for_day(cyc, (lo + hi) / 2, anchor)
    md = (f"- D{cyc} 예측 면적 비율: **{v[0]*100:.0f}~{v[2]*100:.0f}%**\n"
          f"- 허용 범위 진입 예측: **D{w['enter'][0]:.1f} ~ D{w['enter'][2]:.1f}** (중간 D{w['enter'][1]:.1f})\n"
          f"- D{cyc}에 허용 범위 중앙에 맞추려면 파종 밀도 약 **{dm:,.0f} cells/cm²** ({dl:,.0f}~{dh:,.0f})\n")
    if not anchor and not G.in_range(density):
        md += (f"- ⚠️ 이 밀도는 모델을 만든 밀도({G.REF['density']:,.0f} cells/cm²)의 0.4~3배 밖입니다. **예측을 믿기 어렵습니다.** "
               "D2~D3 사진의 면적 비율을 '관찰값'에 넣어 이 plate에 맞춰 주세요.\n")
    md += "- 기준점: " + ("입력한 관찰값" if anchor else f"1×10³ cells/cm², D7에 39% (클론 14개의 계대일 사진)") + "\n"
    return md, fig


ADJUST = {"배양 일수 고정 → 파종 밀도 조절": "density", "파종 밀도 고정 → 배양 일수 조절": "days", "조절 안 함 (입력값 그대로)": None}


def run_plan(start, method, density, area_name, area_custom, adjust, target):
    try:
        s = dt.date.fromisoformat(str(start).strip())
    except ValueError:
        return "seeding 날짜를 YYYY-MM-DD 형식으로 넣어 주세요.", None
    area = float(area_custom) if area_custom else S.AREAS[area_name]
    tg = min(max(float(target or 75) / 100, 0.05), 0.95)
    rows, sm = S.plan(s, METHODS[method], float(density), area, CFG, adjust=ADJUST[adjust], target=tg)
    table = [[f"D{r['day']}", str(r["date"]), r["action"], " → ".join(r["steps"]),
              (f"{r['pred'][0]*100:.0f}~{r['pred'][1]*100:.0f}%" if r["pred"] else "-"), r["note"]] for r in rows]
    md = f"## 계대일 D{sm['cycle']} ({rows[-1]['date']}) · 파종 밀도 {sm['density']:,.0f} cells/cm² (세포 {sm['density']*area:,.0f}개)\n"
    md += f"- 계대일 예측 면적 비율 **{sm['at_cycle'][0]*100:.0f}~{sm['at_cycle'][1]*100:.0f}%** (목표 {tg*100:.0f}%)\n"
    if sm["adjust"] == "density":
        md += (f"- 배양 일수를 D{sm['cycle']}로 두고 파종 밀도를 {sm['input_density']:,.0f} → **{sm['density']:,.0f} cells/cm²**로 조절 "
               f"(성장률 범위에 따라 {sm['density_range'][0]:,.0f}~{sm['density_range'][1]:,.0f})\n")
    elif sm["adjust"] == "days" and sm["capped"]:
        md += (f"- ⚠️ 이 파종 밀도로 목표에 도달하려면 D{sm['wanted_day']}까지 키워야 합니다. 배양 일수 상한(D{sm['cycle']})을 넘으므로 **일수 조절로는 목표에 맞출 수 없습니다** "
               "(오래 키우면 비특이적 분화).\n"
               f"- D{sm['cycle']}에 계대하고, 다음 passage는 원래 주기(D{sm['input_cycle']})에 맞춰 파종 밀도를 약 **{sm['density_for_std'][1]:,.0f} cells/cm²**로 올리세요.\n")
    elif sm["adjust"] == "days":
        md += (f"- 파종 밀도를 그대로 두고 계대일을 D{sm['input_cycle']} → **D{sm['cycle']}**로 조절 "
               f"(성장률 범위에 따라 D{sm['day_range'][0]:.1f}~D{sm['day_range'][1]:.1f})\n")
    if tg >= CFG["target_high"]:
        md += f"- 목표가 허용 범위 상한({CFG['target_high']*100:.0f}%)과 같거나 높습니다. 성장이 예측보다 조금만 빨라도 과밀 경고가 납니다. 계대 이틀 전부터 사진으로 확인하세요.\n"
    if not sm["reliable"]:
        md += (f"- ⚠️ 파종 밀도 {sm['density']:,.0f}는 모델을 만든 밀도({G.REF['density']:,.0f} cells/cm²)의 0.4~3배 밖입니다. **예측을 믿기 어렵습니다.** "
               "D2~D3 사진의 면적 비율을 탭 ②의 관찰값에 넣어 다시 맞추세요.\n")
    elif sm["adjust"] == "density":
        md += "- 밀도 환산은 8배 차이까지 D3 실측과 맞는 것을 확인했지만, 계대일 구간에서는 검증하지 못했습니다. 첫 회는 결과를 보고 다시 조정하세요.\n"
    if sm["clump_note"]:
        md += "- clump culture의 유지 배양 사진은 분석에 없었습니다. 예측은 single cell culture 자료로 만든 모델을 빌려 쓴 값이라 참고용입니다.\n"
    md += "- 이 일정은 예측입니다. 계대일 전 사진으로 확인하고 하루 단위로 조정하세요.\n"
    return md, table


with gr.Blocks(title="iPSC 배양 보조") as demo:
    gr.Markdown("# 🧫 iPSC 배양 보조 도구\n계대는 정해진 주기에 하고, 사진으로 **계대일의 면적 비율이 허용 범위인지** 점검해 **다음 파종 밀도**를 제안합니다.")
    with gr.Tab("① 계대일 점검"):
        with gr.Row():
            with gr.Column(scale=1):
                files = gr.File(label="같은 plate의 4X 사진 (여러 장)", file_count="multiple", file_types=[".jpg", ".jpeg", ".png", ".tif", ".tiff"], type="filepath")
                seeded = gr.Number(label="이번 passage의 파종 밀도 (cells/cm²)", value=1000)
                method = gr.Radio(list(METHODS), value="single cell culture", label="배양 방식")
                day = gr.Number(label="seeding 후 일차 — 비우면 계대일로 봄", value=None)
                btn = gr.Button("점검", variant="primary")
            with gr.Column(scale=2):
                out = gr.Markdown()
                tab = gr.Dataframe(headers=["사진", "배율", "면적 비율", "비고"], wrap=True)
        gal = gr.Gallery(label="측정한 영역(노란 선 안쪽이 콜로니)", columns=4, height=320)
        btn.click(run_check, [files, seeded, method, day], [out, tab, gal])
        gr.Markdown("⚠️ 같은 plate에서도 사진마다 면적 비율이 12%p쯤 차이 납니다. 4장 이상을 고르게 찍어 주세요. 배율은 사진의 스케일 바로 자동 판별합니다. "
                    "파종 밀도 제안은 '밀도가 달라도 콜로니 성장은 같다'는 가정에서 나온 계산이며 실험으로 검증되지 않았습니다.")
    with gr.Tab("② 성장 예측"):
        with gr.Row():
            with gr.Column(scale=1):
                sd = gr.Number(label="파종 밀도 (cells/cm²)", value=1000)
                sm = gr.Radio(list(METHODS), value="single cell culture", label="배양 방식")
                od = gr.Number(label="관찰값: 일차 (선택)", value=None)
                oc = gr.Number(label="관찰값: 그날 면적 비율 % (선택)", value=None)
                sb = gr.Button("예측", variant="primary")
                so = gr.Markdown()
            with gr.Column(scale=2):
                sp = gr.Plot()
        sb.click(run_sim, [sd, sm, od, oc], [so, sp])
        gr.Markdown("⚠️ 한 파종 밀도(1×10³ cells/cm²)의 자료로 만든 모델입니다. 성장률을 한 값으로 정할 근거가 없어 범위로 보여 줍니다. "
                    "다른 밀도에서는 D2~D3의 실제 면적 비율을 관찰값으로 넣어야 쓸 만한 예측이 됩니다.")
    with gr.Tab("③ 배양 일정표"):
        with gr.Row():
            ps = gr.Textbox(label="seeding 날짜 (YYYY-MM-DD)", value=str(dt.date.today()))
            pm = gr.Radio(list(METHODS), value="single cell culture", label="배양 방식")
            pd_ = gr.Number(label="파종 밀도 (cells/cm²)", value=1000)
            pa = gr.Dropdown(list(S.AREAS), value="100 mm", label="배양 용기")
            pc = gr.Number(label="면적 직접 입력 (cm², 선택)", value=None)
        with gr.Row():
            pj = gr.Radio(list(ADJUST), value="배양 일수 고정 → 파종 밀도 조절", label="계대일 면적 비율을 목표에 맞추는 방법")
            pg = gr.Number(label="계대일 목표 면적 비율 (%)", value=round(CFG.get("plan_target", 0.75) * 100))
        pb = gr.Button("일정표 만들기", variant="primary")
        po = gr.Markdown()
        pt = gr.Dataframe(headers=["일차", "날짜", "할 일", "단계", "예측 면적", "비고"], wrap=True)
        pb.click(run_plan, [ps, pm, pd_, pa, pc, pj, pg], [po, pt])
        gr.Markdown("처리 시간·부피·농도는 기관 SOP를 따르도록 비워 두었습니다. 허용 범위와 계대 주기는 `settings.json`에서 바꿉니다.")
    gr.Markdown("연구용 데모입니다. 모든 계산은 이 컴퓨터 안에서만 이뤄집니다.")

if __name__ == "__main__":
    demo.launch(server_name="127.0.0.1", server_port=7860)
