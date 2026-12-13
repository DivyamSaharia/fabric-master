"""Write the chapter list in src/guide/video.js from build/chapters.json (times rounded down to whole seconds)."""
import json, math, re, sys
TOPICS = {
    "What the app does": ["start"], "Find a fabric": ["find", "search"], "Read a fabric page": ["fabric"],
    "Add or change a fabric": ["edit-fabric"], "Try a rate": ["temp-rates", "temp-sale-rate"],
    "Spindles and Compare": ["compare"], "Yarns and rate review": ["yarns", "review-rates"],
    "Units and Ranking": ["units", "ranking"], "Planner": ["planner"], "Chatbot": ["chatbot"],
    "Share, Settings and Guide": ["share"],
}
ch = json.load(open(sys.argv[1] if len(sys.argv) > 1 else "build/chapters.json"))
total = float(open("build/total.txt").read()) if False else None
lines = ",\n".join(f"  {{ t: {math.ceil(c['t'] - 0.001)}, title: {json.dumps(c['title'])}, topics: {json.dumps(TOPICS[c['title']])} }}" for c in ch)
p = "/home/claude/fm-src/src/guide/video.js"
s = open(p).read()
s = re.sub(r"export const CHAPTERS = \[\n.*?\n\];", "export const CHAPTERS = [\n" + lines + ",\n];", s, flags=re.S)
import subprocess
dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", "build/tutorial.mp4"]))
half = round(dur / 30) / 2
mins = f"{int(half)}½" if half % 1 else f"{int(half)}"
s = re.sub(r"export const VIDEO_MINUTES = '[^']*';", f"export const VIDEO_MINUTES = '{mins}';", s)
open(p, "w").write(s)
print("length", round(dur, 1), "s ->", mins, "minutes")
print(lines)
