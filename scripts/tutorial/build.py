"""Assemble the tutorial: per chapter a title card + the recorded app with header and captions, then one MP4
with the narration and chapter markers. Usage: python3 build.py [--only N ...]  (rebuilds those chapters, then joins)"""
import json, os, re, subprocess, sys
import numpy as np, soundfile as sf
from PIL import Image, ImageDraw, ImageFont
from script import CHAPTERS

OW, OH, FPS = 1080, 1920, 30
APP_W, APP_H, APP_X, APP_Y = 780, 1480, 150, 178
CAP_Y = 1680
GREEN, LIME, CARD = (0, 42, 0), (166, 206, 56), (11, 58, 11)
CARD_S = 2.2
SR = 24000
FONT = "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf"
FONTB = "/usr/share/fonts/opentype/inter/Inter-Bold.otf"
ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", str(FPS)]
os.makedirs("build", exist_ok=True)
from dur import DUR
N = len(CHAPTERS)


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.exit("ffmpeg failed: " + r.stderr[-1500:])


def font(path, size):
    return ImageFont.truetype(path, size)


def frame_png(ci):
    """Background with header and a rounded window where the app shows through."""
    im = Image.new("RGBA", (OW, OH), GREEN + (255,))
    d = ImageDraw.Draw(im)
    d.text((70, 52), f"{ci + 1} / {N}", font=font(FONTB, 34), fill=LIME)
    d.text((70, 96), CHAPTERS[ci]["title"], font=font(FONTB, 50), fill="white")
    d.text((OW - 70, 58), "Fabric Database · Guide", font=font(FONT, 26), fill=(170, 200, 160), anchor="ra")
    # progress dots
    for i in range(N):
        x = OW - 70 - (N - 1 - i) * 26
        d.ellipse((x - 7, 118 - 7, x + 7, 118 + 7), fill=LIME if i == ci else (60, 100, 55))
    mask = Image.new("L", (APP_W, APP_H), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, APP_W - 1, APP_H - 1), 34, fill=255)
    hole = Image.new("RGBA", (APP_W, APP_H), (0, 0, 0, 0))
    im.paste(hole, (APP_X, APP_Y), mask)
    d.rounded_rectangle((APP_X - 4, APP_Y - 4, APP_X + APP_W + 3, APP_Y + APP_H + 3), 38, outline=LIME, width=4)
    p = f"build/frame_{ci:02d}.png"; im.save(p); return p


