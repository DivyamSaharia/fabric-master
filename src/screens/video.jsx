// The video guide (1.45.0): a player with speed, subtitles and chapters, and the welcome screen that offers it once
// on every device. The video plays from the app's own site and needs a connection; the service worker never caches it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { back, go } from '../router.js';
import { local } from '../storage.js';
import { Button, NavBar, useWide } from '../ui.jsx';
import { HelpButton } from './guide.jsx';
import { CHAPTERS, SPEEDS, VIDEO_ID, VIDEO_MINUTES, VIDEO_SRC, VIDEO_VTT, chapterAt, clock } from '../guide/video.js';

const PREF_KEY = 'fm.video.v1';
export const WELCOME_KEY = 'fm.welcome.v1';
const HINT_KEY = 'fm.guideHint.v1';

const speedLabel = (s) => `${s}×`;

export function VideoGuide({ query = {} }) {
  const wide = useWide();
  const ref = useRef(null);
  const pref = local.get(PREF_KEY, {}) || {};
  const [rate, setRate] = useState(SPEEDS.includes(pref.rate) ? pref.rate : 1);
  const [cc, setCc] = useState(pref.cc !== false);
  const [now, setNow] = useState(Number(query.t) || 0);
  const [failed, setFailed] = useState(false);
  const [cue, setCue] = useState('');
  const [paused, setPaused] = useState(true);
  const fsRef = useRef(false);
  const ccRef = useRef(cc);
  const save = (p) => local.set(PREF_KEY, { rate, cc, ...p });

  // Subtitles are drawn by the app at the foot of the picture (the browser's own subtitles move up to make room for
  // its controls and cover the app's tab bar). In full screen the app can't draw, so the browser's own take over.
  const showCc = (on) => {
    ccRef.current = on;
    const v = ref.current;
    if (!v || !v.textTracks) return;
    for (const tr of v.textTracks) tr.mode = on ? (fsRef.current ? 'showing' : 'hidden') : 'disabled';
    if (!on || fsRef.current) setCue('');
  };

  useEffect(() => {
    const v = ref.current;
    if (!v) return undefined;
    const start = Number(query.t) || 0;
    const onMeta = () => {
      v.playbackRate = rate;
      showCc(cc);
      if (start > 0) {
        v.currentTime = start;
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      }
    };
    const onTime = () => setNow(v.currentTime);
    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);
    // the player's own menus can change these too; keep the buttons in step
    const onRate = () => setRate(v.playbackRate);
    const track = v.textTracks && v.textTracks[0];
    const onCue = () => {
      if (!track || fsRef.current || !ccRef.current) return;
      const a = track.activeCues;
      setCue(a && a.length ? [...a].map((c) => c.text).join('\n') : '');
    };
    const onTracks = () => {
      if (!track) return;
      // the browser's own CC button: "showing" outside full screen means on, "disabled" means off
      if (track.mode === 'showing' && !fsRef.current) { setCc(true); showCc(true); save({ cc: true }); }
      else if (track.mode === 'disabled' && ccRef.current) { setCc(false); showCc(false); save({ cc: false }); }
    };
    const onFs = (on) => () => { fsRef.current = on; showCc(ccRef.current); onCue(); };
    const fsOn = onFs(true);
    const fsOff = onFs(false);
    const onDocFs = () => (document.fullscreenElement === v ? fsOn() : fsOff());
    if (v.readyState >= 1) onMeta();
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('ratechange', onRate);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('webkitbeginfullscreen', fsOn);
    v.addEventListener('webkitendfullscreen', fsOff);
    document.addEventListener('fullscreenchange', onDocFs);
    if (track) track.addEventListener('cuechange', onCue);
    if (v.textTracks && v.textTracks.addEventListener) v.textTracks.addEventListener('change', onTracks);
    showCc(cc);
    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('ratechange', onRate);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('webkitbeginfullscreen', fsOn);
      v.removeEventListener('webkitendfullscreen', fsOff);
      document.removeEventListener('fullscreenchange', onDocFs);
      if (track) track.removeEventListener('cuechange', onCue);
      if (v.textTracks && v.textTracks.removeEventListener) v.textTracks.removeEventListener('change', onTracks);
    };
  }, []);

  const pickSpeed = (s) => {
    setRate(s);
    if (ref.current) ref.current.playbackRate = s;
    save({ rate: s });
  };
  const toggleCc = () => {
    const on = !cc;
    setCc(on);
    showCc(on);
    save({ cc: on });
  };
  const jump = (c) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = c.t;
    setNow(c.t);
    const p = v.play();
    if (p && p.catch) p.catch(() => {});
  };
  const cur = chapterAt(now);
  const controlsBox = (
          <div class="video-controls">
            <div class="video-ctl">
              <span class="video-ctl-label">Speed</span>
              <div class="segmented small video-speeds" role="group" aria-label="Playback speed">
                {SPEEDS.map((s) => (
                  <button type="button" aria-pressed={rate === s ? 'true' : 'false'} class={rate === s ? 'on' : ''} onClick={() => pickSpeed(s)}>{speedLabel(s)}</button>
                ))}
              </div>
            </div>
            <div class="video-ctl">
              <span class="video-ctl-label">Subtitles</span>
              <button type="button" class={`switch ${cc ? 'on' : ''}`} aria-pressed={cc ? 'true' : 'false'} aria-label="Subtitles" onClick={toggleCc}><span /></button>
              <span class="video-ctl-state">{cc ? 'On' : 'Off'}</span>
            </div>
          </div>
  );

  return (
    <div class="video-page">
      <NavBar title="Video guide" backLabel="Back" onBack={() => back('/guide')} right={<HelpButton topic="video" />} />
      <div class={`video-wrap ${wide ? 'wide' : ''}`}>
        <div class="video-main">
          {failed ? (
            <div class="video-fail" role="alert">
              <b>The video can't play right now.</b>
              <span>It needs a connection. Check the signal and open it again.</span>
            </div>
          ) : (
            <div class="video-box">
            <video
              ref={ref}
              class="video-el"
              controls
              playsInline
              preload="metadata"
              src={VIDEO_SRC}
              aria-label="Video guide"
              onError={() => setFailed(true)}
            >
              <track kind="subtitles" src={VIDEO_VTT} srclang="en" label="English" default />
            </video>
            {cc && cue ? <div class={`video-cue ${paused ? 'lift' : ''}`} aria-live="off">{cue.split('\n').map((l) => <span>{l}</span>)}</div> : null}
            </div>
          )}
          {wide ? null : controlsBox}
        </div>
        <div class="video-side">
          {wide ? controlsBox : null}
          <div class="video-chapters-head">Chapters · tap to jump</div>
          <ol class="video-chapters">
            {CHAPTERS.map((c, i) => (
              <li>
                <button type="button" class={`video-chapter ${i === cur ? 'on' : ''}`} aria-current={i === cur ? 'true' : undefined} onClick={() => jump(c)}>
                  <span class="video-time">{clock(c.t)}</span>
                  <span class="video-chapter-title">{c.title}</span>
                </button>
              </li>
            ))}
          </ol>
          <p class="video-note">Recorded with demo data, so the prices are samples. Needs a connection to play.</p>
        </div>
      </div>
    </div>
  );
}

