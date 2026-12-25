"""Looks at the player in the built app: phone and laptop, playing, paused, subtitles off, chapters, and the welcome screen.
Serve dist-demo (with video/ inside it) with range requests on localhost:8765 first. Writes shots/*.png.
Usage: python3 shots.py [seconds into the video, default 62]
"""
import asyncio, os, pathlib, re, sys
from playwright.async_api import async_playwright

BASE = "http://localhost:8765/index.html"
ROOT = pathlib.Path(__file__).resolve().parents[2]
VIDEO_ID = re.search(r"VIDEO_ID = '([^']+)'", (ROOT / "src/guide/video.js").read_text()).group(1)
T = sys.argv[1] if len(sys.argv) > 1 else "62"
os.makedirs("shots", exist_ok=True)


async def shoot(kind):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required"])
        size = {"width": 390, "height": 844} if kind == "phone" else {"width": 1440, "height": 900}
        c = await b.new_context(viewport=size, device_scale_factor=2 if kind == "phone" else 1, is_mobile=kind == "phone", has_touch=kind == "phone")
        pg = await c.new_page()
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        snap = lambda name: pg.screenshot(path=f"shots/{kind}_{name}.png")
        await pg.goto(BASE + "#/fabrics")
        await pg.wait_for_timeout(1200)
        await snap("welcome")  # a device that has not seen this video
        await pg.evaluate("([id]) => { localStorage.setItem('fm.welcome.v1', JSON.stringify(id)); localStorage.setItem('fm.guideHint.v1', 'true'); }", [VIDEO_ID])
        await pg.goto(BASE + f"#/video?t={T}")
        await pg.reload()
        await pg.wait_for_timeout(5500)
        await snap("playing")
        v = "document.querySelector('video')"
        print(kind, await pg.evaluate(f"[{v}.currentTime, {v}.duration, {v}.videoWidth, {v}.videoHeight, {v}.paused, document.querySelector('.video-cue').textContent]"))
        await pg.evaluate(f"{v}.pause()")
        await pg.wait_for_timeout(600)
        await snap("paused")
        await pg.get_by_role("button", name="Subtitles").click()
        await pg.evaluate("(document.querySelector('.main > .body') || document.scrollingElement).scrollTop = 9999")
        await pg.wait_for_timeout(400)
        await snap("chapters")
        await pg.goto(BASE + "#/video")
        await pg.reload()
        await pg.wait_for_timeout(1200)
        await snap("start")
        print(kind, "page errors:", errors or "none")
        await b.close()


asyncio.run(shoot("phone"))
asyncio.run(shoot("laptop"))
