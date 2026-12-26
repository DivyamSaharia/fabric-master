import { useEffect, useState } from 'preact/hooks';
import { backendMode, init, setPendingShare, startAutoSync, useStore } from './store.js';
import { shareFile } from './export/exports.js';
import { go, parse, tab, useRoute } from './router.js';
import { ConfirmHost, Empty, NavBar, Page, Sidebar, TabBar, setNavStrip, useWide } from './ui.jsx';
import { FixHost } from './screens/fixSheets.jsx';
import { scrollTo } from './scroller.js';
import { missingPartText, openNewVersion } from './newVersion.js';
import { FabricDetail, FabricEdit, FabricList, StatusBanner } from './screens/fabrics.jsx';
import { FABRIC_TABS } from './screens/fabricPage.jsx';
import { Compare } from './screens/compare.jsx';
import { YarnEdit, YarnList, YarnPage } from './screens/yarns.jsx';
import { RateReview } from './screens/rateReview.jsx';
import { UnitDetail, UnitEdit, UnitList } from './screens/units.jsx';
import { Planner } from './screens/planner.jsx';
import { Settings } from './screens/settings.jsx';
import { Changes } from './screens/changes.jsx';
import { TempRatesPanel, TempRatesStrip } from './screens/tempRates.jsx';
import { SaveChip, SaveStrip } from './saveStatus.jsx';
import { Guide } from './screens/guide.jsx';
import { VideoGuide, WelcomeVideo } from './screens/video.jsx';
import { SearchSheet, SidebarSearch } from './screens/search.jsx';
import { Calculator } from './screens/calculator.jsx';
import { notePlace, openSearch, TAB_PLACES } from './search.js';
import { clearEveryTemp, getIndex } from './store.js';

// 1.39.0: temporary rates (yarn, TPM delta, sale rate, loom RPM) belong to the fabric page they are tried on. They stay
// while that fabric's page, its Edit screen or a Guide page opened from it is on screen; any other move clears them all.
// Closing or reloading the app clears them too (they are kept in memory only, store.js).
export function tempHomeAfter(home, path) {
  const [a, b] = path;
  if (a === 'guide' || a === 'video') return { home, clear: false };
  if (a === 'fabric' && b && b !== 'new') return { home: b, clear: home !== b };
  return { home: null, clear: true };
}
let tempHome = null;
if (typeof window !== 'undefined') {
  tempHome = tempHomeAfter(null, parse(location.hash).path).home;
  // registered after the router's own listener (imported above), so a move the leave guard stops never gets here
  window.addEventListener('hashchange', () => {
    const r = tempHomeAfter(tempHome, parse(location.hash).path);
    tempHome = r.home;
    if (r.clear) clearEveryTemp();
  });
}

// The Temporary rates strip sits inside every top bar, so it stays in view while you scroll (B14).
// 1.47.0: the save indicator sits there too: "Not saved" strips above the temporary rates, the Saving… / Saved chip
// floating just under the bar.
// 1.49.0: the fabric page names the tried figures in its own green bar, so the strip is left out there.
function NavStrips() {
  const [a, b, c] = useRoute().path;
  const onFabricPage = a === 'fabric' && b && b !== 'new' && c !== 'edit';
  return (
    <>
      <SaveStrip />
      {onFabricPage ? null : <TempRatesStrip />}
      <SaveChip />
    </>
  );
}
setNavStrip(NavStrips);

// The Chatbot (1.37.0) loads only when its page is opened; a problem inside it never touches the rest of the app (I9).
let chatModule = null;
function ChatLazy() {
  const [M, setM] = useState(() => chatModule);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (M) return;
    import('./screens/chat.jsx').then((m) => { chatModule = m.default; setM(() => m.default); }).catch(async () => {
      if (!(await openNewVersion())) setErr(missingPartText());
    });
  }, []);
  if (M) return <M />;
  return (
    <Page>
      <NavBar large title="Chatbot" />
      <Empty title={err ? 'The Chatbot could not open' : 'Loading…'} text={err} />
    </Page>
  );
}

