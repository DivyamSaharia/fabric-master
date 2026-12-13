import json, hashlib, os, glob, shutil, soundfile as sf
from kokoro_onnx import Kokoro
from script import CHAPTERS, spoken
k=Kokoro("/home/claude/tts/kokoro-v1.0.int8.onnx","/home/claude/tts/voices-v1.0.bin")
os.makedirs("audio",exist_ok=True); out={}
for ci,ch in enumerate(CHAPTERS):
    for si,(cap,_) in enumerate(ch["steps"]):
        s=spoken(cap); h=hashlib.md5(s.encode()).hexdigest()[:10]; f=f"audio/{ci:02d}_{si:02d}_{h}.wav"
        old=[g for g in glob.glob(f"audio/*_{h}.wav") if g!=f]
        if not os.path.exists(f) and old:
            shutil.copy(old[0], f)
        if not os.path.exists(f):
            a,sr=k.create(s,voice="af_heart",speed=1.0,lang="en-us"); sf.write(f,a,sr)
        out[f"{ci}_{si}"]={"file":f,"dur":sf.info(f).duration}
        print(ci,si,round(out[f"{ci}_{si}"]["dur"],2),flush=True)
json.dump(out,open("audio/durations.json","w"),indent=1)
print("total",sum(v["dur"] for v in out.values()))
