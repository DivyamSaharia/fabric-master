# Video guide: how it is made

The in-app video guide (`public/video/guide.mp4`, subtitles `guide.vtt`, first picture `poster.webp`, chapters in
`src/guide/video.js`) is filmed from the demo build, so it only ever shows sample data. Make it again when a screen in
the video changes. The app is filmed as stills on a clock of its own, so a slow computer changes nothing in the video.

Work in a folder outside the repo that has links to these scripts; `audio/`, `rec/` and `build/` are made there.
Needs Playwright, OpenCV, Pillow, soundfile, ffmpeg and the Inter fonts.

1. `npm run build:demo` in the repo.
2. Voice: `pip install kokoro-onnx soundfile`, and download `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` from the
   kokoro-onnx GitHub release `model-files-v1.0` into `/home/claude/tts` (or set `TTS_DIR`). Voice `af_heart`, English.
3. Edit `script.py`: chapters, each a list of (spoken line, on-screen actions). `SAY` fixes how short forms are spoken.
4. `python3 tts.py` makes one WAV per line (only changed lines are made again).
5. `python3 record.py [chapter numbers]` films the chapters at phone size, as long as their lines. What it could not
   find is listed under CHECK: fix the target in `script.py` and film that chapter again.
6. `python3 build.py --stills 3 12.5 40` writes only those moments as pictures, to check, and `build/chapters.json`.
   Look at them all the way through: a tap on the wrong button is not listed under CHECK.
7. `python3 gen_chapters.py` writes the chapter times and the length into `src/guide/video.js`. The last chapter shows
   that length on the More screen: run `npm run build:demo` and film chapter 12 again if it changed.
8. `python3 build.py` makes `build/tutorial.mp4` (with chapter marks), `build/guide.vtt` and `build/poster.webp`.
9. Copy them to `public/video/guide.mp4`, `guide.vtt` and `poster.webp`.
10. To offer the new video once on every device, change `VIDEO_ID` in `src/guide/video.js`.
11. `shots.py` takes phone and laptop pictures of the player: serve `dist-demo` with a server that supports range
    requests (`python3 -m RangeHTTPServer 8765`). It uses Chrome, as Playwright's own Chromium can't play H.264.