def card_png(ci):
    im = Image.new("RGB", (OW, OH), GREEN)
    d = ImageDraw.Draw(im)
    if ci == 0:
        logo = Image.open("/home/claude/fm-src/dist-demo/icon-512.png").convert("RGBA").resize((220, 220))
        im.paste(logo, ((OW - 220) // 2, 520), logo)
        d.text((OW / 2, 820), "Fabric Database", font=font(FONTB, 76), fill="white", anchor="mm")
        d.text((OW / 2, 905), "Video guide", font=font(FONT, 44), fill=LIME, anchor="mm")
        d.text((OW / 2, 1080), f"Chapter 1 · {CHAPTERS[0]['title']}", font=font(FONT, 40), fill=(200, 220, 190), anchor="mm")
    else:
        d.text((OW / 2, 840), f"Chapter {ci + 1}", font=font(FONT, 44), fill=LIME, anchor="mm")
        d.text((OW / 2, 930), CHAPTERS[ci]["title"], font=font(FONTB, 74), fill="white", anchor="mm")
    p = f"build/card_{ci:02d}.png"; im.save(p); return p


def chunks(text, limit=80):
    sents = re.split(r"(?<=[.?!])\s+", text.strip())
    out, cur = [], ""
    for s in sents:
        for part in ([s] if len(s) <= limit else re.split(r"(?<=[,:])\s+", s)):
            if cur and len(cur) + 1 + len(part) > limit:
                out.append(cur); cur = part
            else:
                cur = (cur + " " + part).strip()
    if cur:
        out.append(cur)
    return out


def two_lines(text, width=40):
    """Break a cue into two balanced lines when it is long, so it never runs off a phone screen."""
    if len(text) <= width:
        return text
    words = text.split(" ")
    best = None
    for i in range(1, len(words)):
        a, b = " ".join(words[:i]), " ".join(words[i:])
        score = max(len(a), len(b))
        if best is None or score < best[0]:
            best = (score, a, b)
    return f"{best[1]}\n{best[2]}"


def ass_time(t):
    t = max(0, t); h = int(t // 3600); m = int(t % 3600 // 60); s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def chapter(ci):
    rec = json.load(open(f"rec/{ci:02d}/steps.json"))
    frames = json.load(open(f"rec/{ci:02d}/frames.json"))
    t0, t1 = rec["start"], rec["end"]
    # app video from screencast frames (variable timing -> 30 fps)
    before = [f for f in frames if f[1] <= t0]
    seq = ([[before[-1][0], t0]] if before else []) + [f for f in frames if t0 < f[1] < t1]
    if not seq:
        seq = [[frames[0][0], t0]]
    lst = f"build/app_{ci:02d}.txt"
    with open(lst, "w") as fh:
        for i, (fn, t) in enumerate(seq):
            nxt = seq[i + 1][1] if i + 1 < len(seq) else t1
            fh.write(f"file '{os.path.abspath(fn)}'\nduration {max(nxt - (t if i else t0), 0.001):.4f}\n")
        fh.write(f"file '{os.path.abspath(seq[-1][0])}'\n")
    length = t1 - t0
    # captions (local time = after the card)
    ass = f"build/cap_{ci:02d}.ass"
    cues = []
    with open(ass, "w") as fh:
        fh.write(f"[Script Info]\nScriptType: v4.00+\nPlayResX: {OW}\nPlayResY: {OH}\n\n[V4+ Styles]\n"
                 "Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Alignment, MarginL, MarginR, MarginV, BorderStyle, Outline, Shadow\n"
                 "Style: C,Inter SemiBold,44,&H00FFFFFF,&H00002A00,&H00002A00,0,8,80,80,"
                 f"{CAP_Y},1,0,0\n\n[Events]\nFormat: Layer, Start, End, Style, Text\n")
        for si, (cap, _) in enumerate(CHAPTERS[ci]["steps"]):
            st = rec["steps"][si]; a = st["t"] - t0 + 0.15; dur = st["dur"]
            parts = chunks(cap); total = sum(len(p) for p in parts); t = a
            for k, p in enumerate(parts):
                dt = dur * len(p) / total
                end = t + dt if k < len(parts) - 1 else max(t + dt, (rec["steps"][si + 1]["t"] - t0 if si + 1 < len(rec["steps"]) else length) - 0.05)
                fh.write(f"Dialogue: 0,{ass_time(CARD_S + t)},{ass_time(CARD_S + end)},C,{p}\n")
                cues.append([CARD_S + t, CARD_S + end, p])
                t += dt
    json.dump(cues, open(f"build/cues_{ci:02d}.json", "w"))
    fr, cd = frame_png(ci), card_png(ci)
    tmp = f"build/ch_{ci:02d}.tmp.mp4"
    flt = (f"[0:v]fps={FPS},scale={APP_W}:{APP_H},setsar=1,format=yuv420p[app];"
           f"color=c=0x002A00:s={OW}x{OH}:r={FPS}:d={length:.3f}[base];[base][app]overlay={APP_X}:{APP_Y}:shortest=1[b1];[b1][1:v]overlay=0:0[body];"
           f"[2:v]loop=-1:1,trim=duration={CARD_S},fps={FPS},format=yuv420p,fade=t=in:st=0:d=0.35,fade=t=out:st={CARD_S - 0.35}:d=0.35,setsar=1[card];"
           f"[card][body]concat=n=2:v=1:a=0[out]")
    run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", lst, "-i", fr, "-framerate", str(FPS), "-i", cd,
         "-filter_complex", flt, "-map", "[out]", "-t", f"{CARD_S + length:.3f}", *ENC, tmp])
    os.replace(tmp, f"build/ch_{ci:02d}.mp4")
    # audio for this chapter
    au = np.zeros(int((CARD_S + length + 0.5) * SR), dtype=np.float32)
    for si in range(len(CHAPTERS[ci]["steps"])):
        a, sr = sf.read(DUR[f"{ci}_{si}"]["file"], dtype="float32")
        assert sr == SR
        o = int((CARD_S + rec["steps"][si]["t"] - t0 + 0.15) * SR)
        au[o:o + len(a)] += a[: max(0, len(au) - o)]
    sf.write(f"build/ch_{ci:02d}.wav", au[: int((CARD_S + length) * SR)], SR)
    return CARD_S + length


def probe(p):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p]))


