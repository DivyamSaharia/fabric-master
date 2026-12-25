"""Puts the film together: title cards, the app, tap rings, outlines and zooms, voice, subtitles and chapter marks.
Usage: python3 build.py                 whole video, encoded once -> build/tutorial.mp4, guide.vtt, chapters.json, poster.webp
       python3 build.py --stills 3 12.5  only these moments (seconds of the whole video), as build/still_*.jpg, to check
"""
import bisect, json, os, pathlib, re, subprocess, sys

import cv2
import numpy as np
import soundfile as sf
from PIL import Image, ImageDraw, ImageFont

from script import CHAPTERS

ROOT = pathlib.Path(__file__).resolve().parents[2]
OW, OH, FPS, SR = 1080, 1920, 30, 24000
CSS_W, CSS_H = 390, 680
AW, AH, AX, AY = 1032, 1799, 24, 116  # the app fills 95% of the width
CARD = 2.0
GREEN, LIME, INK = (0, 42, 0), (166, 206, 56), (190, 212, 180)
SEMI, BOLD = (ImageFont.truetype(f"/usr/share/fonts/opentype/inter/Inter-{w}.otf", 10).path for w in ("SemiBold", "Bold"))
N = len(CHAPTERS)
DUR = json.load(open("audio/durations.json"))
os.makedirs("build", exist_ok=True)
font = lambda path, size: ImageFont.truetype(path, size)
ease = lambda k: 2 * k * k if k < 0.5 else 1 - (-2 * k + 2) ** 2 / 2
K = AW / CSS_W


def frame_picture(ci):
    im = Image.new("RGB", (OW, OH), GREEN)
    d = ImageDraw.Draw(im)
    d.text((40, 58), f"{ci + 1}", font=font(BOLD, 40), fill=LIME, anchor="lm")
    d.text((40 + 26 * len(str(ci + 1)) + 18, 58), CHAPTERS[ci]["title"], font=font(BOLD, 40), fill="white", anchor="lm")
    for i in range(N):
        x = OW - 44 - (N - 1 - i) * 24
        d.ellipse((x - 6, 52, x + 6, 64), fill=LIME if i == ci else (62, 102, 58))
    return np.array(im)