function resolve({ path, query }) {
  const [a, b, c] = path;
  switch (a) {
    case 'calc':
      return { tab: 'fabrics', sub: 'calc', modal: true, el: <Calculator key="calc" /> };
    case 'fabric':
      if (b === 'new') return { tab: 'fabrics', modal: true, el: <FabricEdit key="new" /> };
      if (c === 'edit') return { tab: 'fabrics', modal: true, el: <FabricEdit key={`e${b}`} id={b} focus={query.focus} copy={!!query.copy} /> };
      return { tab: 'fabrics', el: <FabricDetail key={b} id={b} query={query} tab={c} /> };
    case 'yarns':
      if (b === 'review') return { tab: 'yarns', sub: 'review', el: <RateReview key={query.fabric || 'all'} query={query} /> };
      return { tab: 'yarns', el: <YarnList /> };
    case 'yarn':
      if (b === 'new' || c === 'edit') return { tab: 'yarns', modal: true, el: <YarnEdit key={`${b}${query.kind || ''}`} id={b} query={query} /> };
      return { tab: 'yarns', el: <YarnPage key={b} id={b} /> };
    case 'units':
      return { tab: 'units', el: <UnitList /> };
    case 'unit':
      if (b === 'new') return { tab: 'units', modal: true, el: <UnitEdit key="new" /> };
      if (c === 'edit') return { tab: 'units', modal: true, el: <UnitEdit key={`e${b}`} id={b} focus={query.focus} /> };
      return { tab: 'units', el: <UnitDetail key={`${b}${query.speedYarn || ''}${query.speedType || ''}`} id={b} query={query} /> };
    case 'ranking':
      // a view of the Fabrics list since 1.49.0; old links and favourites still open it
      return { tab: 'fabrics', el: <FabricList query={{ ...query, view: 'rank' }} /> };
    case 'planner':
      return { tab: 'planner', el: <Planner /> };
    case 'guide':
      return { tab: 'guide', el: <Guide key={b || 'home'} topic={b} /> };
    case 'video':
      return { tab: 'guide', el: <VideoGuide key="video" query={query} /> };
    case 'settings':
      return { tab: 'settings', el: <Settings /> };
    case 'chat':
      return { tab: 'chat', el: <ChatLazy /> };
    case 'changes':
      return { tab: 'settings', el: <Changes key={query.ref || 'all'} query={query} /> };
    case 'fabrics':
      if (b === 'compare') return { tab: 'fabrics', sub: 'compare', el: <Compare key="compare" query={query} /> };
      return { tab: 'fabrics', el: <FabricList query={query} /> };
    default:
      return { tab: 'fabrics', el: <FabricList query={query} /> };
  }
}

// Keys (1.27.0, like the CFM dashboard): / or Ctrl/⌘ K opens the search; 1–5 open the tabs; g then f searches
// fabrics, g then y yarns, g then r yarn rates to review (1.36.0); Esc closes (in the search box). Ctrl/⌘ S presses the Save button of the form on screen.
// Letters and numbers do nothing while you type in a box or a sheet is open.
let gAt = 0;
function onShortcut(e) {
  if (e.defaultPrevented) return;
  const k = e.key || '';
  if ((e.metaKey || e.ctrlKey) && !e.altKey && k.toLowerCase() === 's') {
    const save = [...document.querySelectorAll('.navbar button')].find((b) => b.textContent.trim() === 'Save' && !b.disabled);
    if (save) {
      e.preventDefault();
      save.click();
    }
    return;
  }
  const sheet = document.querySelector('.sheet-layer, .gs-sheet');
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && k.toLowerCase() === 'k') {
    if (sheet && !sheet.classList.contains('gs-sheet')) return;
    e.preventDefault();
    openSearch('');
    return;
  }
  const t = e.target;
  const typing = t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
  if (e.metaKey || e.ctrlKey || e.altKey || typing || sheet) {
    gAt = 0;
    return;
  }
  if (k === '/') {
    e.preventDefault();
    gAt = 0;
    openSearch('');
    return;
  }
  if (k === 'g') {
    gAt = Date.now();
    return;
  }
  if (k === 'r' && gAt && Date.now() - gAt < 1500) {
    // g then r: Yarn rates to review (1.36.0)
    gAt = 0;
    e.preventDefault();
    go('/yarns/review');
    return;
  }
  if (k === 'c' && gAt && Date.now() - gAt < 1500) {
    // g then c: the Chatbot (1.37.0)
    gAt = 0;
    e.preventDefault();
    go('/chat');
    return;
  }
  if ((k === 'f' || k === 'y') && gAt && Date.now() - gAt < 1500) {
    gAt = 0;
    e.preventDefault();
    openSearch(k === 'f' ? 'fabric ' : 'yarn ');
    return;
  }
  gAt = 0;
  if (/^[1-5]$/.test(k)) {
    const id = TAB_PLACES[Number(k) - 1][0];
    e.preventDefault();
    if (location.hash === `#/${id}`) scrollTo(0);
    else tab(`/${id}`);
  }
}