def main():
    only = [int(x) for x in sys.argv[2:]] if len(sys.argv) > 1 and sys.argv[1] == "--only" else range(N)
    for ci in only:
        print("chapter", ci, round(chapter(ci), 1), "s", flush=True)
    starts, t, audio = [], 0.0, []
    with open("build/list.txt", "w") as fh:
        for ci in range(N):
            p = f"build/ch_{ci:02d}.mp4"
            if not os.path.exists(p):
                continue
            d = probe(p)
            starts.append((t, d)); fh.write(f"file '{os.path.abspath(p)}'\n")
            a, _ = sf.read(f"build/ch_{ci:02d}.wav", dtype="float32")
            a = np.concatenate([a, np.zeros(max(0, int(d * SR) - len(a)), np.float32)])[: int(round(d * SR))]
            audio.append(a); t += d
    sf.write("build/all.wav", np.concatenate(audio), SR)
    with open("build/chapters.txt", "w") as fh:
        fh.write(";FFMETADATA1\ntitle=Fabric Database · Video guide\n")
        for ci, (s, d) in zip([c for c in range(N) if os.path.exists(f"build/ch_{c:02d}.mp4")], starts):
            fh.write(f"[CHAPTER]\nTIMEBASE=1/1000\nSTART={int(s * 1000)}\nEND={int((s + d) * 1000)}\ntitle={CHAPTERS[ci]['title']}\n")
    out = "build/tutorial.tmp.mp4"
    run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", "build/list.txt", "-i", "build/all.wav", "-i", "build/chapters.txt",
         "-map", "0:v", "-map", "1:a", "-map_metadata", "2", "-map_chapters", "2", "-c:v", "copy", "-c:a", "aac", "-b:a", "96k",
         "-movflags", "+faststart", out])
    os.replace(out, "build/tutorial.mp4")
    # subtitles as a WebVTT track (1.45.0: switchable in the player), placed in the caption band under the app
    def vt(x):
        x = max(0, x); return f"{int(x // 3600):02d}:{int(x % 3600 // 60):02d}:{x % 60:06.3f}"
    present = [c for c in range(N) if os.path.exists(f"build/ch_{c:02d}.mp4")]
    with open("build/guide.vtt", "w") as fh:
        fh.write("WEBVTT\n\n")
        k = 0
        for ci, (s0, d) in zip(present, starts):
            for a, b, text in json.load(open(f"build/cues_{ci:02d}.json")):
                k += 1
                fh.write(f"{k}\n{vt(s0 + a)} --> {vt(s0 + min(b, d - 0.05))} position:50% align:center size:90%\n{two_lines(text)}\n\n")
    stamps = [{"t": round(s, 1), "title": CHAPTERS[ci]["title"]} for ci, (s, d) in zip([c for c in range(N) if os.path.exists(f"build/ch_{c:02d}.mp4")], starts)]
    json.dump(stamps, open("build/chapters.json", "w"), indent=1)
    for s in stamps:
        print(f"{int(s['t'] // 60):02d}:{int(s['t'] % 60):02d}  {s['title']}")
    print("total", round(t, 1), "s", os.path.getsize("build/tutorial.mp4") // 1024, "KB")


if __name__ == "__main__":
    main()
