"""Films each chapter of script.py from the demo build, as stills on a clock of its own (nothing is timed live).
Usage: python3 record.py [chapter numbers, 1 to 12]     (run tts.py first: the steps last as long as their voice)
Writes rec/NN/*.jpg and rec/NN/line.json: stills [[t, file, cut]], effects (tap, glow, zoom) and the start of each step.
"""
import asyncio, importlib.util, json, os, pathlib, re, sys

from playwright.async_api import async_playwright

from script import CHAPTERS

ROOT = pathlib.Path(__file__).resolve().parents[2]
URL = (ROOT / "dist-demo" / "index.html").as_uri()
spec = importlib.util.spec_from_file_location("gs", ROOT / "scripts" / "guide-shots.py")
gs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gs)
VIDEO_ID = re.search(r"VIDEO_ID = '([^']+)'", (ROOT / "src/guide/video.js").read_text()).group(1)
DUR = json.load(open("audio/durations.json"))
W, H, SCALE = 390, 680, 3  # css pixels; the picture is 1170 x 2040
GAP = 0.45  # silence after each spoken line

SCROLLER = """() => { const d = [...document.querySelectorAll('[role=dialog]')].pop();
  return (d && (d.querySelector('.sheet-body') || d)) || document.querySelector('.main > .body'); }"""


class Film:
    def __init__(self, page, out):
        self.p, self.out, self.t, self.n = page, out, 0.0, 0
        self.stills, self.fx, self.log = [], [], []

    async def snap(self, cut=False, settle=60):
        await self.p.wait_for_timeout(settle)
        name = f"{self.n:05d}.jpg"
        await self.p.screenshot(path=f"{self.out}/{name}", type="jpeg", quality=93)
        self.stills.append([round(self.t, 3), name, cut])
        self.n += 1

    def loc(self, target):
        kind, _, rest = target.partition(":")
        m = re.search(r" >> nth=(-?\d+)$", rest)
        nth = int(m.group(1)) if m else None
        rest = rest[: m.start()] if m else rest
        p = self.p
        if kind == "text":
            l = p.get_by_text(re.compile(rest[1:-1])) if rest.startswith("/") else p.get_by_text(rest, exact=True)
        elif kind == "label":
            l = p.get_by_label(rest, exact=True)
        elif kind == "textbox":
            l = p.get_by_role("textbox", name=rest, exact=True)
        elif kind == "button":
            l = p.get_by_role("button", name=rest, exact=True)
        else:
            l = p.locator(rest)
        return l.nth(nth) if nth is not None else l.first

    async def ease(self, to, secs=0.8):
        """Scroll the screen (or the pop-up on top) to a place, one still per film frame."""
        a, m = await self.p.evaluate(f"() => {{ const b = ({SCROLLER})(); return [b.scrollTop, b.scrollHeight - b.clientHeight]; }}")
        to = max(0, min(m, to))
        if abs(to - a) < 3:
            return
        n = max(8, int(min(secs, 0.35 + abs(to - a) / 900) * 30))
        for i in range(1, n + 1):
            k = i / n
            e = 2 * k * k if k < 0.5 else 1 - (-2 * k + 2) ** 2 / 2
            await self.p.evaluate(f"([y]) => {{ ({SCROLLER})().scrollTop = y; }}", [a + (to - a) * e])
            self.t += 1 / 30
            await self.snap(settle=0)

    async def view(self, l, top=None):
        """Bring an element into the part of the screen that is free. top: how far under the bar it should sit."""
        await l.wait_for(state="attached", timeout=4000)
        await l.evaluate("(e) => { const c = e.closest('.chips, .tw'); if (c) { const r = e.getBoundingClientRect(), k = c.getBoundingClientRect(); if (r.right > k.right - 8 || r.left < k.left + 8) c.scrollLeft += r.left - k.left - 60; } }")
        r = await l.evaluate(f"""(e) => {{ const b = ({SCROLLER})(); if (!b.contains(e)) return null; const r = e.getBoundingClientRect(), k = b.getBoundingClientRect();
          const s = b.querySelector(':scope > .ptabs'); return [r.top - k.top, r.height, k.height, b.scrollTop, s && !s.contains(e) ? 54 : 0]; }}""")
        if r is None:
            return
        y, h, box, now, stick = r
        if top is not None:
            await self.ease(now + y - top - stick)
        elif y < 8 + stick or y + h > box - 12:
            await self.ease(now + y - min(150, max(20, (box - h) / 2)))

    async def rect(self, l):
        r = await l.bounding_box()
        if r is None:
            raise RuntimeError("not on screen")
        return [r["x"], r["y"], r["width"], r["height"]]

    async def tap(self, target, after=0.75):
        l = self.loc(target)
        await self.view(l)
        x, y, w, h = await self.rect(l)
        self.fx.append({"kind": "tap", "t": round(self.t + 0.05, 3), "x": x + w / 2, "y": y + h / 2})
        self.t += 0.33
        await l.click(timeout=4000)
        await self.snap(cut=True, settle=330)
        self.t += after - 0.33

    async def act(self, a):
        k = a[0]
        if k == "goto":
            await self.p.evaluate("([h]) => { location.hash = h; }", [a[1]])
            await self.p.wait_for_timeout(250)
            ask = self.p.locator("[role=dialog] .danger-fill, [role=dialog] .confirm-btns .btn").first
            if await ask.count():  # unsaved edits in a form that was only a demonstration
                await ask.click()
                await self.p.wait_for_timeout(250)
                await self.p.evaluate("([h]) => { location.hash = h; }", [a[1]])
            await self.p.evaluate("() => { const b = document.querySelector('.main > .body'); if (b) b.scrollTop = 0; }")
            await self.snap(cut=True, settle=300)
            self.t += 0.3
        elif k == "wait":
            self.t += a[1]
        elif k == "tap":
            await self.tap(a[1])
        elif k == "chips":
            await self.p.evaluate("([x]) => { document.querySelector('.chips').scrollLeft = x; }", [a[1]])
            await self.snap()
        elif k == "scroll":
            if isinstance(a[1], str):
                await self.view(self.loc(a[1]), top=10)
            else:
                now = await self.p.evaluate(f"() => ({SCROLLER})().scrollTop")
                await self.ease(now + a[1])
        elif k in ("glow", "zoom"):
            l = self.loc(a[1])
            await self.view(l)
            secs = a[2] if len(a) > 2 else 1.5
            rect = await self.rect(l)
            if rect[2] > 280:  # as wide as the screen: nothing to bring closer, so outline it
                k = "glow"
            self.fx.append({"kind": k, "t": round(self.t, 3), "dur": secs, "rect": rect})
            self.t += secs
        elif k == "type":
            l = self.loc(a[1] if a[1].startswith("textbox:") else f"textbox:{a[1]}")
            if not await l.count():
                l = self.loc(f"label:{a[1]}")
            await self.view(l)
            x, y, w, h = await self.rect(l)
            self.fx.append({"kind": "tap", "t": round(self.t + 0.05, 3), "x": x + min(w / 2, 60), "y": y + h / 2})
            self.t += 0.35
            await l.click()
            await l.fill("")
            for c in a[2]:
                await l.press_sequentially(c)
                self.t += 0.1
                await self.snap(settle=20)
            self.t += 0.25
        elif k == "clear":
            await self.loc(f"label:{a[1]}").fill("")
            await self.snap(cut=True, settle=150)
            self.t += 0.3
        elif k == "done":
            await self.p.evaluate("document.activeElement && document.activeElement.blur()")
            await self.snap(cut=True, settle=200)
            self.t += 0.2
        elif k == "set":
            l = self.loc(f"label:{a[1]}")
            await self.view(l)
            x, y, w, h = await self.rect(l)
            self.fx.append({"kind": "tap", "t": round(self.t + 0.05, 3), "x": x + w / 2, "y": y + h / 2})
            self.t += 0.33
            await l.select_option(a[2])
            await self.snap(cut=True, settle=250)
            self.t += 0.5
        elif k == "back":
            await self.p.go_back()
            await self.snap(cut=True, settle=300)
            self.t += 0.5
        elif k == "send":
            box = self.loc("label:Message")
            await box.click()
            for i in range(0, len(a[1]), 2):
                await box.press_sequentially(a[1][i:i + 2])
                self.t += 0.09
                await self.snap(settle=10)
            await self.tap("button:Send", after=0.5)
            await self.p.wait_for_timeout(1500)
            self.t += 0.5
            await self.snap(cut=True, settle=200)
        else:
            raise ValueError(k)


