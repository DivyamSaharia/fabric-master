# Video guide: how it is made

The in-app video guide (`public/video/guide.mp4`, subtitles `guide.vtt`, chapters in `src/guide/video.js`) is recorded
from the demo build, so it only ever shows sample data. Re-make it when a screen in the video changes.

Work in a folder outside the repo (the scripts expect the repo at `/home/claude/fm-src`; change the paths at the top
of `record.py`, `build.py` and `gen_chapters.py` if it lives elsewhere).

1. `npm run build:demo` in the repo.
2. Voice: `pip install kokoro-onnx soundfile`, and download `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` from the
   kokoro-onnx GitHub release `model-files-v1.0` into `/home/claude/tts`. Voice `af_heart`, English.
3. Edit `script.py`: chapters, each a list of (spoken line, on-screen actions). `SAY` fixes how short forms are spoken.
4. `python3 tts.py` makes one WAV per line (only changed lines are made again).
5. `python3 record.py [chapter numbers]` films each chapter in Chrome at phone size, timed to its lines.
   Taps that miss are listed after the chapter name; fix the target in `script.py` and record that chapter again.
6. `python3 build.py` (or `--only N ...` for changed chapters) joins title cards, the app and the voice into
   `build/tutorial.mp4` with MP4 chapter marks, and writes `build/guide.vtt`.
7. `python3 gen_chapters.py` writes the chapter times into `src/guide/video.js`.
8. Copy `build/tutorial.mp4` to `public/video/guide.mp4` and `build/guide.vtt` to `public/video/guide.vtt`.
9. To offer the new video again on every device, change `VIDEO_ID` in `src/guide/video.js`.
10. `shots.py` takes phone and laptop screenshots of the player (serve `dist-demo` with a server that supports range
    requests, e.g. `python3 -m RangeHTTPServer 8765`; Playwright's own Chromium can't play H.264, so it uses Chrome).
