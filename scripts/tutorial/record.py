"""Record each chapter of the tutorial from the demo build with a CDP screencast.
Usage: python3 record.py [chapter indexes...]   (needs audio/durations.json from tts.py)
Writes rec/NN/frames/*.jpg, rec/NN/frames.json [[file, t]], rec/NN/steps.json [{t, dur}], rec/NN/end.
"""
import asyncio, base64, importlib.util, json, os, re, sys, time
from playwright.async_api import async_playwright
from script import CHAPTERS

URL = "file:///home/claude/fm-src/dist-demo/index.html"
spec = importlib.util.spec_from_file_location("gs", "/home/claude/fm-src/scripts/guide-shots.py")
gs = importlib.util.module_from_spec(spec); spec.loader.exec_module(gs)
from dur import DUR
W, H = 390, 740

SEED = """([plan]) => {
  localStorage.setItem('fm.guideHint.v1', 'true');
  localStorage.setItem('fm.welcome.v1', JSON.stringify('guide-2026-12'));
  localStorage.setItem('fm.planner.v1', JSON.stringify(plan));
  const d = JSON.parse(localStorage.getItem('fm.demo.v1'));
  if (d && d.LoomGroups && !d.LoomGroups.some((g) => g.unit_id === 'u_caj')) {
    d.LoomGroups.push({ id: 'lg_caj', unit_id: 'u_caj', make: 'Chinese', reed_width_cm: 190, shedding: 'Plain', looms: 32 });
    d.LoomGroups.push({ id: 'lg_wj', unit_id: 'u_wj', make: 'Waterjet', reed_width_cm: 190, shedding: 'Plain', looms: 48 });
    localStorage.setItem('fm.demo.v1', JSON.stringify(d));
  }
}"""

# tap ring + glow box, drawn above the app, never catching taps
INIT = """
window.__fx = (kind, x, y, w, h) => {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;';
  if (kind === 'tap') {
    Object.assign(d.style, {left: (x-22)+'px', top: (y-22)+'px', width:'44px', height:'44px', borderRadius:'50%',
      background:'rgba(166,206,56,.45)', border:'3px solid #6f9a12', transition:'transform .45s ease-out, opacity .45s ease-out'});
    document.documentElement.appendChild(d);
    requestAnimationFrame(() => requestAnimationFrame(() => { d.style.transform = 'scale(1.6)'; d.style.opacity = '0'; }));
    setTimeout(() => d.remove(), 600);
  } else {
    Object.assign(d.style, {left: (x-6)+'px', top: (y-6)+'px', width:(w+12)+'px', height:(h+12)+'px', borderRadius:'12px',
      border:'3px solid #A6CE38', boxShadow:'0 0 0 4px rgba(166,206,56,.35)', opacity:'0', transition:'opacity .3s'});
    document.documentElement.appendChild(d);
    requestAnimationFrame(() => requestAnimationFrame(() => { d.style.opacity = '1'; }));
    setTimeout(() => { d.style.opacity = '0'; }, 1500); setTimeout(() => d.remove(), 1900);
  }
};
window.__smooth = (to, ms) => new Promise((res) => {
  const from = window.scrollY, t0 = performance.now();
  const max = document.documentElement.scrollHeight - innerHeight; to = Math.max(0, Math.min(max, to));
  const step = (t) => { const k = Math.min(1, (t - t0) / ms); const e = k < .5 ? 2*k*k : 1 - Math.pow(-2*k + 2, 2)/2;
    window.scrollTo(0, from + (to - from) * e); k < 1 ? requestAnimationFrame(step) : res(); };
  requestAnimationFrame(step);
});
"""


def loc(page, target):
    kind, _, rest = target.partition(":")
    nth = None
    m = re.search(r" >> nth=(-?\d+)$", rest)
    if m:
        nth, rest = int(m.group(1)), rest[: m.start()]
    if kind == "text":
        if rest.startswith("/") and rest.endswith("/"):
            l = page.get_by_text(re.compile(rest[1:-1]))
        else:
            l = page.get_by_text(rest, exact=True)
    elif kind == "label":
        l = page.get_by_label(rest, exact=True)
    elif kind == "css":
        l = page.locator(rest)
    else:
        raise ValueError(target)
    return l.nth(nth) if nth is not None else l.first


async def bring_into_view(page, l, y_at=170):
    await l.wait_for(state="attached", timeout=5000)
    if await l.evaluate("(e) => { for (; e && e !== document.body; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return true; } return false; }"):
        return
    r = await l.bounding_box()
    if r is None:
        return
    if r["y"] < 110 or r["y"] + r["height"] > H - 80:
        sy = await page.evaluate("window.scrollY")
        await page.evaluate("([to]) => window.__smooth(to, 700)", [sy + r["y"] - y_at])
        await page.wait_for_timeout(150)