async def record(ci):
    ch, out = CHAPTERS[ci], f"rec/{ci:02d}"
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        os.remove(f"{out}/{f}")
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--lang=en-IN"], env={**os.environ, "LANGUAGE": "en_IN", "LANG": "en_IN.UTF-8"})  # dates as 25/12/2026
        c = await b.new_context(viewport={"width": W, "height": H}, device_scale_factor=SCALE, is_mobile=True, color_scheme="light", locale="en-IN", timezone_id="Asia/Kolkata")
        # no keyboard in the film, so the screens keep their normal layout while a box is typed in
        await c.add_init_script("const m = window.matchMedia.bind(window); window.matchMedia = (q) => (/pointer: coarse/.test(q) ? { matches: false, addEventListener() {}, removeEventListener() {} } : m(q));")
        page = await c.new_page()
        await page.goto(URL + "#/fabrics")
        await page.wait_for_selector(".frow", timeout=20000)
        await page.evaluate(gs.SETUP, [gs.PLANNER, None, VIDEO_ID])
        first = ch["steps"][0][1][0]
        await page.goto(URL + first[1])
        await page.reload()
        if ci:  # the strip about demo data is for the first chapter only; the real app has none
            await page.add_style_tag(content=".banner { display: none }")
        await page.wait_for_timeout(500)
        f = Film(page, out)
        await f.snap()
        starts = []
        for si, (line, actions) in enumerate(ch["steps"]):
            t0, dur = f.t, DUR[f"{ci}_{si}"]["dur"]
            starts.append(round(t0, 3))
            for a in actions:
                if si == 0 and a is first:
                    continue
                try:
                    await f.act(a)
                except Exception as e:  # noqa: BLE001 - listed at the end; fix the target in script.py and film again
                    f.log.append(f"step {si + 1} {a}: {type(e).__name__} {str(e)[:140]}")
            over = f.t - t0 - dur - GAP
            if over > 1.2:
                f.log.append(f"step {si + 1}: actions run {over:.1f} s past the voice")
            f.t = max(f.t, t0 + dur + GAP)
        f.t += 0.4
        await b.close()
    json.dump({"length": round(f.t, 3), "starts": starts, "stills": f.stills, "fx": f.fx, "log": f.log}, open(f"{out}/line.json", "w"))
    print(ci + 1, ch["title"], f"{f.t:.1f} s,", len(f.stills), "stills", *(["| CHECK:"] + f.log if f.log else []), sep=" " if not f.log else "\n   ", flush=True)


if __name__ == "__main__":
    for i in [int(x) - 1 for x in sys.argv[1:]] or range(len(CHAPTERS)):
        asyncio.run(record(i))
