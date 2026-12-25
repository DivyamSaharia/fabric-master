"""Writes the chapter list and the length into src/guide/video.js from build/chapters.json."""
import json, math, pathlib, re

p = pathlib.Path(__file__).resolve().parents[2] / "src/guide/video.js"
d = json.load(open("build/chapters.json"))
lines = ",\n".join(f"  {{ t: {math.ceil(c['t'] - 0.001)}, title: {json.dumps(c['title'])}, topics: {json.dumps(c['topics'])} }}" for c in d["chapters"])
half = round(d["length"] / 30) / 2
s = p.read_text()
s = re.sub(r"export const CHAPTERS = \[\n.*?\n\];", lambda _: f"export const CHAPTERS = [\n{lines},\n];", s, flags=re.S)
s = re.sub(r"export const VIDEO_MINUTES = '[^']*';", f"export const VIDEO_MINUTES = '{int(half)}{'½' if half % 1 else ''}';", s)
p.write_text(s)
print(d["length"], "s\n" + lines)
