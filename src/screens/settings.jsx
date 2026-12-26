import { useEffect, useState } from 'preact/hooks';
import { aiMeta, aiStatus, canChat, chatRestoreItem, getIndex, getState, listDeleted, me, people, refresh, resetDemo, retrySaves, reviewDaysNow, reviewInfo, saveSettings, setAiSettings, setReviewDays, testConnection, toast, unsentEdits, useStore } from '../store.js';
import { num } from '../calc.js';
import { go } from '../router.js';
import { askConfirm } from '../confirm.js';
import { Button, Field, Icon, NavBar, Page, NumField, Row, Section, Segmented, Sheet, Toggle, useWide, whenText } from '../ui.jsx';
import { HelpButton } from './guide.jsx';
import { exportListXlsx, openWhatsAppText } from '../export/exports.js';
import { computeRows, savedList } from './fabrics.jsx';
import { openSearch } from '../search.js';
import { VIDEO_MINUTES, CHAPTERS } from '../guide/video.js';

export const APP_VERSION = '1.49.2';

// What to send someone so they can open the app on their own phone or laptop.
export function inviteText(person, url, appUrl) {
  return [
    `Hanuman Fabric Database: access for ${person.name}`,
    '',
    `1. Open this link in Safari on iPhone, or Chrome on a laptop:`,
    appUrl,
    '2. On iPhone: Share, then Add to Home Screen, and open the app from the icon.',
    '3. Tap the three dots (on a laptop: Settings and guide), choose Google Sheet and paste these two:',
    '',
    'Web app URL:',
    url,
    '',
    'API key:',
    person.key,
    '',
    '4. Tap Save and reload data.',
    '',
    'This key is only for you. Please do not forward it.',
  ].join('\n');
}

async function copy(text, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('Copy is not available here', 'error');
  }
}

