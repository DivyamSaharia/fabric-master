import glob, soundfile as sf
class _D(dict):
    def __missing__(self, k):
        ci, si = map(int, k.split("_")); f = sorted(glob.glob(f"audio/{ci:02d}_{si:02d}_*.wav"))[-1]
        v = {"file": f, "dur": sf.info(f).duration}; self[k] = v; return v
DUR = _D()
