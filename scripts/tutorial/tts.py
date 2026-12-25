"""One WAV per spoken line (Kokoro, voice af_heart, English). Only changed lines are made again."""
import hashlib, json, os
import soundfile as sf
from kokoro_onnx import Kokoro
from script import CHAPTERS, spoken

TTS = os.environ.get("TTS_DIR", "/home/claude/tts")
os.makedirs("audio", exist_ok=True)
k, out = None, {}
for ci, ch in enumerate(CHAPTERS):
    for si, (line, _) in enumerate(ch["steps"]):
        s = spoken(line)
        f = f"audio/{hashlib.md5(s.encode()).hexdigest()[:12]}.wav"
        if not os.path.exists(f):
            k = k or Kokoro(f"{TTS}/kokoro-v1.0.int8.onnx", f"{TTS}/voices-v1.0.bin")
            a, sr = k.create(s, voice="af_heart", speed=1.0, lang="en-us")
            sf.write(f, a, sr)
        out[f"{ci}_{si}"] = {"file": f, "dur": sf.info(f).duration}
json.dump(out, open("audio/durations.json", "w"), indent=1)
print(len(out), "lines,", round(sum(v["dur"] for v in out.values()), 1), "s of voice")