// Owner only: one key per person, so each edit carries a name and one person can be removed alone.
function People() {
  const st = useStore();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [open, setOpen] = useState(null);
  const [rename, setRename] = useState('');
  const [busy, setBusy] = useState('');
  const appUrl = typeof location !== 'undefined' ? `${location.origin}${location.pathname}` : '';

  async function load() {
    setError('');
    try {
      setList(await people.list());
    } catch (e) {
      setError(e.message);
      setList([]);
    }
  }
  useEffect(() => {
    load();
  }, [st.settings.url, st.settings.key]);

  async function add() {
    setBusy('add');
    try {
      const person = await people.add(name);
      setAdding(false);
      setName('');
      await load();
      setRename(person.name);
      setOpen(person);
      toast(`Key made for ${person.name}`);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy('');
  }

  async function saveName() {
    setBusy('rename');
    try {
      const next = await people.rename(open.id, rename);
      setList(next);
      setOpen(next.find((p) => p.id === open.id) || null);
      if (open.id === 'owner') await refresh();
      toast('Name saved');
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy('');
  }

  async function remove() {
    if (!(await askConfirm({ title: `Remove ${open.name}'s access?`, text: 'Their key stops working straight away. Everyone else keeps theirs.', yes: `Remove ${open.name}`, danger: true }))) return;
    setBusy('remove');
    try {
      setList(await people.remove(open.id));
      toast(`${open.name} no longer has access`);
      setOpen(null);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy('');
  }

  const others = (list || []).filter((p) => p.role !== 'owner');
  return (
    <>
      <Section
        header="People with access"
        footer="Each person gets their own key, so their edits carry their name. Removing someone stops only their key. What they already loaded on their phone is cleared the next time it tries to sync."
      >
        {list === null ? <Row label="Loading…" /> : null}
        {error ? <Row label="Couldn't load the list" sub={/Unknown action/.test(error) ? 'The script in your Google Sheet is an older version. Update it first.' : error} /> : null}
        {(list || []).map((p) => (
          <Row
            label={p.role === 'owner' ? `${p.name} (you)` : p.name}
            sub={p.role === 'owner' ? (p.name === 'Owner' ? 'Owner · tap to set your name' : 'Owner') : p.added_at ? `Added ${whenText(p.added_at)}` : 'Editor'}
            onClick={() => {
              setRename(p.name);
              setOpen(p);
            }}
            chevron
          />
        ))}
        {list && !error ? (
          <button type="button" class="add-row" onClick={() => { setName(''); setAdding(true); }}>
            <Icon.plus size={20} />Give someone access
          </button>
        ) : null}
      </Section>

      <Sheet
        open={adding}
        onClose={() => setAdding(false)}
        title="Give someone access"
        footer={<Button busy={busy === 'add'} disabled={!name.trim()} onClick={add}>Make their key</Button>}
      >
        <Section footer={`Their edits will show this name. ${others.length ? `Already on the list: ${others.map((p) => p.name).join(', ')}.` : ''}`}>
          <Field label="Name" value={name} onInput={setName} placeholder="e.g. Ishaan" autofocus />
        </Section>
      </Sheet>

      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? open.name : ''}>
        {open ? (
          <>
            <Section header="Their key" footer={open.role === 'owner' ? 'This is your own key. Use it only on your own devices.' : 'Send the setup message on WhatsApp, or copy it. It has the app link, the web app URL and this key.'}>
              <div class="row"><div class="row-main"><div class="key-text">{open.key}</div></div></div>
              {open.role !== 'owner' ? (
                <Row label="Send setup on WhatsApp" onClick={() => openWhatsAppText(inviteText(open, st.settings.url, appUrl))} chevron />
              ) : null}
              <Row label="Copy setup message" onClick={() => copy(inviteText(open, st.settings.url, appUrl), 'Setup message copied')} chevron />
              <Row label="Copy key only" onClick={() => copy(open.key, 'Key copied')} chevron />
            </Section>
            <Section header="Name" footer="Changes come in under this name from now on. Earlier entries in the change log keep the old one.">
              <Field label="Name" value={rename} onInput={setRename} />
            </Section>
            <div class="actions">
              <Button kind="secondary" busy={busy === 'rename'} disabled={!rename.trim() || rename.trim() === open.name} onClick={saveName}>Save name</Button>
              {open.role !== 'owner' ? (
                <Button kind="danger" busy={busy === 'remove'} onClick={remove}><Icon.trash size={20} /> Remove access</Button>
              ) : null}
            </div>
          </>
        ) : null}
      </Sheet>
    </>
  );
}

// Yarn rate review limit (1.36.0): one number for the whole app, stored with the Sheet. Owner changes it; others see it.
function ReviewDaysSection({ owner }) {
  const days = reviewDaysNow();
  const [v, setV] = useState(String(days));
  const [busy, setBusy] = useState(false);
  useEffect(() => setV(String(days)), [days]);
  const changed = num(v) !== days;
  return (
    <Section header="Yarn rate checks" footer={owner ? `A yarn rate not entered or checked for more than ${days} days gets an amber warning. Whole days, 7 to 365. Every device uses this number.` : 'Only the owner can change this number.'}>
      {owner ? (
        <>
          <NumField label="Review yarn rates after" suffix="days" value={v} onInput={setV} />
          {changed ? (
            <Row label={busy ? 'Saving…' : `Save ${v || '—'} days`} onClick={async () => {
              if (busy) return;
              setBusy(true);
              try {
                await setReviewDays(v);
              } catch (e) {
                toast(e.message, 'error');
              }
              setBusy(false);
            }} chevron />
          ) : null}
        </>
      ) : (
        <Row label="Review yarn rates after" value={`${days} days`} />
      )}
      <Row label="Yarn rates to check" value={String(reviewInfo().list.count)} onClick={() => go('/yarns/review')} chevron />
    </Section>
  );
}

// The Chatbot (1.37.0, section 15), owner only: switches, who may use the assistant, limits, use this month, Recently deleted.
function ChatbotSection({ owner, sheet }) {
  const st = useStore();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [cap, setCap] = useState('');
  const [budget, setBudget] = useState('');
  const [busy, setBusy] = useState('');
  const [deleted, setDeleted] = useState(null);
  const [list, setList] = useState([]);
  const meta = aiMeta();
  async function load() {
    setError('');
    try {
      const r = await aiStatus();
      setStatus(r);
      setCap(String(r.settings.dailyCap));
      setBudget(String(r.settings.monthBudget));
      if (sheet) setList(await people.list());
    } catch (e) {
      setError(e.message);
    }
    try {
      setDeleted(await listDeleted());
    } catch {
      setDeleted([]);
    }
  }
  useEffect(() => { if (owner && canChat()) load(); }, [st.settings.url, st.settings.key, owner]);
  // nothing loaded yet (first sync, no signal, a wrong key): the script's version is not known, so it is not called old
  if (!canChat() && !(st.meta && st.meta.backend) && (st.status.loading || st.status.error)) return <Section header="Chatbot"><Row label={st.status.error ? 'Shown once the Sheet has loaded' : 'Loading…'} /></Section>;
  if (!canChat()) return <Section header="Chatbot"><Row label="Needs backend v17" sub="Update the script in your Google Sheet to use the Chatbot." /></Section>;
  if (!owner) return <Section header="Chatbot" footer="The owner switches the assistant, pictures and deletes through chat on or off."><Row label="Assistant" value={meta.on ? `${meta.left} of ${meta.cap} messages left today` : meta.reason === 'person' ? 'Off for you' : 'Off'} /><Row label="Open the Chatbot" onClick={() => go('/chat')} chevron /></Section>;
  const set = async (patch, done) => {
    setBusy('set');
    try {
      await setAiSettings(patch);
      await load();
      toast(done || 'Saved');
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy('');
  };
  const s = status ? status.settings : null;
  const offFor = new Set((s && s.offFor) || []);
  const modelName = (m) => { const x = String(m || '').match(/(haiku|sonnet|opus)-?(\d+)?-?(\d+)?/i); return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)}${x[2] ? ` ${x[2]}${x[3] ? `.${x[3]}` : ''}` : ''}` : m; };
  return (
    <>
      <Section header="Chatbot" footer={s ? `The assistant reads with Claude (${modelName(s.model)}; a second reading by ${modelName(s.modelRetry)} when needed), paid from your API credit. The Claude key is kept only in the Sheet's script, never on a phone.${s.hasKey ? '' : ' No Claude key yet: add CLAUDE_KEY in the script properties (Extensions → Apps Script → Project Settings).'}` : error || 'Loading…'}>
        <Row label="Open the Chatbot" onClick={() => go('/chat')} chevron />
        {s ? (
          <>
            <Toggle label="Assistant" sub="for everyone with a key; switch people off below" value={s.on} onChange={(v) => set({ on: v }, v ? 'Assistant on' : 'Assistant off: the basic reader stays')} />
            <Toggle label="Pictures" value={s.pictures} onChange={(v) => set({ pictures: v })} />
            <Toggle label="Deletes through chat" value={s.deletes} onChange={(v) => set({ deletes: v })} />
            <NumField label="Messages per person per day" value={cap} onInput={setCap} />
            <NumField label="Monthly budget" prefix="$" value={budget} onInput={setBudget} />
            {num(cap) !== s.dailyCap || num(budget) !== s.monthBudget ? <Row label={busy ? 'Saving…' : 'Save limits'} onClick={() => set({ dailyCap: num(cap), monthBudget: num(budget) }, 'Limits saved')} chevron /> : null}
          </>
        ) : null}
      </Section>
      {s && sheet ? (
        <Section header="Who may use the assistant" footer="Everyone with a key can use it unless switched off here. All use is paid from your credit.">
          {list.map((p) => <Toggle label={p.role === 'owner' ? `${p.name} (you)` : p.name} value={!offFor.has(p.id)} onChange={(v) => { if (p.role === 'owner') return; const next = new Set(offFor); if (v) next.delete(p.id); else next.add(p.id); set({ offFor: [...next] }); }} />)}
        </Section>
      ) : null}
      {status ? (
        <Section header={`Use in ${monthName(status.month)}`} footer={`$${status.monthUsd.toFixed(2)} of $${s.monthBudget} this month.`}>
          {Object.keys(status.usage).length ? Object.entries(status.usage).map(([who, u]) => <Row label={(list.find((p) => p.id === who) || {}).name || who} value={`${u.messages} messages`} valueSub={`$${u.usd.toFixed(3)}`} />) : <Row label="No assistant use yet this month" />}
        </Section>
      ) : null}
      <Section header="Recently deleted" footer="Deleted fabrics and yarns can be restored for 30 days. Photo files stay until then.">
        {deleted === null ? <Row label="Loading…" /> : null}
        {deleted && !deleted.length ? <Row label="Nothing deleted in the last 30 days" /> : null}
        {(deleted || []).map((d) => (
          <Row label={d.name} sub={`${d.kind} · ${whenText(d.when) || d.when.slice(0, 10)} · ${d.who}${d.from === 'page' ? '' : ' · via chat'}`} value={d.state === 'restored' ? 'Restored' : busy === d.deleteId ? 'Restoring…' : undefined} onClick={d.state === 'restored' ? undefined : async () => {
            if (!(await askConfirm({ title: `Restore ${d.name}?`, text: 'Everything it had goes back as it was.', yes: `Restore ${d.name}` }))) return;
            setBusy(d.deleteId);
            try {
              const r = await chatRestoreItem(d.deleteId);
              toast(`Restored ${r.label}${r.leftOut && r.leftOut.length ? ` (left out: ${r.leftOut.join(', ')})` : ''}`);
              setDeleted(await listDeleted());
            } catch (e) {
              toast(e.message, 'error');
            }
            setBusy('');
          }} chevron={d.state !== 'restored'} />
        ))}
      </Section>
    </>
  );
}

// "2026-12" → "December 2026"
const monthName = (m) => { const d = new Date(`${m}-01T00:00:00`); return Number.isNaN(d.getTime()) ? m : d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }); };