async def act(page, a, log):
    k = a[0]
    try:
        if k == "goto":
            await page.evaluate("([h]) => { location.hash = h; }", [a[1]])
            await page.wait_for_timeout(500)
            d = page.get_by_role("button", name=re.compile(r"^Discard"))
            if await d.count():
                await d.first.click()
                await page.wait_for_timeout(400)
            if not (await page.evaluate("location.hash")).startswith(a[1].split("?")[0]):
                await page.evaluate("([h]) => { location.hash = h; }", [a[1]])
            await page.evaluate("window.scrollTo(0, 0)")
            await page.wait_for_timeout(500)
        elif k == "select":
            l = page.get_by_label(a[1], exact=True).first
            await bring_into_view(page, l)
            r = await l.bounding_box()
            await page.evaluate("([x,y]) => window.__fx('tap', x, y)", [r["x"] + r["width"] / 2, r["y"] + r["height"] / 2])
            await page.wait_for_timeout(300)
            await l.select_option(a[2])
            await page.wait_for_timeout(400)
        elif k == "wait":
            await page.wait_for_timeout(a[1])
        elif k == "top":
            await page.evaluate("window.__smooth(0, 700)")
        elif k == "scroll":
            sy = await page.evaluate("window.scrollY")
            await page.evaluate("([to]) => window.__smooth(to, 800)", [sy + a[1]])
            await page.wait_for_timeout(200)
        elif k == "scrollto":
            await bring_into_view(page, loc(page, a[1]), 150)
            l = loc(page, a[1]); r = await l.bounding_box()
            if r and (r["y"] < 100 or r["y"] > 260):
                sy = await page.evaluate("window.scrollY")
                await page.evaluate("([to]) => window.__smooth(to, 700)", [sy + r["y"] - 150])
                await page.wait_for_timeout(150)
        elif k == "sheetscroll":
            await page.mouse.wheel(0, 0)
            for _ in range(8):
                await page.mouse.move(W / 2, H * 0.6)
                await page.mouse.wheel(0, a[1] / 8)
                await page.wait_for_timeout(60)
        elif k in ("tap", "glow"):
            l = loc(page, a[1])
            await bring_into_view(page, l)
            r = await l.bounding_box()
            if r is None:
                raise RuntimeError("no box")
            if k == "tap":
                await page.evaluate("([x,y]) => window.__fx('tap', x, y)", [r["x"] + r["width"] / 2, r["y"] + r["height"] / 2])
                await page.wait_for_timeout(280)
                await l.click(timeout=4000)
                await page.wait_for_timeout(650)
            else:
                await page.evaluate("([x,y,w,h]) => window.__fx('glow', x, y, w, h)", [r["x"], r["y"], r["width"], min(r["height"], H - 40)])
                await page.wait_for_timeout(1300)
        elif k == "type":
            l = page.get_by_label(a[1], exact=True).first
            r = await l.bounding_box()
            await page.evaluate("([x,y]) => window.__fx('tap', x, y)", [r["x"] + 40, r["y"] + r["height"] / 2])
            await l.click(); await page.wait_for_timeout(250)
            await l.press_sequentially(a[2], delay=110)
        elif k == "clear":
            await page.get_by_label(a[1], exact=True).first.fill("")
            await page.wait_for_timeout(400)
        elif k == "send":
            box = page.get_by_label("Message").first
            await box.click(); await box.press_sequentially(a[1], delay=55)
            await page.wait_for_timeout(300)
            b = page.get_by_role("button", name="Send", exact=True)
            r = await b.bounding_box()
            await page.evaluate("([x,y]) => window.__fx('tap', x, y)", [r["x"] + r["width"] / 2, r["y"] + r["height"] / 2])
            await page.wait_for_timeout(250); await b.click()
        elif k == "key":
            await page.keyboard.press(a[1]); await page.wait_for_timeout(500)
    except Exception as e:  # noqa: BLE001 - log and carry on; the frame check catches visible misses
        log.append(f"{a}: {type(e).__name__}: {str(e)[:160]}")


async def record(ci):
    ch = CHAPTERS[ci]
    out = f"rec/{ci:02d}"; os.makedirs(out + "/frames", exist_ok=True)
    for f in os.listdir(out + "/frames"):
        os.remove(f"{out}/frames/{f}")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None)
        c = await b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2, is_mobile=True, has_touch=False, color_scheme="light")
        await c.add_init_script(INIT)
        page = await c.new_page()
        await page.goto(URL + "#/fabrics"); await page.wait_for_selector(".fname", timeout=20000)
        await page.evaluate(SEED, [gs.PLANNER])
        first = ch["steps"][0][1][0]
        await page.goto(URL + (first[1] if first[0] == "goto" else "#/fabrics")); await page.reload()
        await page.wait_for_timeout(1200)
        cdp = await c.new_cdp_session(page)
        frames = []

        def on_frame(ev):
            n = len(frames)
            fn = f"{out}/frames/{n:05d}.jpg"
            open(fn, "wb").write(base64.b64decode(ev["data"]))
            frames.append([fn, ev["metadata"]["timestamp"]])
            asyncio.ensure_future(cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]}))

        cdp.on("Page.screencastFrame", on_frame)
        await cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 92, "maxWidth": W * 2, "maxHeight": H * 2, "everyNthFrame": 1})
        await page.wait_for_timeout(500)
        # nudge one frame so the opening still exists
        await page.evaluate("window.scrollBy(0,1); window.scrollBy(0,-1)")
        t_start = time.time(); steps = []; log = []
        await page.wait_for_timeout(400)
        for si, (cap, actions) in enumerate(ch["steps"]):
            t0 = time.time(); d = DUR[f"{ci}_{si}"]["dur"]
            steps.append({"t": t0, "dur": d})
            for a in actions:
                if a[0] == "goto" and si == 0:
                    continue
                await act(page, a, log)
            left = t0 + d + 0.55 - time.time()
            if left > 0:
                await page.wait_for_timeout(int(left * 1000))
        await page.wait_for_timeout(600)
        t_end = time.time()
        await cdp.send("Page.stopScreencast")
        await page.wait_for_timeout(300)
        await b.close()
    json.dump(frames, open(out + "/frames.json", "w"))
    json.dump({"start": t_start, "end": t_end, "steps": steps, "log": log}, open(out + "/steps.json", "w"), indent=1)
    print(ci, ch["title"], f"{t_end - t_start:.1f}s", len(frames), "frames", "| ISSUES:" if log else "", *log, sep="\n  " if log else " ")


if __name__ == "__main__":
    idx = [int(x) for x in sys.argv[1:]] or range(len(CHAPTERS))
    for i in idx:
        asyncio.run(record(i))
