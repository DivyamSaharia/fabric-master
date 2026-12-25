"""Screenshots for the Guide, taken from the demo build (sample data, no real prices).

Run after `npm run build:demo`:  python3 scripts/guide-shots.py [picture names]
Writes public/guide/<topic>.webp at phone size (390 x 844 at 2x, saved as WebP), light mode.
Re-run whenever a screen changes. Needs Python Playwright with Chromium, and Pillow.
"""
import os
import pathlib
import re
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
                # Moss Crepe split across two reeds, so its open row shows both
                "reeds": {"f_moss:lg2": {"96": "all", "88": "6"}},
            },
            "planId": None,
            "name": "",
            "date": "",
            "savedSig": "",
        }
    },
}

# Same calculator state the Guide text describes: a quality that is not in the demo master.
CALC = {
    "price": "41.5", "vatav": "3", "finish": "Greige", "rs": "58", "pick": "78", "sw": "10", "sf": "10", "loomRpm": "720", "panna": 1,
    "warpWay": "ready", "warpReady": "158", "warpJob": "", "warpJobBasis": "kg",
    "lines": [
        {"side": "warp", "mode": "master", "yarnId": "y_fdy50", "name": "", "count": "", "unit": "D", "rate": "", "ends": "6400", "parts": "1"},
        {"side": "weft", "mode": "typed", "yarnId": "", "name": "80D Cationic", "count": "80", "unit": "D", "rate": "148", "ends": "", "parts": "1"},
    ],
}


# What each picture needs before it is taken. p: the page.
def rank(p):
    p.get_by_role("button", name="Rank", exact=True).click()


def try_rate(p):
    p.get_by_role("button", name="Raise 75D Polyester FDY by 5 rupees per kg").click()
    p.locator("#sec-yarn-rates").scroll_into_view_if_needed()
    p.evaluate("document.querySelector('.main > .body').scrollTop = document.querySelector('#sec-yarn-rates').offsetTop - 70")


def ready_warp(p):
    p.locator("#sec-warping .link").first.click()
    p.wait_for_timeout(300)
    p.get_by_role("textbox", name="Ready warp rate").fill("158")
    p.evaluate("document.activeElement.blur()")


def share_sheet(p):
    p.get_by_role("button", name="Share", exact=True).click()


def ask(p):
    p.get_by_label("Message").fill("realisation of Poly Crepe")
    p.get_by_role("button", name="Send", exact=True).click()
    p.wait_for_timeout(1500)


def open_row(p):
    p.get_by_role("button", name="Moss Crepe 60").first.click()
    p.evaluate("document.querySelector('.main > .body').scrollTop = 190")


def play(p):
    p.wait_for_timeout(2500)


# picture -> (address, what to do before it is taken)
SHOTS = {
    "start": ("#/settings", None),
    "fabrics": ("#/fabrics", None),
    "ranking": ("#/fabrics", rank),
    "fabric": ("#/fabric/f_geo", None),
    "temp-rates": ("#/fabric/f_crepe/costing", try_rate),
    "outside-warping": ("#/fabric/f_moss/costing", ready_warp),
    "fabric-edit": ("#/fabric/f_crepe/edit", None),
    "calculator": ("#/calc", None),
    "yarns": ("#/yarns", None),
    "review-rates": ("#/yarns/review", None),
    "units": ("#/unit/u_2", None),
    "compare": ("#/fabrics/compare?f=f_geo,f_crepe&unit=u_2&width=190&type=tt1&wt=f_geo:tt2", None),
    "planner": ("#/planner", open_row),
    "chatbot": ("#/chat", ask),
    "share": ("#/fabric/f_crepe", share_sheet),
    "video": ("#/video?t=105", play),
}

# Demo rates are dated once, so they age. For the pictures all but two count as entered this month, as in a kept master.
SETUP = """([plan, calc, videoId]) => {
  localStorage.setItem('fm.guideHint.v1', 'true');
  localStorage.setItem('fm.welcome.v1', JSON.stringify(videoId));
  localStorage.setItem('fm.planner.v1', JSON.stringify(plan));
  localStorage.setItem('fm.calc.v1', JSON.stringify(calc));
  const d = JSON.parse(localStorage.getItem('fm.demo.v1'));
  if (!d.LoomGroups.some((g) => g.unit_id === 'u_caj')) {
    d.LoomGroups.push({ id: 'lg_caj', unit_id: 'u_caj', make: 'Chinese', reed_width_cm: 190, shedding: 'Plain', looms: 32 });
    d.LoomGroups.push({ id: 'lg_wj', unit_id: 'u_wj', make: 'Waterjet', reed_width_cm: 190, shedding: 'Plain', looms: 48 });
  }
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  d.YarnRates.forEach((r, i) => { if (!['y_vis30', 'y_pv30'].includes(r.yarn_id)) r.effective_date = day(6 + i * 3); });
  const old = d.YarnRates.find((r) => r.yarn_id === 'y_fdy75');
  if (!d.YarnRates.some((r) => r.id === 'older')) d.YarnRates.push({ ...old, id: 'older', rate: 115, effective_date: day(70) }, { ...old, id: 'older2', rate: 121, effective_date: day(130) });
  const moss = d.Fabrics.find((f) => f.id === 'f_moss');
  moss.loom_rpm_dp = moss.loom_rpm_dp || 640;
  const vn = d.Fabrics.find((f) => f.id === 'f_vn');
  vn.loom_rpm = vn.loom_rpm || 720;
  localStorage.setItem('fm.demo.v1', JSON.stringify(d));
}"""


def main():
    if not DEMO.exists():
        sys.exit("Build the demo first: npm run build:demo")
    OUT.mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[1:])
    url = DEMO.as_uri()
    video_id = re.search(r"VIDEO_ID = '([^']+)'", (ROOT / "src/guide/video.js").read_text()).group(1)
    with sync_playwright() as p:
        chrome = "/usr/bin/google-chrome"  # Playwright's own Chromium has no H.264, so the video picture needs Chrome
        browser = p.chromium.launch(executable_path=chrome, args=["--allow-file-access-from-files", "--lang=en-IN"], env={**os.environ, "LANGUAGE": "en_IN", "LANG": "en_IN.UTF-8"}) if pathlib.Path(chrome).exists() else p.chromium.launch(args=["--lang=en-IN"], env={**os.environ, "LANGUAGE": "en_IN", "LANG": "en_IN.UTF-8"})  # dates as 25/12/2026
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, color_scheme="light", has_touch=True, is_mobile=True, locale="en-IN", timezone_id="Asia/Kolkata")
        page = ctx.new_page()
        page.goto(url + "#/fabrics")
        page.wait_for_selector(".frow", timeout=20000)
        page.evaluate(SETUP, [PLANNER, CALC, video_id])
        for name, (route, act) in SHOTS.items():
            if only and name not in only:
                continue
            page.goto(url + route)
            page.reload()
            page.wait_for_timeout(700)
            if act:
                act(page)
                page.wait_for_timeout(500)
            path = OUT / f"{name}.webp"
            tmp = OUT / "_shot.png"
            page.screenshot(path=str(tmp))
            Image.open(tmp).convert("RGB").save(path, "WEBP", quality=72, method=6)
            tmp.unlink()
            print("saved", path.relative_to(ROOT), path.stat().st_size // 1024, "KB")
        browser.close()


if __name__ == "__main__":
    main()