export function Settings() {
  const st = useStore();
  const wide = useWide();
  const [mode, setMode] = useState(st.settings.mode || 'demo');
  const [url, setUrl] = useState(st.settings.url || '');
  const [key, setKey] = useState(st.settings.key || '');
  const [busy, setBusy] = useState('');
  const dirty = mode !== st.settings.mode || url !== st.settings.url || key !== st.settings.key;

  async function test() {
    setBusy('test');
    try {
      const r = await testConnection(url.trim(), key.trim());
      toast(`Connected to ${r.spreadsheetName || 'your Sheet'}`);
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy('');
  }

  async function apply() {
    if (mode === 'sheet' && (!url.trim() || !key.trim())) {
      toast('Paste the web app URL and the API key first', 'error');
      return;
    }
    // 1.47.0: edits waiting for this Sheet are never sent to another one
    const waiting = unsentEdits();
    if (waiting && (mode !== 'sheet' || url.trim() !== st.settings.url) && !(await askConfirm({ title: `${waiting} change${waiting === 1 ? ' is' : 's are'} not saved yet`, text: `${waiting === 1 ? 'It is' : 'They are'} on this device, waiting to go to your current Google Sheet. Switching ${mode === 'sheet' ? 'to another Sheet' : 'to demo data'} throws ${waiting === 1 ? 'it' : 'them'} away.`, yes: 'Throw away and switch', danger: true }))) return;
    setBusy('save');
    await saveSettings({ mode, url: url.trim(), key: key.trim() });
    setBusy('');
    const failed = mode === 'sheet' && getState().status.error; // the settings are saved, but the Sheet did not answer
    if (failed) toast(failed, 'error');
    else toast(mode === 'sheet' ? 'Using your Google Sheet' : 'Using demo data');
  }

  async function exportList() {
    setBusy('export');
    try {
      const idx = getIndex(), { rows, unit } = savedList(idx, reviewInfo(idx).fabrics);
      if (rows.length) await exportListXlsx(rows, idx, unit);
      else toast('The list is empty. Clear its search and filters first.', 'error');
    } catch (e) {
      toast(e.message, 'error');
    }
    setBusy('');
  }

  const who = me();
  const editor = !!who && who.role !== 'owner';
  const sync = st.status.lastSync ? new Date(st.status.lastSync).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
  return (
    <Page cls="k-narrow">
      <NavBar title={wide ? 'Settings and guide' : 'More'} backLabel="Fabrics" backTo="/fabrics" right={<HelpButton screen="settings" />} />
      {wide ? null : (
        <Section header="Tools">
          <Row lead={<Icon.search size={20} />} label="Search everything" sub="Fabrics, yarns, units and screens" onClick={() => openSearch('')} chevron />
          <Row lead={<Icon.calc size={20} />} label="Quick calculator" onClick={() => go('/calc')} chevron />
          <Row lead={<Icon.compare size={20} />} label="Compare spindles" onClick={() => go('/fabrics/compare')} chevron />
          <Row lead={<Icon.share size={20} />} label="Export the fabrics list" sub="Excel, with the search and filters you left on" onClick={exportList} value={busy === 'export' ? <span class="spinner" /> : undefined} chevron />
        </Section>
      )}
      <Section header="Learn">
        <Row label="Video guide" sub={`A ${VIDEO_MINUTES} minute tour in ${CHAPTERS.length} chapters`} onClick={() => go('/video')} chevron />
        <Row label="Guide" sub="How every screen works, in plain words" onClick={() => go('/guide')} chevron />
        <Row label="What's new" sub={`Version ${APP_VERSION}`} onClick={() => go('/guide/new')} chevron />
      </Section>

      <ReviewDaysSection owner={st.settings.mode !== 'sheet' || (who && who.role === 'owner')} />

      <Section header="Your Google Sheet">
        <Row label="Connected to" value={st.settings.mode === 'sheet' ? st.meta.spreadsheetName || 'Google Sheet' : 'Demo data'} />
        {who ? <Row label="Signed in as" value={who.name} valueSub={who.role === 'owner' ? 'Owner' : 'Editor'} /> : null}
        <Row label="Last checked" value={sync} />
        {st.settings.mode === 'sheet' ? (
          <Row
            label="Copy on this device"
            sub={`${st.copy && st.copy.at ? `Saved ${new Date(st.copy.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not saved yet'}. ${st.copy && st.copy.ok === false ? `Couldn't save the latest copy: ${st.copy.error}` : st.copy && st.copy.at ? 'Shown at once when the app opens, and when there is no signal.' : 'Open the app once with a signal to keep a copy.'}`}
          />
        ) : null}
        {st.settings.mode === 'sheet' && st.save.pending ? (
          <Row label="Not saved yet" value={`${st.save.pending} change${st.save.pending === 1 ? '' : 's'}`} sub={st.save.error ? `${st.save.error} Kept on this device and sent by itself.` : 'Being sent now'} onClick={() => retrySaves()} chevron />
        ) : null}
        {st.status.error ? <Row label="Last error" sub={st.status.error} /> : null}
        <Row label="Reload from the Sheet" onClick={async () => { setBusy('refresh'); await refresh(); setBusy(''); const failed = getState().status.error; toast(failed || 'Reloaded', failed ? 'error' : 'info'); }} value={busy === 'refresh' ? <span class="spinner" /> : undefined} chevron />
        {st.settings.mode === 'sheet' ? <Row label="Recent changes" sub="Who added, changed or deleted what" onClick={() => go('/changes')} chevron /> : null}
        {/* the Sheet and folders sit in the owner's Drive; other people can't open them */}
        {editor ? null : (
          <>
            {st.meta.spreadsheetUrl ? <Row label="Open the Google Sheet" onClick={() => window.open(st.meta.spreadsheetUrl, '_blank')} chevron /> : null}
            {st.meta.photosFolderUrl ? <Row label="Open the photos folder" onClick={() => window.open(st.meta.photosFolderUrl, '_blank')} chevron /> : null}
            {st.meta.exportsFolderUrl ? <Row label="Open the exports folder" onClick={() => window.open(st.meta.exportsFolderUrl, '_blank')} chevron /> : null}
          </>
        )}
      </Section>

      {who && who.role === 'owner' && st.settings.mode === 'sheet' ? <People /> : null}

      <ChatbotSection owner={st.settings.mode !== 'sheet' || (who && who.role === 'owner')} sheet={st.settings.mode === 'sheet'} />

      <Section header="Data source" footer={mode === 'demo' ? 'Demo keeps sample data on this device only. Nothing reaches your Drive.' : 'Paste the URL and key shown after deploying the script in your Sheet (see SETUP.md).'}>
        <div class="row"><div class="fill"><Segmented label="Data source" options={[{ value: 'demo', label: 'Demo data' }, { value: 'sheet', label: 'Google Sheet' }]} value={mode} onChange={setMode} /></div></div>
        {mode === 'sheet' ? (
          <>
            <Field label="Web app URL" value={url} onInput={setUrl} placeholder="https://script.google.com/…/exec" type="url" />
            <Field label="API key" value={key} onInput={setKey} placeholder="From the Sheet's menu" />
          </>
        ) : null}
      </Section>
      <div class="actions">
        {mode === 'sheet' ? <Button kind="secondary" busy={busy === 'test'} onClick={test} disabled={!url || !key}>Test connection</Button> : null}
        <Button busy={busy === 'save'} disabled={!dirty} onClick={apply}>{dirty ? 'Save and reload data' : 'Saved'}</Button>
      </div>

      <Section header="Data" footer="Bulk import: paste rows straight into the Sheet's tabs, keeping the header row. The app picks them up on the next reload.">
        <Row label="Export all fabrics to Excel" onClick={async () => {
          try {
            await exportListXlsx(computeRows(getIndex()), getIndex(), null);
          } catch (e) {
            toast(e.message, 'error');
          }
        }} chevron />
        {st.settings.mode !== 'sheet' ? (
          <Row label="Reset demo data" danger onClick={async () => {
            if (!(await askConfirm({ title: 'Reset demo data?', text: 'The demo data on this device goes back to the original sample.', yes: 'Reset demo data', danger: true }))) return;
            await resetDemo();
            toast('Demo data reset');
          }} />
        ) : null}
      </Section>

      <Section header="About" footer="₹ per pick = (sale rate − yarn cost with shortage − outside warping − finishing) ÷ picks. With VATAV, the VATAV discount is also taken off the sale rate. Profit per pick = ₹ per pick with VATAV − the unit's cost per pick.">
        <Row label="Version" value={APP_VERSION} />
        {wide ? (
          <Row label="Install on this laptop" sub="In Chrome or Edge, click the install icon at the right of the address bar. The app then opens in its own window." />
        ) : (
          <Row label="Add to Home Screen" sub="In Safari: Share, then Add to Home Screen. The app then opens full-screen." />
        )}
        <Row label="Phone and laptop" sub="Every device reads and writes the same Google Sheet. The app reloads it when you come back to it and every minute while it is open. Each edit is saved under the name of the key that made it." />
      </Section>
    </Page>
  );
}
