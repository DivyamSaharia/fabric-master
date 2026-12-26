// Offline app shell: pages and assets come from cache when there is no signal.
// Calls to the Google Sheet (script.google.com) always go to the network.
const CACHE = 'fabric-master-v57';
const SHELL = ['./manifest.webmanifest', './apple-touch-icon.png', './logo.svg'];

// 1.49.2: a version is stored whole (the page with the script, styles and fonts it names) before it takes over, so the
// app opens with no signal straight after an update. If a file can't be fetched the install fails: the version already
// on the device stays, and the browser tries again the next time the app opens.
async function storeVersion() {
  const cache = await caches.open(CACHE);
  const res = await fetch('./index.html', { cache: 'reload' });
  if (!res.ok) throw new Error('The page could not be fetched.');
  const page = await res.clone().text();
  const files = [...page.matchAll(/(?:src|href)="(\.\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  await cache.addAll([...new Set([...SHELL, ...files])]);
  for (const f of files.filter((x) => x.endsWith('.css'))) {
    const css = await (await cache.match(f)).text();
    await cache.addAll([...new Set([...css.matchAll(/url\(["']?(?!data:)([^"')]+\.woff2)["']?\)/g)].map((m) => new URL(m[1], new URL(f, self.location)).href))]);
  }
  await cache.put('./index.html', res); // last: the page is never there without its files
}

self.addEventListener('install', (e) => {
  e.waitUntil(storeVersion().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('fabric-master-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// The site's page when there is a signal; the stored one with no signal, or when nothing came in 5 seconds (weak signal).
// Only an install stores a page: one kept from here could be an error page, or a newer page without its files.
async function openPage(req) {
  const stored = await caches.match('./index.html');
  // asked of the site itself: the phone's own 10-minute copy could name files a release has taken away, and the app stayed blank
  const site = fetch(req.url, { cache: 'no-cache' });
  if (!stored) return site;
  const late = new Promise((done) => { setTimeout(() => done(stored), 5000); });
  return Promise.race([site.then((res) => (res.ok ? res : stored)), late]).catch(() => stored);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 1.45.0: the video guide streams from the site and is never cached (a cached video breaks seeking on iPhone)
  if (url.pathname.includes('/video/')) return;
  if (req.cache === 'no-store') return; // "is a newer version out?" asks the site itself (newVersion.js)
  if (req.mode === 'navigate') {
    e.respondWith(openPage(req));
    return;
  }
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
