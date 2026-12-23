"""Screenshots for the Guide, taken from the demo build (sample data, no real prices).

Run after `npm run build:demo`:  python3 scripts/guide-shots.py
Writes public/guide/<topic>.webp at phone size (390 x 844 at 2x, saved as WebP), light mode.
Re-run whenever a screen changes. Needs Python Playwright with Chromium, and Pillow.
"""
import json
import pathlib
import sys

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEMO = ROOT / "dist-demo" / "index.html"
OUT = ROOT / "public" / "guide"

# A typical day at the demo's TFO unit, so the planner shot is not empty.
PLANNER = {
    "unitId": "u_2",
    "assignedOnly": False,
    "showMoney": True,
    "drafts": {
        "u_2": {
            "plan": {
                "unitId": "u_2",
                "looms": [
                    {"fabricId": "f_crepe", "groupId": "lg1", "looms": "12"},
                    {"fabricId": "f_vn", "groupId": "lg1", "looms": "8"},
                    {"fabricId": "f_moss", "groupId": "lg2", "looms": "20"},
                ],
                "sides": [{"yarnId": "y_tpm75", "typeId": "tt1", "sides": "6"}],
                "receipts": [],
                "settings": {},
                "soldAs": {},
                # 1.43.1: Moss Crepe split across two reeds, so the shot shows "+ Another reed" and "takes the rest"
                "reeds": {"f_moss:lg2": {"96": "all", "88": "6"}},
            },
            "planId": None,
            "name": "",
            "date": "",
            "savedSig": "",
        }
    },
}

# topic file -> (hash route, scroll to this first or None). A scroll target starting with "#" is a CSS selector, else exact text.
SHOTS = {
    "start.png": ("#/settings", None),
    "fabrics.png": ("#/fabrics", None),
    "fabric.png": ("#/fabric/f_geo", "#sec-spindles"),
    "fabric-edit.png": ("#/fabric/f_crepe/edit", None),
    "temp-rates.png": ("#/fabric/f_crepe", "Yarn rates"),
    # 1.48.0: two dated charges on Moss Crepe (added to the demo data before this shot only, removed after)
    "outside-warping.png": ("#/fabric/f_moss", "#sec-warping"),
    "yarns.png": ("#/yarns", None),
    "review-rates.png": ("#/yarns/review", None),
    "units.png": ("#/unit/u_2", "Loom groups"),
    "ranking.png": ("#/ranking", None),
    "planner.png": ("#/planner", "+ Another reed"),
    "share.png": ("#/planner", None),
    # 1.44.1: Compare with Georgette's warp on the other TFO type, so the Warp / Weft TFO pickers and totals show
    "compare.png": ("#/fabrics/compare?f=f_geo,f_crepe&unit=u_2&width=190&type=tt1&wt=f_geo:tt2", "Warp TFO"),
    # 1.44.1: a question answer card (the demo's canned F1 question)
    "chatbot.png": ("#/chat", None),
    # 1.45.0: the video guide at the Yarns chapter, playing with subtitles (needs Chrome for H.264: see main())
    "video.png": ("#/video?t=215", None),
}


def main():
    if not DEMO.exists():
        sys.exit("Build the demo first: npm run build:demo")
    OUT.mkdir(parents=True, exist_ok=True)
    url = DEMO.as_uri()
    with sync_playwright() as p:
        chrome = "/usr/bin/google-chrome"  # Playwright's own Chromium has no H.264, so the video shot needs Chrome
        browser = p.chromium.launch(executable_path=chrome) if pathlib.Path(chrome).exists() else p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, color_scheme="light")
        page = ctx.new_page()
        page.goto(url + "#/fabrics")
        page.wait_for_selector(".fname", timeout=20000)
        # loom groups for the demo's other two units, so the planner shows its unit picker
        page.evaluate(
            """([plan]) => {
              localStorage.setItem('fm.guideHint.v1', 'true');
              localStorage.setItem('fm.welcome.v1', JSON.stringify('guide-2026-12'));
              localStorage.setItem('fm.planner.v1', JSON.stringify(plan));
              const d = JSON.parse(localStorage.getItem('fm.demo.v1'));
              if (d && d.LoomGroups && !d.LoomGroups.some((g) => g.unit_id === 'u_caj')) {
                d.LoomGroups.push({ id: 'lg_caj', unit_id: 'u_caj', make: 'Chinese', reed_width_cm: 190, shedding: 'Plain', looms: 32 });
                d.LoomGroups.push({ id: 'lg_wj', unit_id: 'u_wj', make: 'Waterjet', reed_width_cm: 190, shedding: 'Plain', looms: 48 });
                localStorage.setItem('fm.demo.v1', JSON.stringify(d));
              }
            }""",
            [PLANNER],
        )
        warp_jobs = '''([on]) => {
          const d = JSON.parse(localStorage.getItem('fm.demo.v1'));
          d.WarpJobs = on ? [{ id: 'wj1', fabric_id: 'f_moss', basis: 'kg', rate: 28, effective_date: '2026-11-10', updated_at: '2026-11-10T05:00:00Z' },
            { id: 'wj2', fabric_id: 'f_moss', basis: 'kg', rate: 30, effective_date: '2026-12-01', updated_at: '2026-12-01T05:00:00Z' }] : [];
          localStorage.setItem('fm.demo.v1', JSON.stringify(d));
        }'''
        for name, (route, scroll_to) in SHOTS.items():
            page.evaluate(warp_jobs, [name == "outside-warping.png"])
            page.goto(url + route)
            page.reload()
            page.wait_for_timeout(900)
            if name == "share.png":
                page.get_by_role("button", name="Share plan").click()
                page.wait_for_timeout(500)
            if name == "video.png":
                page.wait_for_timeout(2500)
            if name == "chatbot.png":
                page.get_by_label("Message").fill("realisation of Poly Crepe")
                page.get_by_role("button", name="Send", exact=True).click()
                page.wait_for_timeout(1500)
            if scroll_to:
                loc = page.locator(scroll_to) if scroll_to.startswith("#") else page.get_by_text(scroll_to, exact=True)
                loc.first.scroll_into_view_if_needed()
                page.evaluate("([el]) => { const r = el.getBoundingClientRect(); window.scrollBy(0, r.top - 120); }", [loc.first.element_handle()])
                page.wait_for_timeout(400)
            path = OUT / name.replace(".png", ".webp")
            tmp = OUT / "_shot.png"
            page.screenshot(path=str(tmp))
            Image.open(tmp).convert("RGB").save(path, "WEBP", quality=72, method=6)
            tmp.unlink()
            print("saved", path.relative_to(ROOT), path.stat().st_size // 1024, "KB")
        browser.close()


if __name__ == "__main__":
    main()
