// The video guide (1.45.0, made again for the new screens in 1.49.0): a short tour of the app, recorded from the demo build (sample data, no real prices).
// The video, its subtitles and these chapter times are made together by scripts/tutorial (see its README);
// re-record and update CHAPTERS when a screen in the video changes.
// Each chapter names the Guide topics it shows, for the "Watch this part" links.

export const VIDEO_SRC = './video/guide.mp4';
export const VIDEO_VTT = './video/guide.vtt';
export const VIDEO_POSTER = './video/poster.webp';
// Bump when a new video should be offered again on every device (the welcome screen keys on it).
export const VIDEO_ID = 'guide-2026-12-new-screens';
export const VIDEO_MINUTES = '6'; // length to the nearest half minute, written by gen_chapters.py

export const CHAPTERS = [
  { t: 0, title: "What the app does", topics: ["start"] },
  { t: 29, title: "Find a fabric", topics: ["find", "ranking", "search"] },
  { t: 60, title: "Read a fabric page", topics: ["fabric"] },
  { t: 96, title: "Try a rate", topics: ["temp-sale-rate", "temp-rates", "temp-rpm"] },
  { t: 133, title: "Outside warping", topics: ["outside-warping"] },
  { t: 168, title: "Add or change a fabric", topics: ["edit-fabric"] },
  { t: 204, title: "Quick calculator", topics: ["calculator"] },
  { t: 231, title: "Yarns and rates to check", topics: ["yarns", "review-rates"] },
  { t: 259, title: "Units, spindles and Compare", topics: ["units", "compare"] },
  { t: 285, title: "Planner", topics: ["planner"] },
  { t: 324, title: "Chatbot", topics: ["chatbot"] },
  { t: 344, title: "Share, Settings and Guide", topics: ["share"] },
];

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

// "m:ss", or "h:mm:ss" past an hour.
export function clock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

// The chapter playing at time t (the last one that has started).
export function chapterAt(t, chapters = CHAPTERS) {
  let i = 0;
  for (let k = 0; k < chapters.length; k++) if (chapters[k].t <= t + 0.05) i = k;
  return i;
}

// The chapter that shows a Guide topic, or null.
export function chapterForTopic(topicId, chapters = CHAPTERS) {
  return chapters.find((c) => (c.topics || []).includes(topicId)) || null;
}