// Once on every device for this video (VIDEO_ID): watch it, or skip. Either answer hides it for good on this device;
// the video stays in the Guide and in Settings.
export function WelcomeVideo({ path = [] }) {
  // older tests look for "the" dialog on screen; only the welcome tests switch it on (FM_TEST_WELCOME)
  const inTests = import.meta.env && import.meta.env.MODE === 'test' && !globalThis.FM_TEST_WELCOME;
  const [seen, setSeen] = useState(() => inTests || local.get(WELCOME_KEY, '') === VIDEO_ID);
  if (seen || path[0] === 'video') return null;
  const done = () => {
    local.set(WELCOME_KEY, VIDEO_ID);
    local.set(HINT_KEY, true);
    setSeen(true);
  };
  return (
    <div class="welcome-layer" role="dialog" aria-modal="true" aria-label="Welcome">
      <div class="welcome-card">
        <img class="welcome-logo" src="./icon-192.png" alt="" />
        <h1 class="welcome-title">Welcome to the Fabric Database</h1>
        <p class="welcome-text">A {VIDEO_MINUTES}-minute video shows how every part of the app works. It has chapters, so you can jump to any part.</p>
        <div class="welcome-btns">
          <Button onClick={() => { done(); go('/video'); }}>Watch the guide</Button>
          <Button kind="secondary" onClick={done}>Skip tutorial</Button>
        </div>
        <p class="welcome-foot">You can watch it any time from the Guide or Settings.</p>
      </div>
    </div>
  );
}
