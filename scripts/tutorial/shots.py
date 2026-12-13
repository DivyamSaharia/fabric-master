"""Screenshots of 1.45.0 (video guide, welcome screen, TPM yarn name) at phone and laptop size, from the demo build
served with range requests on localhost:8765. Writes shots/phone_*.png and shots/laptop_*.png."""
import asyncio, os
from playwright.async_api import async_playwright

BASE = "http://localhost:8765/index.html"
os.makedirs("shots", exist_ok=True)
WELCOME = "localStorage.setItem('fm.welcome.v1', JSON.stringify('guide-2026-12')); localStorage.setItem('fm.guideHint.v1','true');"


async def ctx_for(b, kind):
    if kind == "phone":
        c = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    else:
        c = await b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
    return c


async def fresh(pg, route, seen=True):
    await pg.goto(BASE + "#/fabrics")
    await pg.wait_for_timeout(800)
    await pg.evaluate("localStorage.clear()")
    if seen:
        await pg.evaluate(WELCOME)
    await pg.goto(BASE + route)
    await pg.reload()
    await pg.wait_for_timeout(1500)


async def shoot(kind):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required"])
        c = await ctx_for(b, kind)
        pg = await c.new_page()
        n = 0

        async def snap(name, full=False):
            nonlocal n
            n += 1
            await pg.screenshot(path=f"shots/{kind}_{n:02d}_{name}.png", full_page=full)

        # 1 welcome on a device that has not seen it
        await fresh(pg, "#/fabrics", seen=False)
        await snap("welcome")
        # 2 player playing, subtitles on, the Yarns chapter lit
        await fresh(pg, "#/video?t=212")
        await pg.wait_for_timeout(4000)
        await pg.mouse.move(5, 5)
        await pg.wait_for_timeout(3500)
        await snap("player-subtitles-on")
        # 3 chapters list (phone: scrolled down to it)
        if kind == "phone":
            await pg.evaluate("document.querySelector('.video-chapters').scrollIntoView({block: 'end'})")
            await pg.wait_for_timeout(400)
            await snap("chapters")
            await pg.evaluate("window.scrollTo(0, 0)")
        # 4 speed 1.5x and subtitles off
        await pg.get_by_role("button", name="1.5×").click()
        await pg.get_by_role("button", name="Subtitles").click()
        await pg.wait_for_timeout(2500)
        await snap("speed-1.5-subtitles-off")
        await pg.get_by_role("button", name="Subtitles").click()
        await pg.get_by_role("button", name="1×").click()
        # 5 a Guide page with its Watch this part link
        await fresh(pg, "#/guide/yarns")
        await snap("guide-watch-this-part")
        # 6 Guide home with the Video guide card
        await fresh(pg, "#/guide")
        await snap("guide-home")
        # 7 Settings, Help
        await fresh(pg, "#/settings")
        await snap("settings-help")
        # 8 the TPM yarn form with its built name
        await fresh(pg, "#/yarn/new?kind=tpm")
        await pg.get_by_label("Base yarn", exact=True).select_option("y_fdy75")
        await pg.get_by_label("TPM", exact=True).fill("1800")
        await pg.wait_for_timeout(400)
        await snap("tpm-yarn-name")
        await b.close()


async def main():
    await shoot("phone")
    await shoot("laptop")


asyncio.run(main())