// The place on screen, for Favourites and Recent.
function placeOf(route) {
  const [a, b, c] = route.path;
  const idx = getIndex();
  const t = TAB_PLACES.find(([id]) => id === a);
  if (t && !b) return { id: `t:${a}`, kind: 'Tab', label: t[1], sub: '', go: `/${a}` };
  if (a === 'ranking') return { id: 't:ranking', kind: 'Tab', label: 'Ranking', sub: '', go: '/ranking' };
  if (c && !(a === 'fabric' && FABRIC_TABS.some(([k]) => k === c))) return null;
  if (a === 'fabric' && idx.fabricsById[b]) return { id: `f:${b}`, kind: 'Fabric', label: idx.fabricsById[b].name, go: `/fabric/${b}` };
  if (a === 'yarn' && idx.yarnsById[b]) return { id: `y:${b}`, kind: 'Yarn', label: idx.yarnsById[b].name, go: `/yarn/${b}` };
  if (a === 'unit' && idx.unitsById[b]) return { id: `u:${b}`, kind: 'Unit', label: idx.unitsById[b].name, go: `/unit/${b}` };
  return null;
}

// Connected, but nothing from the Sheet has reached this device yet (first open, or its copy was cleared): every screen
// that reads the master says so. Each used to say its own wrong thing: "Fabric not found. It may have been deleted.",
// "No yarns yet", "No unit has loom groups yet" (1.49.2). The Fabrics list has its own words for it.
// An empty Sheet that has answered once is not "nothing yet": a half-filled New unit form was wiped by one missed check.
const nothingYet = (st) => backendMode() === 'sheet' && !st.status.lastSync && (st.status.loading || !!st.status.error) && !Object.values(st.tables).some((t) => t && t.length);
const needsMaster = ([a, b]) => ['fabric', 'yarns', 'yarn', 'units', 'unit', 'planner', 'chat'].includes(a) || (a === 'fabrics' && b === 'compare');
function FirstLoad({ tabId, loading }) {
  return (
    <Page>
      <NavBar large title={(TAB_PLACES.find(([id]) => id === tabId) || TAB_PLACES[0])[1]} />
      <StatusBanner />
      {loading ? <Empty title="Loading…" text="Getting your fabrics and yarns from the Google Sheet. The first time takes a few seconds." />
        : <Empty title="No copy on this device yet" text="Your fabrics and yarns show here once the Google Sheet answers. The app then keeps a copy on this device for times with no connection." />}
    </Page>
  );
}

export function App() {
  const st = useStore();
  const route = useRoute();
  const wide = useWide();
  useEffect(() => {
    init();
    const stop = startAutoSync();
    window.addEventListener('keydown', onShortcut);
    return () => {
      stop();
      window.removeEventListener('keydown', onShortcut);
    };
  }, []);
  const placeKey = route.path.slice(0, 2).join('/') + (route.path[2] === 'edit' ? '/edit' : '');
  const ready = !st.status.loading;
  useEffect(() => {
    if (ready) notePlace(placeOf(route));
  }, [placeKey, ready]);
  let r = resolve(route);
  if (needsMaster(route.path) && nothingYet(st)) r = { tab: r.tab, sub: r.sub, el: <FirstLoad key="first" tabId={r.tab} loading={st.status.loading} /> };
  return (
    <div class={`shell ${wide ? 'wide' : ''} ${r.modal ? 'no-tabs' : ''}`}>
      {wide ? <Sidebar active={r.tab} sub={r.sub} settingsOpen={r.tab === 'settings'} search={<SidebarSearch />} /> : null}
      {r.el}
      <TempRatesPanel />
      <FixHost />
      {r.modal || wide ? null : <TabBar active={r.tab} />}
      <SearchSheet />
      <ConfirmHost />
      <WelcomeVideo path={route.path} />
      {st.toast ? <div class={`toast ${st.toast.kind === 'error' ? 'error' : ''}`} role="status">{st.toast.message}</div> : null}
      {st.pendingShare ? (
        <div class="toast share" role="status">
          <span>{st.pendingShare.file.name} is ready</span>
          <button type="button" class="text-btn bold" onClick={async () => {
            const p = st.pendingShare;
            setPendingShare(null);
            try {
              await shareFile(p.file, p.title);
            } catch {
              /* user can retry from the export sheet */
            }
          }}>Share</button>
          <button type="button" class="text-btn dismiss" aria-label="Dismiss" onClick={() => setPendingShare(null)}>✕</button>
        </div>
      ) : null}
    </div>
  );
}