def card_picture(ci):
    im = Image.new("RGB", (OW, OH), GREEN)
    d = ImageDraw.Draw(im)
    if ci == 0:
        logo = Image.open(ROOT / "dist-demo" / "icon-512.png").convert("RGBA").resize((240, 240))
        im.paste(logo, ((OW - 240) // 2, 560), logo)
        d.text((OW / 2, 900), "Fabric Database", font=font(BOLD, 88), fill="white", anchor="mm")
        d.text((OW / 2, 1000), "Video guide", font=font(SEMI, 52), fill=LIME, anchor="mm")
    else:
        d.text((OW / 2, 850), f"Chapter {ci + 1}", font=font(SEMI, 50), fill=LIME, anchor="mm")
        lines, cur = [], ""
        for w in CHAPTERS[ci]["title"].split():
            if cur and d.textlength(f"{cur} {w}", font=font(BOLD, 84)) > OW - 120:
                lines.append(cur)
                cur = w
            else:
                cur = f"{cur} {w}".strip()
        for i, l in enumerate([*lines, cur]):
            d.text((OW / 2, 960 + i * 102), l, font=font(BOLD, 84), fill="white", anchor="mm")
    return np.array(im)


class Chapter:
    def __init__(self, ci):
        self.ci, self.dir = ci, f"rec/{ci:02d}"
        self.rec = json.load(open(f"{self.dir}/line.json"))
        self.times = [s[0] for s in self.rec["stills"]]
        self.base, self.card = frame_picture(ci), card_picture(ci)
        self.length = CARD + self.rec["length"]
        self.cache, self.fit = {}, {}
        r = 30  # rounded corners: the four corner patches of the frame, blended back over the app
        m = Image.new("L", (r * 4, r * 4), 255)
        ImageDraw.Draw(m).pieslice((0, 0, r * 8 - 1, r * 8 - 1), 180, 270, fill=0)
        c = np.array(m.resize((r, r), Image.LANCZOS), np.float32)[..., None] / 255
        self.corners = [(0, 0, c), (0, AW - r, c[:, ::-1]), (AH - r, 0, c[::-1]), (AH - r, AW - r, c[::-1, ::-1])]
        self.last = None

    def still(self, i):
        if i not in self.cache:
            if len(self.cache) > 6:
                self.cache.pop(next(iter(self.cache)))
            self.cache[i] = cv2.cvtColor(cv2.imread(f"{self.dir}/{self.rec['stills'][i][1]}"), cv2.COLOR_BGR2RGB)
        return self.cache[i]

    def crop(self, t):
        """The part of the screen in view: (x, y, width) in css pixels."""
        for z in self.rec["fx"]:
            if z["kind"] != "zoom" or not z["t"] <= t < z["t"] + z["dur"]:
                continue
            x, y, w, h = z["rect"]
            cw = min(CSS_W, max(w + 28, CSS_W / 1.75, (h + 28) * CSS_W / CSS_H))
            ch = cw * CSS_H / CSS_W
            cx = min(max(x + w / 2 - cw / 2, 0), CSS_W - cw)
            cy = min(max(y + h / 2 - ch / 2, 0), CSS_H - ch)
            a = t - z["t"]
            k = ease(min(1, a / 0.5, (z["dur"] - a) / 0.5))
            return cx * k, cy * k, CSS_W + (cw - CSS_W) * k
        return 0, 0, CSS_W

    def app(self, i, view):
        x, y, w = view
        img = self.still(i)
        px = img.shape[1] / CSS_W
        if w > CSS_W - 0.01:
            if i not in self.fit:
                self.fit = {i: cv2.resize(img, (AW, AH), interpolation=cv2.INTER_AREA)}
            return self.fit[i].copy()
        s = AW / (w * px)
        M = np.float32([[s, 0, -x * px * s], [0, s, -y * px * s]])
        return cv2.warpAffine(img, M, (AW, AH), flags=cv2.INTER_LINEAR if s > 0.95 else cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE)

    def frame(self, t):
        if t < CARD:
            k = min(1, t / 0.3 if self.ci else 1, (CARD - t) / 0.3)
            return self.card if k >= 1 else cv2.addWeighted(self.card, k, np.full_like(self.card, GREEN), 1 - k, 0)
        t -= CARD
        i = max(0, bisect.bisect_right(self.times, t) - 1)
        view = self.crop(t)
        fx = [f for f in self.rec["fx"] if f["kind"] != "zoom" and f["t"] <= t < f["t"] + (0.5 if f["kind"] == "tap" else f["dur"])]
        age = t - self.times[i]
        fade = self.rec["stills"][i][2] and i and age < 0.14
        key = (i, view) if not fx and not fade else None
        if key and self.last and self.last[0] == key:
            return self.last[1]
        a = self.app(i, view)
        if fade:
            k = (age + 1 / FPS) / 0.17
            a = cv2.addWeighted(a, k, self.app(i - 1, view), 1 - k, 0)
        s = K * CSS_W / view[2]
        for f in fx:
            q = (t - f["t"]) / (0.5 if f["kind"] == "tap" else f["dur"])
            o = a.copy()
            if f["kind"] == "tap":
                c = (int((f["x"] - view[0]) * s), int((f["y"] - view[1]) * s))
                cv2.circle(o, c, int((20 + 16 * q) * s), LIME, -1, cv2.LINE_AA)
                a = cv2.addWeighted(o, 0.45 * (1 - q), a, 1 - 0.45 * (1 - q), 0)
                o = a.copy()
                cv2.circle(o, c, int((20 + 16 * q) * s), (84, 128, 14), 6, cv2.LINE_AA)
                a = cv2.addWeighted(o, 1 - q, a, q, 0)
            else:
                x, y, w, h = f["rect"]
                p = 5
                x0, y0, x1, y1 = [int(v * s) for v in (max(3, x - p) - view[0], max(3, y - p) - view[1], min(CSS_W - 3, x + w + p) - view[0], min(CSS_H - 3, y + h + p) - view[1])]
                r = 26
                for th, col in ((16, (214, 232, 160)), (8, (124, 176, 24))):
                    for pa, pb in (((x0 + r, y0), (x1 - r, y0)), ((x0 + r, y1), (x1 - r, y1)), ((x0, y0 + r), (x0, y1 - r)), ((x1, y0 + r), (x1, y1 - r))):
                        cv2.line(o, pa, pb, col, th, cv2.LINE_AA)
                    for ctr, ang in (((x0 + r, y0 + r), 180), ((x1 - r, y0 + r), 270), ((x1 - r, y1 - r), 0), ((x0 + r, y1 - r), 90)):
                        cv2.ellipse(o, ctr, (r, r), ang, 0, 90, col, th, cv2.LINE_AA)
                k = min(1, q * f["dur"] / 0.2, (1 - q) * f["dur"] / 0.3)
                a = cv2.addWeighted(o, k, a, 1 - k, 0)
        for y, x, m in self.corners:
            h, w = m.shape[:2]
            a[y:y + h, x:x + w] = (a[y:y + h, x:x + w] * (1 - m) + np.float32(GREEN) * m).astype(np.uint8)
        out = self.base.copy()
        out[AY:AY + AH, AX:AX + AW] = a
        if key:
            self.last = (key, out)
        return out


def cues_of(ch):
    """Subtitles: each spoken line in pieces of one or two short rows, timed by their length."""
    out = []
    for si, (line, _) in enumerate(CHAPTERS[ch.ci]["steps"]):
        a, dur = CARD + ch.rec["starts"][si] + 0.15, DUR[f"{ch.ci}_{si}"]["dur"]
        parts, cur = [], ""
        for s in re.split(r"(?<=[.?!])\s+", line):
            for part in [s] if len(s) <= 78 else re.split(r"(?<=[,:])\s+", s):
                if cur and len(cur) + 1 + len(part) > 78:
                    parts.append(cur)
                    cur = part
                else:
                    cur = f"{cur} {part}".strip()
        parts.append(cur)
        total = sum(map(len, parts))
        for p in parts:
            d = dur * len(p) / total
            out.append([a, a + d, p])
            a += d
        out[-1][1] += 0.3
    return out


def rows(text, width=42):
    if len(text) <= width:
        return text
    w = text.split(" ")
    i = min(range(1, len(w)), key=lambda i: max(len(" ".join(w[:i])), len(" ".join(w[i:]))))
    return " ".join(w[:i]) + "\n" + " ".join(w[i:])


def main():
    chs = [Chapter(i) for i in range(N)]
    starts = [0.0]
    for c in chs:  # whole frames, so sound and picture never drift
        c.frames = round(c.length * FPS)
        starts.append(starts[-1] + c.frames / FPS)
    json.dump({"length": round(starts[-1], 1), "chapters": [{"t": round(s, 1), "title": c["title"], "topics": c["topics"]} for s, c in zip(starts, CHAPTERS)]}, open("build/chapters.json", "w"), indent=1)
    if "--stills" in sys.argv:
        for x in map(float, sys.argv[sys.argv.index("--stills") + 1:]):
            ci = bisect.bisect_right(starts, x) - 1
            cv2.imwrite(f"build/still_{x:06.1f}.jpg", cv2.cvtColor(chs[ci].frame(x - starts[ci]), cv2.COLOR_RGB2BGR))
        print("total", round(starts[-1], 1), "s; chapters at", [round(s, 1) for s in starts[:-1]])
        return
    sound = np.zeros(int(starts[-1] * SR) + SR, np.float32)
    for c, s0 in zip(chs, starts):
        for si, t in enumerate(c.rec["starts"]):
            a, sr = sf.read(DUR[f"{c.ci}_{si}"]["file"], dtype="float32")
            assert sr == SR
            o = int((s0 + CARD + t + 0.15) * SR)
            sound[o:o + len(a)] += a
    sf.write("build/all.wav", sound[: int(starts[-1] * SR)], SR)
    with open("build/chapters.txt", "w") as fh:
        fh.write(";FFMETADATA1\ntitle=Fabric Database, video guide\n")
        for c, s0, s1 in zip(chs, starts, starts[1:]):
            fh.write(f"[CHAPTER]\nTIMEBASE=1/1000\nSTART={int(s0 * 1000)}\nEND={int(s1 * 1000)}\ntitle={CHAPTERS[c.ci]['title']}\n")
    ff = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{OW}x{OH}", "-r", str(FPS), "-i", "-", "-i", "build/all.wav", "-i", "build/chapters.txt",
                           "-map", "0:v", "-map", "1:a", "-map_metadata", "2", "-map_chapters", "2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-g", "60", "-pix_fmt", "yuv420p",
                           "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", "build/tutorial.mp4"], stdin=subprocess.PIPE)
    for c in chs:
        for i in range(c.frames):
            ff.stdin.write(c.frame(i / FPS).data)
        print("chapter", c.ci + 1, round(c.length, 1), "s", flush=True)
    ff.stdin.close()
    if ff.wait():
        sys.exit("ffmpeg failed")
    vt = lambda x: f"{int(x // 3600):02d}:{int(x % 3600 // 60):02d}:{x % 60:06.3f}"
    with open("build/guide.vtt", "w") as fh:
        fh.write("WEBVTT\n\n")
        k = 0
        for c, s0 in zip(chs, starts):
            for a, b, text in cues_of(c):  # at the top: full screen draws them there, clear of the controls and the green bar
                k += 1
                fh.write(f"{k}\n{vt(s0 + a)} --> {vt(min(s0 + b, s0 + c.length - 0.05))} line:0 position:50% align:center size:94%\n{rows(text)}\n\n")
    Image.fromarray(chs[0].card).resize((540, 960), Image.LANCZOS).save("build/poster.webp", "WEBP", quality=82)
    print("total", round(starts[-1], 1), "s", os.path.getsize("build/tutorial.mp4") // 1024, "KB")


if __name__ == "__main__":
    main()
