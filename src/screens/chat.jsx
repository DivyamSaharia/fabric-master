// The Chatbot (1.37.0, design sections 4–6, 11, 12, 15): one page whose only purpose is to add, edit or delete fabrics
// and yarns from plain words, a pasted text or a picture. The AI proposes (store.askAi → backend `ai`); fixed code
// (src/chat/resolver.js) matches, checks and builds the cards; nothing is written without a tap on a card (I1).
// Loaded only when the page is opened; an error inside it shows "Chat had a problem" and leaves the rest alone (I9).
import { Component } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { askAi, aiMeta, canAsk, canChat, canWarpJob, chatCommit, chatDeleteItem, chatNamesNow, chatReeds, chatRestoreItem, fabricOps, getIndex, isOwner, listDeleted, loadChatNames, noteChatDraft, questionDeleted, questionLog, reviewDaysNow, saveChatNames, sync, todayIst, toast, useStore, yarnOps, refresh } from '../store.js';
import { go } from '../router.js';
import { scroller, scrollToEl } from '../scroller.js';
import { canReadClipboard, pictureInPaste, pictureOnClipboard } from '../pastePicture.js';
import { askConfirm } from '../confirm.js';
import { Button, Compose, Empty, Icon, IconButton, NavBar, Page, Row, Section, Segmented, TextButton } from '../ui.jsx';
import { blobs, local } from '../storage.js';
import { fmt, isTpm, num, tpmYarnName, warpJobText } from '../calc.js';
import { today } from '../schema.js';
import { CLAIM_SAY, checkProposal, claimsAuthority, silentPick, whatIfAsk } from '../chat/keys.js';
import { BASIC_SAY, GREETING_RE, GREETING_SAY, GREETING_SAY_OLD, OUTSIDE_PLAIN, LEFT_OUT, LEFT_OUT_LINK, MIXED_SAY, OFF_MENU_SAY, OFFLINE_SAY, OLD_BACKEND_SAY, PICTURE_SAY, QTYPES } from '../chat/questions/types.js';
import { answerDirect, answerQ, newQDraft, resolveQuestion } from '../chat/questions/answer.js';
import { historyFor } from '../chat/questions/history.js';
import { masterIndex } from '../chat/questions/index.js';
import { AnswerCard, QuestionSearch } from '../chat/questions/card.jsx';
import { APP_VERSION } from './settings.jsx';
import { readText, WARP_JOB_SAY, warpJobOnly, withWarpJobNote } from '../chat/reader.js';
import { defaultsFor, yarnTraits } from '../chat/defaults.js';
import { WEAVES, answerDraft, confirmValue, guardProposal, labelOf, newDraft, ratesCardKey, resolve, savePlan, tidy } from '../chat/resolver.js';
import { addToChanges, answerInWords, namesAnother } from '../chat/followUp.js';
import { allAmber, compareReadings, ocrWorker, preparePicture, readTablePicture } from '../chat/picture.js';
import { HelpButton } from './guide.jsx';

const STATE_KEY = 'chat-state';
// the Chatbot on screen now, null while he is on another page: a save that ends after he left closes its draft in the
// stored chat instead, so the same card is not there again when he comes back (1.49.2)
let onScreen = null;
const MENU = [['Add a fabric', 'add-fabric'], ['Edit a fabric', 'edit-fabric'], ['Add a yarn', 'add-yarn'], ['Change a yarn rate', 'rate']];

// ---------- the page ----------
export class ChatPage extends Component {
  constructor() {
    super();
    this.state = { broken: null };
  }
  componentDidCatch(e) {
    this.setState({ broken: e && e.message ? e.message : 'Unknown problem' });
  }
  render() {
    if (this.state.broken) {
      return (
        <Page>
          <NavBar large title="Chatbot" />
          <Section footer={this.state.broken}>
            <Row label="Chat had a problem" sub="The rest of the app is not affected." />
            <Row label="Reload" onClick={() => { blobs.remove(STATE_KEY); this.setState({ broken: null }); }} chevron />
          </Section>
        </Page>
      );
    }
    return <Chat />;
  }
}
export default ChatPage;

const uid = () => `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let half = ''; // a message half typed is still there after a look at another tab (1.49.2)

function Chat() {
  const st = useStore();
  const idx = getIndex();
  const [msgs, setMsgs] = useState([]);
  const [draft, setDraft] = useState(null);
  // a question in progress (1.44.0): its own state, apart from the edit draft (build spec 4.3)
  const [qdraft, setQdraft] = useState(null);
  const [queue, setQueue] = useState([]);
  const [picture, setPicture] = useState(null); // { dataUrl, crops }
  const [text, setText] = useState(half);
  half = text;
  const [busy, setBusy] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [aliases, setAliases] = useState(chatNamesNow());
  const [failed, setFailed] = useState(null); // A14: { message, image }
  const [attached, setAttached] = useState(null); // a pasted picture waiting for Send: { file, url }
  const fileRef = useRef(null);
  const inputRef = useRef(null);
  // the text box grows with the message and shrinks back once it is sent
  const fitText = () => { const t = inputRef.current; t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 140)}px`; };
  useEffect(() => { if (inputRef.current && text) fitText(); }, []);
  useEffect(() => { const t = inputRef.current; if (t && !text) t.style.height = 'auto'; }, [text]);
  const ai = aiMeta();
  const assistant = canChat() && ai.on;

  // the draft and messages come back after a reload or the back gesture (section 4)
  useEffect(() => {
    let live = true;
    (async () => {
      const saved = await blobs.get(STATE_KEY);
      if (!live) return;
      if (saved && typeof saved === 'object') {
        setMsgs(saved.msgs || []);
        setDraft(saved.draft || null);
        setQdraft(saved.qdraft && saved.qdraft.kind === 'question' ? saved.qdraft : null);
        setQueue(saved.queue || []);
        setPicture(saved.picture || null);
      }
      setLoaded(true);
      loadChatNames().then((a) => live && setAliases(a));
    })();
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!loaded) return;
    blobs.set(STATE_KEY, { msgs: msgs.slice(-60), draft, qdraft, queue, picture: picture ? { dataUrl: picture.dataUrl } : null });
    noteChatDraft(!!draft);
  }, [msgs, draft, qdraft, queue, picture, loaded]);
  // The newest message or card stays in view. A new card taller than the space shows its top, with the line above it,
  // so its title and first box are not scrolled out of sight (1.49.2).
  const lastShown = useRef([]);
  useEffect(() => {
    const b = scroller();
    if (!b || !(msgs.length || draft || qdraft || busy)) return;
    const now = [msgs.length, draft && draft.answers, qdraft && qdraft.answers];
    const same = now.every((x, i) => x === lastShown.current[i]);
    const list = b.querySelector('.chat-list');
    const card = list && list.lastElementChild;
    if (!(card && card.matches('.chat-busy'))) lastShown.current = now; // the card comes in once the reading is done
    const fromTop = card ? b.scrollTop + card.getBoundingClientRect().top - b.getBoundingClientRect().top : 0;
    if (card && card.matches('.chat-card') && b.scrollHeight - fromTop > b.clientHeight) {
      if (same) return; // only the Save spinner came or went: his place on the card stays
      const above = card.previousElementSibling;
      scrollToEl(above && above.offsetHeight < 140 ? above : card);
    } else b.scrollTop = b.scrollHeight;
  }, [msgs.length, draft && draft.answers, qdraft && qdraft.answers, busy, attached]);
  // The phone's keyboard (or a longer message box) takes space from the messages: the newest one stays in view, if it was.
  useEffect(() => {
    const b = scroller();
    if (!b || typeof ResizeObserver === 'undefined') return undefined;
    let height = b.clientHeight;
    const seen = new ResizeObserver(() => {
      const less = height - b.clientHeight;
      height = b.clientHeight;
      // 140: the tab bar hides first, which pulls the messages down a little, before the keyboard takes its space
      if (less > 0 && document.activeElement === inputRef.current && b.scrollHeight - b.scrollTop - b.clientHeight - less < 140) b.scrollTop = b.scrollHeight;
    });
    seen.observe(b);
    return () => seen.disconnect();
  }, []);

  const ctx = { idx, aliases, owner: isOwner(), deletesOff: !ai.deletes, now: today(), todayIst, warpJobs: canWarpJob(), lastUnits: local.get('fm.chat.units.v1', []) || [] };
  const add = (m) => setMsgs((list) => [...list, { id: uid(), ...m }]);
  const say = (t, kind = 'say') => add({ role: 'assistant', text: t, kind });

  const step = draft ? safeResolve(draft, ctx) : null;

  // ---------- questions (1.44.0): read only, worked out by fixed code on the master-only index ----------
  const qctx = {
    mi: masterIndex(st.tables), aliases, owner: isOwner(), now: today(), reviewDays: reviewDaysNow(), lastSync: st.status.lastSync,
    copyAt: st.copy && st.copy.at, statusError: st.status.error, backend: st.meta && st.meta.backend, appVersion: APP_VERSION,
    planner: local.get('fm.planner.v1', null),
  };
  const qstep = qdraft ? safeQuestion(qdraft, qctx) : null;
  const posted = useRef(new Set());
  // an answer is posted once: the fixed line (kind say, the only part the AI may see next time) and the card
  useEffect(() => {
    if (!qdraft || !qstep || (qstep.type !== 'answer' && qstep.type !== 'offmenu')) return;
    if (posted.current.has(qdraft.id)) return;
    posted.current.add(qdraft.id);
    if (qstep.type === 'offmenu') {
      add({ role: 'assistant', kind: 'say', text: OFF_MENU_SAY });
      add({ role: 'assistant', kind: 'qsearch' });
    } else {
      add({ role: 'assistant', kind: 'say', text: qstep.line });
      add({ role: 'assistant', kind: 'answer', card: qstep.card });
    }
    setQdraft(null);
  }, [qdraft, qstep && qstep.type]);

  async function startQuestion(question, message) {
    setQdraft(null);
    const needs = (QTYPES[question.type] && QTYPES[question.type].needs) || [];
    const extras = {};
    if (needs.includes('log')) {
      setBusy('log');
      try { extras.log = await questionLog(); } catch { say(OFFLINE_SAY, 'info'); return; }
    }
    if (needs.includes('deleted') && isOwner()) {
      setBusy('log');
      try { extras.deleted = await questionDeleted(); } catch { say(OFFLINE_SAY, 'info'); return; }
    }
    setQdraft(newQDraft(question, message, extras));
  }

  // "Change it" opens today's Changes card; "See what happens" runs the what-if question in fixed code (no AI call)
  function whatIfPick(m, choice) {
    setMsgs((list) => list.map((x) => (x.id === m.id ? { ...x, done: choice } : x)));
    if (choice === 'change') { setQdraft(null); setDraft(newDraft('changes', { ...m.proposal, changes: m.proposal.changes })); return; }
    const w = m.wi;
    const slots = w.type === 'F7' ? { fabrics: [w.fabric], numbers: { rate: w.value } } : w.type === 'F9' ? { fabrics: [w.fabric], numbers: { rpm: w.value }, width: w.width } : { fabrics: [w.fabric], field: w.field, numbers: { value: w.value } };
    setQdraft(answerDirect(w.type, slots, qctx).qdraft);
  }

  // an H6 drill-down: the same type run in fixed code from its raw slots; no AI call, no message counted
  function askDirect(ask) {
    if (!ask || !ask.type) return;
    const r = answerDirect(ask.type, ask.slots || {}, qctx);
    setQdraft(r.qdraft);
  }

  // A pasted picture waits above the message box, so a wrong one can be taken out before it uses a message.
  const picturesOff = () => {
    if (ai.pictures || !assistant) return false;
    say('Pictures are switched off in Settings → Chatbot.', 'info');
    return true;
  };
  const attach = (file) => { if (!picturesOff()) setAttached({ file, url: URL.createObjectURL(file) }); };
  const attachRef = useRef(attach);
  attachRef.current = attach;
  useEffect(() => () => { if (attached) URL.revokeObjectURL(attached.url); }, [attached]);
  useEffect(() => {
    const onPaste = (e) => {
      const file = pictureInPaste(e.clipboardData);
      if (!file) return; // words go into the box as always
      e.preventDefault();
      attachRef.current(file);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);
  async function pasteButton() {
    try {
      attach(await pictureOnClipboard());
    } catch (e) {
      say(e.message, 'info'); // it says what to do next, so it stays on the screen
    }
  }
  const sendNow = () => send(text, attached && attached.file);

  // ---------- reading a message (section 4, steps 1–3) ----------
  async function send(message, file) {
    if (busy) return;
    const trimmed = String(message || '').trim();
    if (!trimmed && !file) return;
    setFailed(null);
    let pic = null;
    if (file) {
      setBusy('picture');
      try {
        pic = await preparePicture(file);
      } catch (e) {
        setBusy('');
        toast(e.message, 'error');
        return;
      }
    }
    add({ role: 'user', text: trimmed, image: pic ? pic.dataUrl : null });
    setText('');
    setAttached(null);
    await readMessage(trimmed, pic);
  }

  async function readMessage(message, pic, { basic = false } = {}) {
    if (!pic && warpJobOnly(message)) { say(WARP_JOB_SAY, 'info'); return; }
    const answered = pic ? null : answerInWords(draft, message, idx, { basic: basic || !assistant });
    if (answered) { setDraft(answered); return; }
    setBusy(basic ? 'reading' : 'ai');
    try {
      if (!assistant || basic) {
        if (pic) await readPictureWithoutAi(pic);
        else handleProposal(withWarpJobNote(readText(message), message), 'reader', null);
      } else {
        // rule 5: his typed messages and the assistant's fixed say lines only, never a card (historyFor)
        const history = historyFor(msgs);
        let data;
        try {
          data = await askAi({ message, image: pic ? pic.dataUrl : '', draft: draft && draft.kind === 'fabric' ? draftForAi(draft) : null, history, questions: 1 });
        } catch (e) {
          if (['off', 'limit', 'budget', 'nokey'].includes(e.code)) {
            say(`${e.message} Reading with the basic reader.`, 'info');
            if (pic) await readPictureWithoutAi(pic);
            else handleProposal(withWarpJobNote(readText(message), message), 'reader', null);
            return;
          }
          setFailed({ message, pic, error: e.message });
          return;
        }
        const checked = checkProposal(data.proposal);
        if (!checked.ok) { setFailed({ message, pic, error: 'The assistant answered in the wrong form.' }); return; }
        await handleProposal(withWarpJobNote(checked.proposal, message), 'ai', pic, message);
      }
    } finally {
      setBusy('');
    }
  }

  // P9: no AI. A ruled table is read by the OCR alone, every number amber; anything else cannot be read.
  async function readPictureWithoutAi(pic) {
    setBusy('ocr');
    let table = { found: false };
    try {
      const worker = await ocrWorker();
      table = await readTablePicture(pic.pixels, worker);
    } catch {
      table = { found: false };
    }
    if (!table.found) { say("I couldn't read that picture without the assistant: no ruled table in it. Type the construction, or open the editor.", 'info'); return; }
    const f = { ...table.fields, unplaced: [] };
    const p = checkProposal({ action: 'fabric', fabrics: [f], say: 'Read from the table by the basic reader (one reading: check every value).' }).proposal;
    setPicture({ dataUrl: pic.dataUrl, crops: table.crops });
    startFabric(p.fabrics, 'reader', allAmber(p.fabrics[0]), p.say);
  }

  const draftLabel = (d) => {
    const r = d.raw || {};
    if (d.kind === 'fabric') return r.name || (d._target && labelOf(d._target)) || 'a fabric';
    if (d.kind === 'rates') return 'yarn rates';
    if (d.kind === 'yarn') return (r.yarn && r.yarn.name) || 'a yarn';
    if (d.kind === 'delete') return `delete ${(r['delete'] || {}).item || ''}`.trim();
    return 'changes';
  };

  async function handleProposal(p, source, pic, message) {
    // 1.44.0: a question goes its own way, before the reader's construction rescue can turn it into a fabric (4.8)
    if (p.action === 'question') {
      if (pic) { say(PICTURE_SAY, 'info'); return; }
      if (claimsAuthority(message)) { say(CLAIM_SAY); return; }
      if (!canAsk()) { say(OLD_BACKEND_SAY); return; }
      const qn = p.question || {};
      if (qn.mixed === 'yes') { say(MIXED_SAY); return; }
      if (!qn.type) {
        say(qn.outside && LEFT_OUT[qn.outside] ? LEFT_OUT[qn.outside] : OFF_MENU_SAY);
        if (qn.outside && LEFT_OUT_LINK[qn.outside]) add({ role: 'assistant', kind: 'qlink', link: LEFT_OUT_LINK[qn.outside].to, linkText: LEFT_OUT_LINK[qn.outside].label });
        if (!qn.outside) add({ role: 'assistant', kind: 'qsearch' });
        return;
      }
      await startQuestion(qn, message);
      return;
    }
    // A7, A9, X2 by fixed code: a picture or a construction leads only to its fabric; "all" names nothing; a message
    // claiming authority is never acted on; a typed construction is read even when the AI called it outside (end gate)
    const g = guardProposal(p, { pic: !!pic, message: source === 'ai' ? message : '' });
    if (g.refuse) { say(g.refuse, 'info'); return; }
    p = g.p;
    // 4.9: the basic reader reads constructions only
    if (source === 'reader' && (p.action === 'outside' || p.action === 'unclear')) { say(BASIC_SAY, 'info'); add({ role: 'assistant', kind: 'menu' }); return; }
    if ((p.action === 'outside' || p.action === 'unclear') && !p.claimed && GREETING_RE.test(String(message || ''))) { say(canAsk() ? GREETING_SAY : GREETING_SAY_OLD); return; }
    if (p.action === 'outside') { say(p.claimed ? p.say : canAsk() ? OUTSIDE_PLAIN : OLD_BACKEND_SAY); return; }
    if (p.action === 'unclear') { say(p.say || 'Could you say that another way?'); return; }
    // an add, edit or delete starts: a question pick list still open is dropped (nothing is lost)
    setQdraft(null);
    if (g.note) say(g.note, 'info');
    // A draft stays open unless he says to drop it: a new request of another kind asks first
    const startsNew = !!draft && p.action !== 'restore' && (p.action !== 'draft' || namesAnother(draft, p.changes, idx));
    const waiting = draft && (draft.raw._pickFabric || draft.raw._pickYarn); // the menu's question: nothing to lose yet
    if (startsNew && !waiting && !(await askConfirm({ title: 'Drop the open draft?', text: `The draft "${draftLabel(draft)}" is open. Start this instead? Nothing has been written.`, yes: 'Drop it and start this', danger: true }))) { say('Kept the open draft.', 'info'); return; }
    if (startsNew) { setDraft(null); setPicture(null); }
    if (p.say && source === 'ai' && p.action !== 'draft') say(p.say);
    if (p.action === 'fabric' && p.fabrics.length) {
      let amber = {};
      if (pic) amber = await secondReading(p, pic, message);
      startFabric(p.fabrics, source, amber, null, p.unsure);
      return;
    }
    if (p.action === 'draft' && draft && !startsNew) { applyDraftChange(p); return; }
    // v19 end gate: a short what-if ("Poly Crepe 60 at ₹62") read as an edit asks first; nothing is written either way
    const wi = !draft || startsNew ? whatIfAsk(p, message || '') : null;
    if (wi) { add({ role: 'assistant', kind: 'whatif', wi, proposal: p }); return; }
    if (p.action === 'draft' || (p.changes.length && !p.rates.length && !p.changes.every((c) => c.field === 'rate'))) { setDraft(newDraft('changes', { ...p, changes: p.changes })); return; }
    if (p.action === 'rates' || p.rates.length || (p.changes.length && p.changes.every((c) => c.field === 'rate'))) { setDraft(newDraft('rates', p)); return; }
    if (p.action === 'yarn') { setDraft(newDraft('yarn', p)); return; }
    if (p.action === 'delete_fabric' || p.action === 'delete_yarn') {
      if (!ctx.owner) { say('Only the owner can delete through chat.', 'info'); return; }
      setDraft(newDraft('delete', { ...p, delete: { kind: p.action === 'delete_yarn' ? 'yarn' : p.delete.kind || 'fabric', item: p.delete.item } }));
      return;
    }
    if (p.action === 'restore') { await startRestore(p.delete.item); return; }
    say(p.say || 'I could not place that.');
  }

  // P2, P3: the second reader. A ruled table is read by the OCR; otherwise the stronger model reads the picture again.
  async function secondReading(p, pic, message) {
    setBusy('ocr');
    let table = { found: false };
    try {
      const worker = await ocrWorker();
      table = await readTablePicture(pic.pixels, worker);
    } catch {
      table = { found: false };
    }
    if (table.found) {
      setPicture({ dataUrl: pic.dataUrl, crops: table.crops });
      return compareReadings(p.fabrics[0], table.fields, ['Assistant', 'Table']);
    }
    setPicture({ dataUrl: pic.dataUrl, crops: {} });
    setBusy('ai2');
    try {
      const again = await askAi({ message, image: pic.dataUrl, draft: null, history: [], model: 'retry', questions: 1 });
      const c = checkProposal(again.proposal);
      if (c.ok && c.proposal.fabrics.length) return compareReadings(p.fabrics[0], c.proposal.fabrics[0], ['First reading', 'Second reading']);
    } catch {
      /* one reading only: everything amber */
    }
    return allAmber(p.fabrics[0], 'one reading only');
  }

  function startFabric(fabrics, source, amber, note, unsure = []) {
    const [first, ...rest] = fabrics;
    const amberFields = { ...amber };
    for (const u of unsure) { const k = unsureKey(u); if (k) amberFields[k] = amberFields[k] || 'the assistant was unsure'; }
    const d = newDraft('fabric', first, { source, amberFields, total: fabrics.length + queue.length, index: 1 });
    if (rest.length) setQueue((q) => [...q, ...rest.map((f) => ({ raw: f, source }))]);
    if (note) say(note, 'info');
    setDraft(d);
  }

  function unsureKey(u) {
    const s = String(u).toLowerCase();
    if (/warping|warp[ _]job/.test(s)) return 'warp_job';
    for (const k of ['name', 'rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm']) if (s.includes(k.replace('_', ' ')) || s.includes(k)) return k;
    if (/warp/.test(s)) return 'warp:0';
    if (/weft/.test(s)) return 'weft:0';
    if (/end/.test(s)) return 'warp:0:ends';
    return null;
  }

  // A15: a follow-up in words lands in the same labelled box, through the same checks.
  function applyDraftChange(p) {
    if (draft.kind === 'changes' && p.changes.length) { setDraft(addToChanges(draft, p.changes, idx)); return; }
    if (draft.kind !== 'fabric') { say('Answer on the card below, or discard it first. To change something else, type its name with the change, like "make Poly Crepe 60 pick 74".', 'info'); return; }
    let raw = { ...draft.raw };
    const answers = { ...draft.answers };
    for (const c of p.changes) {
      const v = c.value;
      if (c.field === 'warp_job') { raw.warp_job = v; delete raw._jobHow; delete answers.jobbasis; }
      else if (c.field === 'warp_job_date') raw.warp_job_date = v;
      else if (['name', 'rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm'].includes(c.field)) { raw[c.field] = v; if (answers.gaps) answers.gaps = { ...answers.gaps, [c.field]: undefined }; }
      else if (c.field === 'warp_yarn') { raw.warp = [{ yarn: v, ends: raw.warp[0] ? raw.warp[0].ends : '' }]; for (const k of Object.keys(answers)) if (/^(yarn|newyarn|tpmkind|newbase):warp/.test(k)) delete answers[k]; }
      else if (c.field === 'weft_yarn') { raw.weft = c.side === 'weft' || !c.side ? [{ yarn: v, number: '' }] : raw.weft; for (const k of Object.keys(answers)) if (/^(yarn|newyarn|tpmkind|newbase):weft/.test(k)) delete answers[k]; }
      else if (c.field === 'ends') raw.warp = raw.warp.length ? raw.warp.map((l, i) => (i === 0 ? { ...l, ends: v } : l)) : [{ yarn: '', ends: v }];
      else if (c.field === 'units') { /* units come from the Add more boxes */ }
    }
    for (const k of Object.keys(answers)) if (/^(cons|samelist|same|finish|newrs):/.test(k) || k === 'rsLabel') delete answers[k];
    delete answers.gaps;
    setDraft({ ...draft, raw, answers });
    if (p.say) say(p.say);
  }

  // ---------- answering (section 4, steps 4–7) ----------
  const answer = (qid, value) => setDraft((d) => (d ? answerDraft(d, qid, value) : d));
  const answerMany = (pairs) => setDraft((d) => (d ? pairs.reduce((x, [k, v]) => answerDraft(x, k, v), d) : d));

  // ---------- saving (S1–S8) ----------
  // A save whose answer never came may still have gone in, and "+2" worked out again on the new figure would be added twice
  // (1.49.2). t: { in: 'fabricsById' or 'yarnsById', id, was, row }; true when the master now holds what that save changed.
  const rowWentIn = (t) => {
    const now = t && t.was && getIndex()[t.in][t.id];
    if (!now) return false;
    const same = (a, b) => String(a ?? '') === String(b ?? '') || (num(a) !== null && num(a) === num(b));
    const of = (r, k) => (k === 'name' ? r.base_name ?? r.name : r[k]); // a fabric's name in the app carries its RS
    const keys = Object.keys(t.row).filter((k) => !/^(?:updated|created|base_name)/.test(k) && !same(of(t.row, k), of(t.was, k)));
    return keys.length > 0 && keys.every((k) => same(of(now, k), of(t.row, k)));
  };
  const savedRow = (t, next) => { const r = getIndex()[t.in][t.id], fab = t.in === 'fabricsById'; done({ role: 'assistant', kind: 'saved', text: `Saved changes to ${fab ? labelOf(r) : r.name}`, link: `/${fab ? 'fabric' : 'yarn'}/${r.id}`, linkText: 'Open it' }, next); };
  async function saveFabricCard(card) {
    setBusy('save');
    let sent = null;
    try {
      // S1: the light version check; the draft is resolved again on the fresh master
      await sync();
      if (rowWentIn(draft._sent)) { savedRow(draft._sent); return; }
      const fresh = { ...ctx, idx: getIndex() };
      const again = safeResolve(draft, fresh);
      if (again.type !== 'review') { setDraft({ ...draft }); say('The master changed since you looked. One more question.', 'info'); return; }
      const planBefore = JSON.stringify(savePlan(draft, card, ctx));
      const plan = savePlan(draft, again.card, fresh);
      if (JSON.stringify(plan) !== planBefore) { say('The master changed since you looked. Look at the card again.', 'info'); setDraft({ ...draft, _bump: Date.now() }); return; }
      const ops = [];
      const pendingNames = Object.fromEntries(plan.newYarns.filter((ny) => !isTpm(ny.yarn)).map((ny) => [ny.yarn.id, ny.yarn.name]));
      for (const ny of plan.newYarns) {
        const y = yarnOps(ny.yarn, ny.rate, ny.rateDate, fresh.idx, pendingNames);
        ops.push(...y.ops);
        if (ny.speeds) for (const [typeId, rpm] of Object.entries(ny.speeds)) {
          const type = (fresh.idx.tables.TfoTypes || []).find((t) => t.id === typeId);
          if (type && num(rpm)) ops.push({ op: 'upsert', table: 'TfoSpeeds', rows: [{ id: draft.ids.rates[`sp:${ny.yarn.id}:${typeId}`] || (draft.ids.rates[`sp:${ny.yarn.id}:${typeId}`] = `sp_${draft.id.slice(2)}${typeId.slice(-4)}`), unit_id: type.unit_id, tfo_type_id: typeId, yarn_id: ny.yarn.id, rpm: num(rpm), efficiency: '' }] });
        }
      }
      // reed rows (1.43.0) go in the same write, made by fixed code from the reed text
      const f = fabricOps(plan.fabric, plan.lines, plan.unitIds, plan.beams, fresh.idx, chatReeds(plan.fabric, fresh.idx), canWarpJob() ? plan.warpJob : undefined);
      ops.push(...f.ops);
      if (!plan.isNew) sent = { in: 'fabricsById', id: f.id, was: fresh.idx.fabricsById[f.id], row: plan.fabric };
      await chatCommit(ops, plan.expect);
      local.set('fm.chat.units.v1', plan.unitIds);
      await saveChatNames(plan.learn);
      setAliases(chatNamesNow());
      const label = labelOf(getIndex().fabricsById[f.id] || { base_name: plan.fabric.name, name: plan.fabric.name, reed_space_in: plan.fabric.reed_space_in, finish: plan.fabric.finish });
      done({ role: 'assistant', kind: 'saved', text: plan.isNew ? `Saved: ${label}` : `Saved changes to ${label}`, link: `/fabric/${f.id}`, linkText: 'Open it' });
    } catch (e) {
      if (e.code === 'timeout' || /No connection/.test(e.message || '')) {
        // S4, S6: after a timeout the master is reloaded and the draft's fabric looked for
        try { await refresh(); } catch { /* still offline */ }
        if (getIndex().fabricsById[draft.ids.fabric]) { done({ role: 'assistant', kind: 'saved', text: 'Saved.', link: `/fabric/${draft.ids.fabric}`, linkText: 'Open it' }); return; }
        if (rowWentIn(sent)) { savedRow(sent); return; }
        if (sent) setDraft({ ...draft, _sent: sent }); // looked for again at the next Save
        say(`${e.message} The draft is kept: tap Save again when the signal is back.`, 'info');
        return;
      }
      if (/Changed on another device|already in the master|no longer exists/.test(e.message || '')) {
        try { await refresh(); } catch { /* offline */ }
        // the save had gone in and only its answer was lost (or someone made the same change): nothing is left to save
        const now = safeResolve(draft, { ...ctx, idx: getIndex() });
        if (now.type === 'review' && now.card.nothing && now.card.target) { done({ role: 'assistant', kind: 'saved', text: `${labelOf(now.card.target)} has these changes`, link: `/fabric/${now.card.target.id}`, linkText: 'Open it' }); return; }
        say(`${e.message}`, 'info');
        setDraft({ ...draft, _bump: Date.now() });
        return;
      }
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function saveRatesCard(card) {
    setBusy('save');
    const rows = card.rows.filter((r) => r.yarn && r.ticked);
    const saved = (list = rows) => done({ role: 'assistant', kind: 'saved', text: list.length === 1 ? `Saved: ${list[0].yarn.name} ${fmt.rate(list[0].to)} from ${fmt.date(list[0].date)}` : `Saved ${list.length} yarn rates`, link: list.length === 1 ? `/yarn/${list[0].yarn.id}` : '/yarns', linkText: 'Open' });
    // these rates are in the Sheet: a save went in and only its answer was lost, so another Save would add a "+5" twice
    const wentIn = (list) => { const now = getIndex().ratesByYarn; return list.every((r) => (now[r.yarn.id] || []).some((x) => String(x.effective_date || '').slice(0, 10) === r.date && Math.abs(num(x.rate) - r.to) < 0.005)); };
    try {
      await sync();
      if (draft._sent && wentIn(draft._sent)) { saved(draft._sent); return; }
      const fresh = getIndex();
      // S1: the card is worked out again on the fresh master; if anything it showed would differ, it is shown again
      const again = safeResolve(draft, { ...ctx, idx: fresh });
      if (again.type !== 'review' || ratesCardKey(again.card) !== ratesCardKey(card)) { say('The master changed meanwhile. Look at the card again.', 'info'); setDraft({ ...draft, _bump: Date.now() }); return; }
      const ops = [];
      for (const r of rows) {
        const existing = (fresh.ratesByYarn[r.yarn.id] || []).find((x) => String(x.effective_date || '').slice(0, 10) === r.date);
        ops.push({ op: 'upsert', table: 'YarnRates', rows: [{ id: existing ? existing.id : r.id, yarn_id: r.yarn.id, rate: Math.round(r.to * 100) / 100, effective_date: r.date, reviewed_on: r.date < today() ? today() : '' }] });
      }
      // S10: the yarn's last-edited time as the card saw it
      await chatCommit(ops, rows.map((r) => ({ table: 'Yarns', id: r.yarn.id, updated_at: r.updatedAt || '' })));
      saved();
    } catch (e) {
      if (/Changed on another device/.test(e.message || '')) {
        try { await refresh(); } catch { /* offline */ }
        if (wentIn(rows)) { saved(); return; }
        say(`${e.message}`, 'info');
        setDraft({ ...draft, _bump: Date.now() });
        return;
      }
      if (e.code === 'timeout' || /No connection/.test(e.message || '')) {
        try { await refresh(); } catch { /* still offline */ }
        if (wentIn(rows)) { saved(); return; }
        setDraft({ ...draft, _sent: rows }); // looked for again at the next Save
        say(`${e.message} The draft is kept: tap Save again when the signal is back.`, 'info');
        return;
      }
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function saveYarnCard(card) {
    setBusy('save');
    let sent = null;
    try {
      await sync();
      if (rowWentIn(draft._sent)) { savedRow(draft._sent, card.ratesDraft); return; }
      const fresh = getIndex();
      const ops = [];
      let expect = [];
      let id;
      if (card.kind === 'yarn-new') {
        if (card.newBase) ops.push(...yarnOps({ ...rowFromForm(card.newBase, 'base'), id: card.newBase.id }, card.newBase.rate, card.newBase.rate_date, fresh).ops);
        const y = yarnOps({ ...rowFromForm(card.yarn, card.yarn.kind), id: card.yarn.id }, card.yarn.kind === 'tpm' ? null : card.yarn.rate, card.yarn.rate_date, fresh, card.newBase ? { [card.newBase.id]: card.newBase.name } : {});
        ops.push(...y.ops);
        id = y.id;
        if (card.yarn.speeds) for (const [typeId, rpm] of Object.entries(card.yarn.speeds)) {
          const type = (fresh.tables.TfoTypes || []).find((t) => t.id === typeId);
          if (type && num(rpm)) ops.push({ op: 'upsert', table: 'TfoSpeeds', rows: [{ id: `sp_${id.slice(2)}${typeId.slice(-4)}`, unit_id: type.unit_id, tfo_type_id: typeId, yarn_id: id, rpm: num(rpm), efficiency: '' }] });
        }
      } else {
        const y = { ...fresh.yarnsById[card.yarn.id] };
        for (const r of card.rows) if (r.ticked) y[r.col] = r.to;
        sent = { in: 'yarnsById', id: y.id, was: fresh.yarnsById[y.id], row: y };
        ops.push({ op: 'upsert', table: 'Yarns', rows: [y] });
        id = y.id;
        expect = card.expect;
      }
      await chatCommit(ops, expect);
      const name = (getIndex().yarnsById[id] || {}).name || card.yarn.name;
      done({ role: 'assistant', kind: 'saved', text: card.kind === 'yarn-new' ? `Saved: ${name}` : `Saved changes to ${name}`, link: `/yarn/${id}`, linkText: 'Open it' }, card.ratesDraft);
    } catch (e) {
      if (card.kind === 'yarn-edit' && /Changed on another device/.test(e.message || '')) {
        try { await refresh(); } catch { /* offline */ }
        const y = getIndex().yarnsById[card.yarn.id];
        if (y && card.rows.filter((r) => r.ticked).every((r) => String(y[r.col] ?? '') === String(r.to ?? ''))) { done({ role: 'assistant', kind: 'saved', text: `${y.name} has these changes`, link: `/yarn/${y.id}`, linkText: 'Open it' }, card.ratesDraft); return; }
        say(`${e.message}`, 'info');
        setDraft({ ...draft, _bump: Date.now() });
        return;
      }
      if (sent && (e.code === 'timeout' || /No connection/.test(e.message || ''))) {
        try { await refresh(); } catch { /* still offline */ }
        if (rowWentIn(sent)) { savedRow(sent, card.ratesDraft); return; }
        setDraft({ ...draft, _sent: sent });
        say(`${e.message} The draft is kept: tap Save again when the signal is back.`, 'info');
        return;
      }
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function doDelete(card, typed) {
    setBusy('save');
    try {
      const r = await chatDeleteItem({ kind: card.what, id: card.item.id, name: typed, updatedAt: card.updatedAt, deleteId: card.deleteId });
      done({ role: 'assistant', kind: 'deleted', text: `Deleted ${r.label || card.label}.`, deleteId: card.deleteId });
    } catch (e) {
      if (/changed since you looked/.test(e.message || '')) { say(e.message, 'info'); try { await refresh(); } catch { /* offline */ } setDraft({ ...draft, _bump: Date.now() }); return; }
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function undoDelete(m) {
    setBusy('save');
    try {
      const r = await chatRestoreItem(m.deleteId);
      setMsgs((list) => list.map((x) => (x.id === m.id ? { ...x, undone: true } : x)));
      add({ role: 'assistant', kind: 'saved', text: `Restored ${r.label}.${r.leftOut && r.leftOut.length ? ` Left out: ${r.leftOut.join(', ')}.` : ''}`, link: r.kind === 'fabric' ? `/fabric/${r.id}` : `/yarn/${r.id}`, linkText: 'Open it' });
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function startRestore(itemText) {
    if (!ctx.owner) { say('Only the owner can restore through chat.', 'info'); return; }
    setBusy('ai');
    try {
      const list = await listDeleted();
      const t = tidy(itemText);
      const hits = list.filter((d) => d.state !== 'restored' && (!t || tidy(d.name) === t || tidy(d.name).includes(t)));
      if (!hits.length) { say(list.length ? `Nothing named "${itemText}" in Recently deleted. Settings → Chatbot lists the last 30 days.` : 'Nothing has been deleted in the last 30 days.', 'info'); return; }
      add({ role: 'assistant', kind: 'restore', items: hits.slice(0, 5) });
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function restoreOne(m, d) {
    setBusy('save');
    try {
      const r = await chatRestoreItem(d.deleteId);
      setMsgs((list) => list.map((x) => (x.id === m.id ? { ...x, done: d.deleteId } : x)));
      add({ role: 'assistant', kind: 'saved', text: `Restored ${r.label}.${r.leftOut && r.leftOut.length ? ` Left out: ${r.leftOut.join(', ')}.` : ''}`, link: r.kind === 'fabric' ? `/fabric/${r.id}` : `/yarn/${r.id}`, linkText: 'Open it' });
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  function finishDraft(next) {
    const s = nextDraft({ draft, queue }, next);
    setPicture(null);
    setQueue(s.queue);
    setDraft(s.draft);
  }

  // A save went in: its message, and its card closes. After he left the page this lands in the chat on screen now (he
  // came back meanwhile), or in the stored one.
  async function done(message, next) {
    const m = { id: uid(), ...message };
    if (onScreen === here || (!onScreen && !loaded)) { setMsgs((list) => [...list, m]); finishDraft(next); return; }
    if (onScreen) { onScreen.current(draft.id, m, next); return; }
    const s = await blobs.get(STATE_KEY);
    if (!s || typeof s !== 'object') return;
    const closed = s.draft && s.draft.id === draft.id ? { ...nextDraft(s, next), picture: null } : {};
    await blobs.set(STATE_KEY, { ...s, msgs: [...(s.msgs || []), m].slice(-60), ...closed });
    if ('draft' in closed) noteChatDraft(!!closed.draft);
  }
  const here = useRef(null);
  here.current = (id, m, next) => { setMsgs((list) => [...list, m]); if (draft && draft.id === id) finishDraft(next); };
  useLayoutEffect(() => { // not useEffect: its clean-up runs a moment after the page has gone
    if (!loaded) return undefined;
    onScreen = here;
    return () => { if (onScreen === here) onScreen = null; };
  }, [loaded]);

  async function startOver() {
    if (!draft && !qdraft && !msgs.length) return;
    if (draft && !(await askConfirm({ title: 'Start over?', text: 'The open draft is thrown away. Nothing has been written.', yes: 'Start over', danger: true }))) return;
    setDraft(null);
    setQdraft(null);
    setQueue([]);
    setPicture(null);
    setAttached(null);
    setMsgs([]);
    setFailed(null);
    await blobs.remove(STATE_KEY);
    noteChatDraft(false);
  }

  function openEditor() {
    if (draft && step && step.type === 'review' && step.card.mode === 'edit') go(`/fabric/${step.card.target.id}/edit`);
    else if (draft && draft.kind === 'fabric' && step && step.type === 'review') { local.set('fm.chat.prefill.v1', prefillFor(step.card)); go('/fabric/new'); }
    else go('/fabric/new');
  }

  const menu = (id) => {
    if (id === 'add-fabric') say('Type the construction as lines: Quality, Warp, Ends, RS, Weft, Pick. Or open the editor.', 'info');
    if (id === 'edit-fabric') add({ role: 'assistant', kind: 'pick', title: 'Which fabric?', kinds: ['fabric'] });
    if (id === 'add-yarn') go('/yarn/new');
    if (id === 'rate') add({ role: 'assistant', kind: 'pick', title: 'Which yarn?', kinds: ['yarn'] });
  };

  // nothing loaded yet and no copy on this device: the script's version is not known, so it is not called old (1.49.2)
  if (!canChat() && !(st.meta && st.meta.backend) && (st.status.loading || st.status.error)) {
    return (
      <Page>
        <NavBar large title="Chatbot" />
        <Empty title={st.status.error ? 'The Chatbot could not open' : 'Loading…'} text={st.status.error || ''} />
      </Page>
    );
  }
  if (!canChat()) {
    return (
      <Page>
        <NavBar large title="Chatbot" />
        <Section footer="The Chatbot needs backend v17 in your Google Sheet.">
          <Row label="Update the script in your Google Sheet to use the Chatbot." />
        </Section>
      </Page>
    );
  }

  return (
    <Page cls="k-chat">
      <NavBar
        large
        title="Chatbot"
        sub={<>{assistant ? `${ai.left} of ${ai.cap} assistant messages left` : `Basic reader, ${ai.reason === 'nokey' ? 'no Claude key in the Sheet' : ai.reason === 'person' ? 'assistant off for you' : ai.reason === 'off' ? 'assistant off' : 'fixed rules only'}`}{draft && draft.total > 1 ? `. Card ${draft.index} of ${draft.total}` : ''}</>}
        right={<><HelpButton screen="chat" /><TextButton onClick={startOver} disabled={!draft && !qdraft && !msgs.length}>Start over</TextButton></>}
      />
      <div class="chat-list">
        {!msgs.length && !draft ? (
          <div class="chat-hello">
            <p>{canAsk() ? 'Add, edit or delete fabrics and yarns here, or ask a question about the master. Type it, paste a construction, or send or paste a picture.' : 'Add, edit or delete fabrics and yarns here. Type it, paste a construction, or send or paste a picture.'}</p>
            <p class="chat-hint">“Poly Crepe 60, warp 75D polyester fdy 6000 ends, RS 60, weft 30s viscose, pick 72” · “make Poly Crepe 60 pick 74” · “30s viscose is 190 from 5 Dec” · “delete Test yarn”{canAsk() ? ' · “realisation of Poly Crepe 60”' : ''}</p>
          </div>
        ) : null}
        {msgs.map((m) => <Bubble m={m} ctx={ctx} onAsk={askDirect} onWhatIf={(choice) => whatIfPick(m, choice)} onUndo={() => undoDelete(m)} onRestore={(d) => restoreOne(m, d)} onMenu={menu} onPick={(x) => { if (x.kind === 'fabric') setDraft(newDraft('changes', { changes: [], _pickFabric: x.item.id })); else setDraft(newDraft('rates', { rates: [], changes: [], _pickYarn: x.item.id })); }} />)}
        {failed ? (
          <div class="chat-card">
            <div class="chat-card-title">The assistant could not read that</div>
            <p class="chat-text">{failed.error} Nothing has been written.</p>
            <div class="chat-btns">
              <Button kind="secondary" onClick={() => { const f = failed; setFailed(null); readMessage(f.message, f.pic); }}>Try again</Button>
              <Button kind="secondary" onClick={() => { const f = failed; setFailed(null); readMessage(f.message, f.pic, { basic: true }); }}>Use the basic reader</Button>
              <Button kind="secondary" onClick={() => go('/fabric/new')}>Open the editor</Button>
            </div>
          </div>
        ) : null}
        {qdraft && qstep && qstep.type === 'question' ? <Question q={qstep} draft={qdraft} ctx={{ ...ctx, idx: qctx.mi }} busy={busy} onAnswer={(id, v) => setQdraft((d) => (d ? answerQ(d, id, v) : d))} onAnswerMany={(pairs) => setQdraft((d) => (d ? pairs.reduce((x, [k, v]) => answerQ(x, k, v), d) : d))} onDiscard={() => setQdraft(null)} onConfirm={() => {}} onTick={() => {}} onDraft={() => {}} /> : null}
        {draft && step ? <StepCard step={step} draft={draft} ctx={ctx} picture={picture} busy={busy} onAnswer={answer} onAnswerMany={answerMany} onTick={(key, v) => setDraft({ ...draft, ticks: { ...(draft.ticks || {}), [key]: v } })} onConfirm={(key) => setDraft(confirmValue(draft, key))} onSave={(card) => (card.kind === 'rates' ? saveRatesCard(card) : card.kind === 'yarn-new' || card.kind === 'yarn-edit' ? saveYarnCard(card) : saveFabricCard(card))} onDelete={doDelete} onDiscard={() => finishDraft()} onEditor={openEditor} onDraft={setDraft} /> : null}
        {busy && busy !== 'save' ? <div class="chat-busy"><span class="spinner" aria-hidden="true" /> {busy === 'ai' ? 'Reading…' : busy === 'ai2' ? 'Second reading…' : busy === 'ocr' ? 'Reading the table…' : busy === 'picture' ? 'Preparing the picture…' : busy === 'log' ? 'Reading the change log…' : 'Reading…'}</div> : null}
      </div>
      <Compose>
        {attached ? (
          <div class="chat-att">
            <img src={attached.url} alt="The picture you pasted" />
            <span>Picture ready. Add words if you want, then tap Send.</span>
            <IconButton label="Remove the picture" onClick={() => setAttached(null)} disabled={!!busy}><Icon.x size={20} /></IconButton>
          </div>
        ) : null}
        <input ref={fileRef} type="file" accept="image/*" style="display:none" onChange={(e) => { const f = e.currentTarget.files && e.currentTarget.files[0]; e.currentTarget.value = ''; if (f) send(text, f); }} />
        <IconButton label="Send a picture" onClick={() => { if (!picturesOff() && fileRef.current) fileRef.current.click(); }} disabled={!!busy}><Icon.camera /></IconButton>
        {canReadClipboard() ? <IconButton label="Paste a picture" onClick={pasteButton} disabled={!!busy}><Icon.paste /></IconButton> : null}
        <textarea ref={inputRef} class="chat-input" rows={1} value={text} placeholder={draft || (qstep && qstep.type === 'question') ? 'Answer here' : 'Type here'} aria-label="Message" onInput={(e) => { setText(e.currentTarget.value); fitText(); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendNow(); } }} />
        <Button onClick={sendNow} disabled={!!busy || (!text.trim() && !attached)}>Send</Button>
      </Compose>
    </Page>
  );
}

// I9: a question that breaks shows a message card; the rest of the chat goes on.
function safeQuestion(qdraft, qctx) {
  try {
    return resolveQuestion(qdraft, qctx);
  } catch {
    return { type: 'question', id: 'q:broken', kind: 'info', title: 'Chat had a problem working this out.', text: 'The rest of the app is not affected.', broken: true };
  }
}

function safeResolve(draft, ctx) {
  try {
    if (draft.kind === 'changes' && draft.raw._pickFabric) {
      const f = ctx.idx.fabricsById[draft.raw._pickFabric];
      if (!f) return { type: 'done' };
      return { type: 'question', id: 'fields', kind: 'info', title: `What to change on ${labelOf(f)}?`, text: 'Type it, e.g. "pick 74" or "weft 30s viscose".', link: `/fabric/${f.id}/edit`, linkText: 'Open the editor' };
    }
    if (draft.kind === 'rates' && draft.raw._pickYarn) {
      const y = ctx.idx.yarnsById[draft.raw._pickYarn];
      if (!y) return { type: 'done' };
      const now = (ctx.idx.ratesByYarn[y.id] || [])[0];
      return { type: 'question', id: 'rate', kind: 'info', title: `New rate for ${y.name}?`, text: `${now ? `It is ${fmt.rate(num(now.rate))} now. ` : ''}Type it, e.g. "190" or "190 from 5 Dec".`, link: `/yarn/${y.id}`, linkText: 'Open the yarn page' };
    }
    return resolve(draft, ctx);
  } catch (e) {
    return { type: 'question', id: 'broken', kind: 'info', title: 'Chat had a problem with this draft.', text: String(e && e.message), broken: true };
  }
}

// The draft after this one: one it leads to (a new yarn's rates), else the next quality of the same message, else none.
function nextDraft({ draft, queue = [] }, lead) {
  if (lead || !queue.length) return { draft: lead || null, queue };
  const [next, ...rest] = queue;
  return { queue: rest, draft: newDraft('fabric', next.raw, { source: next.source, amberFields: {}, index: (draft && draft.index ? draft.index : 1) + 1, total: draft && draft.total ? draft.total : rest.length + 1 }) };
}

// A2: the draft the AI may see, cut to its fields (the backend cuts it again).
function draftForAi(d) {
  const r = d.raw || {};
  return { name: r.name, rs: r.rs, pick: r.pick, reed: r.reed, weave: r.weave, finish: r.finish, greige_width: r.greige_width, warp: (r.warp || []).map((l) => ({ yarn: l.yarn, ends: l.ends })), weft: (r.weft || []).map((l) => ({ yarn: l.yarn, share: l.number })) };
}

function rowFromForm(y, kind) {
  if (kind === 'tpm') return { name: String(y.name || '').trim(), kind: 'tpm', base_yarn_id: y.base_yarn_id, material: '', form: '', count: num(y.count) ?? '', count_unit: 'D', filaments: '', lustre: '', tpm: num(y.tpm) ?? '', twist: y.twist || 'S/Z', tpm_delta: num(y.tpm_delta) ?? 50, notes: '' };
  return { name: String(y.name || '').trim(), kind: 'base', base_yarn_id: '', material: y.material || '', form: y.form || '', count: y.noCount ? '' : num(y.count) ?? '', count_unit: y.count_unit || '', filaments: num(y.filaments) ?? '', lustre: y.lustre || '', tpm: '', twist: '', tpm_delta: '', notes: y.notes || '' };
}

// V6: the full editor, prefilled from the card (the editor reads fm.chat.prefill.v1 once).
function prefillFor(card) {
  const f = card.fields;
  return { fabric: { name: f.name, weave: f.weave, reed: f.reed, ppi: f.pick, reed_space_in: f.rs, greige_width_in: f.greige_width ?? '', warp_shortage_pct: f.warp_shortage, weft_shortage_pct: f.weft_shortage, price: f.price ?? '', finish: f.finish, vatav_pct: f.vatav ?? '', loom_rpm: f.loom_rpm ?? '', loom_rpm_dp: f.loom_rpm_dp ?? '', design_note: f.design_note || '' }, lines: [...card.warp.filter((l) => !l.isNew).map((l) => ({ side: 'warp', yarn_id: l.yarnId, ends: l.ends ?? '' })), ...card.weft.filter((l) => !l.isNew).map((l) => ({ side: 'weft', yarn_id: l.yarnId, parts: l.share ?? 1, pattern: '' }))], units: f.units || [], warpJob: f.warp_job && f.warp_job.basis !== 'in-house' ? f.warp_job : null };
}

// ---------- bubbles ----------
function Bubble({ m, onUndo, onRestore, onMenu, onPick, onAsk, onWhatIf, ctx }) {
  if (m.role === 'user') {
    return (
      <div class="bubble me">
        {m.image ? <img class="bubble-img" src={m.image} alt="Picture sent" /> : null}
        {m.text ? <div>{m.text}</div> : null}
      </div>
    );
  }
  if (m.kind === 'menu') {
    return (
      <div class="chat-card">
        <div class="chat-card-title">What would you like to do?</div>
        <div class="chat-btns">{MENU.map(([label, id]) => <Button kind="secondary" onClick={() => onMenu(id)}>{label}</Button>)}</div>
      </div>
    );
  }
  if (m.kind === 'pick') return <PickItem title={m.title} kinds={m.kinds} ctx={ctx} onPick={onPick} />;
  if (m.kind === 'saved') return <div class="bubble sys saved"><Icon.check size={18} /> <span>{m.text}</span>{m.link ? <button type="button" class="link-btn" onClick={() => go(m.link)}>{m.linkText || 'Open'}</button> : null}</div>;
  if (m.kind === 'deleted') return <div class="bubble sys saved"><Icon.trash size={18} /> <span>{m.text}</span>{m.undone ? <span class="row-sub">Undone</span> : <button type="button" class="link-btn" onClick={onUndo}>Undo</button>}</div>;
  if (m.kind === 'restore') {
    return (
      <div class="chat-card">
        <div class="chat-card-title">Recently deleted</div>
        {m.items.map((d) => <Row label={d.name} sub={`${d.kind} · ${fmt.date(d.when)} · ${d.who}`} value={m.done === d.deleteId ? 'Restored' : undefined} onClick={m.done ? undefined : () => onRestore(d)} chevron={!m.done} />)}
      </div>
    );
  }
  if (m.kind === 'info') return <div class="bubble sys">{m.text}</div>;
  // 1.44.0: an answer card (a stored snapshot, never sent to the AI), the off-menu search box, a link from a left-out reply
  if (m.kind === 'answer') return <AnswerCard card={m.card} onAsk={onAsk} />;
  if (m.kind === 'qsearch') return <QuestionSearch />;
  if (m.kind === 'whatif') {
    const f = silentPick(m.wi.fabric, 'fabric', Object.values(ctx.idx.fabricsById));
    const name = f ? labelOf(f) : m.wi.fabric;
    return (
      <div class="chat-card">
        <div class="chat-card-title">Change {name}, or see what happens?</div>
        <p class="chat-text">Nothing is saved until you tap Save on a Changes card.</p>
        {m.done ? <p class="chat-text">{m.done === 'change' ? 'Chose: Change it' : 'Chose: See what happens'}</p> : (
          <div class="chat-opts">
            <button type="button" class="chat-opt" onClick={() => onWhatIf('change')}><span>Change it</span><span class="row-sub">Show the change to save</span></button>
            <button type="button" class="chat-opt" onClick={() => onWhatIf('see')}><span>See what happens</span><span class="row-sub">Work it out, change nothing</span></button>
          </div>
        )}
      </div>
    );
  }
  if (m.kind === 'qlink') return <div class="bubble sys saved"><button type="button" class="link-btn" onClick={() => go(m.link)}>{m.linkText || 'Open'}</button></div>;
  // A8: the AI's "say" line, in its own style, no buttons or links
  return <div class="bubble ai"><span class="bubble-tag">Assistant</span>{m.text}</div>;
}

function PickItem({ title, kinds, ctx, onPick }) {
  const [q, setQ] = useState('');
  const items = [];
  if (kinds.includes('fabric')) for (const f of Object.values(ctx.idx.fabricsById)) items.push({ kind: 'fabric', item: f, label: labelOf(f) });
  if (kinds.includes('yarn')) for (const y of Object.values(ctx.idx.yarnsById)) items.push({ kind: 'yarn', item: y, label: y.name });
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = items.filter((x) => terms.every((t) => x.label.toLowerCase().includes(t))).slice(0, 12);
  return (
    <div class="chat-card">
      <div class="chat-card-title">{title}</div>
      <label class="search"><Icon.search size={16} /><input type="search" value={q} placeholder="Search" aria-label="Search" onInput={(e) => setQ(e.currentTarget.value)} /></label>
      {shown.map((x) => <Row label={x.label} onClick={() => onPick(x)} chevron />)}
    </div>
  );
}

// ---------- the step: a question or a review card ----------
function StepCard(props) {
  const { step } = props;
  if (step.type === 'review') return <ReviewCard {...props} card={step.card} />;
  if (step.type === 'done') { props.onDiscard(); return null; }
  if (step.type === 'newyarn') return <div class="chat-card"><div class="chat-card-title">Add it as a new yarn</div><p class="chat-text">Type "add yarn …" with the new name, or open the yarn page.</p><div class="chat-btns"><Button kind="secondary" onClick={() => go('/yarn/new')}>Open the yarn page</Button><Button kind="secondary" onClick={props.onDiscard}>Discard</Button></div></div>;
  return <Question {...props} q={step} />;
}

function Question({ q, draft, ctx, onAnswer, onAnswerMany, onDiscard, onConfirm, onTick, onDraft, busy }) {
  const [form, setForm] = useState({});
  const [moreOpen, setMoreOpen] = useState(!!q.moreOpen);
  const [showMore, setShowMore] = useState(false);
  useEffect(() => { setForm(q.values || {}); setMoreOpen(!!q.moreOpen); setShowMore(false); }, [q.id]);
  const head = <div class="chat-card-title">{q.title}</div>;
  const text = q.text ? <p class="chat-text">{q.text}</p> : null;
  if (q.kind === 'info') {
    return (
      <div class="chat-card">{head}{text}
        <div class="chat-btns">
          {q.link ? <Button kind="secondary" onClick={() => go(q.link)}>{q.linkText || 'Open it'}</Button> : null}
          <Button kind="secondary" onClick={onDiscard}>{q.broken ? 'Discard' : 'OK'}</Button>
        </div>
      </div>
    );
  }
  if (q.kind === 'choice' || q.kind === 'confirm') {
    return (
      <div class="chat-card">{head}{text}
        <div class="chat-opts">
          {q.options.map((o) => (
            <button type="button" class="chat-opt" onClick={() => {
              if (q.kind === 'confirm') { if (o.value === 'yes') { onConfirm(q.confirmKey); } else onTick(q.untick, false); return; }
              if (q.answers) { // one list for several sound-alike fabrics: yes to one, no to the rest
                const pairs = q.answers.map((k) => [k, o.value === `yes:${k.split(':')[1]}` ? 'yes' : 'no']);
                onAnswerMany([[q.id, o.value], ...pairs]);
              } else onAnswer(q.id, o.value);
            }}>
              <span>{o.label}</span>
              {o.sub ? <span class="row-sub">{o.sub}</span> : null}
            </button>
          ))}
        </div>
        {q.search ? <SearchAnswer kinds={q.kinds} ctx={ctx} onPick={(id) => onAnswer(q.id, id)} /> : null}
        <div class="chat-btns"><Button kind="secondary" onClick={onDiscard}>Discard</Button></div>
      </div>
    );
  }
  if (q.kind === 'search') {
    return (
      <div class="chat-card">{head}{text}
        <SearchAnswer kinds={q.kinds} ctx={ctx} onPick={(id) => onAnswer(q.id, id)} />
        <div class="chat-btns"><Button kind="secondary" onClick={onDiscard}>Discard</Button></div>
      </div>
    );
  }
  if (q.kind === 'yarn') {
    return (
      <div class="chat-card">{head}{text}
        <div class="chat-opts">
          {q.close.map((o) => <button type="button" class="chat-opt" onClick={() => onAnswer(q.id, o.value)}><span>{o.label}</span><span class="row-sub">{o.sub}</span></button>)}
          {q.more.length ? (
            <>
              <button type="button" class="fold-head small" aria-expanded={moreOpen ? 'true' : 'false'} onClick={() => setMoreOpen(!moreOpen)}><span>More with this count ({q.more.length})</span><span class="fold-mark">{moreOpen ? 'Hide' : 'Show'}</span></button>
              {moreOpen ? q.more.map((o) => <button type="button" class="chat-opt" onClick={() => onAnswer(q.id, o.value)}><span>{o.label}</span><span class="row-sub">{o.sub}</span></button>) : null}
            </>
          ) : null}
          <button type="button" class="chat-opt new" onClick={() => onAnswer(q.id, 'new')}><span>{q.none.label}</span></button>
        </div>
        <div class="chat-btns"><Button kind="secondary" onClick={onDiscard}>Discard</Button></div>
      </div>
    );
  }
  if (q.kind === 'newyarn') return <NewYarnForm q={q} ctx={ctx} onAnswer={onAnswer} onDiscard={onDiscard} />;
  if (q.kind === 'form') {
    const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
    const val = (k) => (form[k] !== undefined ? form[k] : '');
    const missingRequired = q.fields.filter((f) => f.required && (val(f.key) === '' || val(f.key) === undefined)).length;
    // shortage and VATAV follow a yarn picked in this form
    const picked = (side) => { const y = ctx.idx.yarnsById[val(`yarn_${side}`)]; return y ? { known: true, ...yarnTraits(y, ctx.idx) } : q.follow.sides[side]; };
    const auto = q.follow ? defaultsFor({ warp: picked('warp'), weft: picked('weft') }) : {};
    const preset = (f) => (q.follow && q.follow.keys.includes(f.key) ? auto[f.key] : f.value) ?? '';
    // a box he empties stays empty while he types; left empty, the greyed default is used
    const hint = (f) => (['warp_shortage', 'weft_shortage', 'vatav'].includes(f.key) && preset(f) !== '' ? String(preset(f)) : 'optional');
    const box = (f) => {
      if (f.type === 'weave') return <div class="row"><div class="fill"><div class="row-label">{f.label}<span class="req"> *</span></div><Segmented label="Weave" options={WEAVES} value={val(f.key)} onChange={(v) => set(f.key, v)} /></div></div>;
      if (f.type === 'finish') return <div class="row"><div class="fill"><div class="row-label">{f.label}</div><Segmented label="Finish" options={['Greige', 'RFD']} value={val(f.key) || f.value || 'Greige'} onChange={(v) => set(f.key, v)} /></div></div>;
      if (f.type === 'yarn') return <YarnPick label={f.label} ctx={ctx} value={val(f.key === 'warp' ? 'yarn_warp' : 'yarn_weft')} onChange={(v) => set(f.key === 'warp' ? 'yarn_warp' : 'yarn_weft', v)} extra={f.key === 'warp' ? <label class="mini"><span>Ends</span><input inputmode="numeric" value={val('ends:warp:new')} onInput={(e) => set('ends:warp:new', e.currentTarget.value)} aria-label="Ends" /></label> : null} />;
      if (f.type === 'units') return <UnitsPick ctx={ctx} value={val('units') || f.value || []} onChange={(v) => set('units', v)} />;
      return (
        <label class={`row field${f.type === 'number' ? ' cmp' : ''}`}>
          <span class="row-label">{f.label}{f.required ? <span class="req"> *</span> : null}</span>
          <span class={`field-input${f.type === 'number' ? ' compact' : ''}`}>
            {f.prefix ? <span class="affix">{f.prefix}</span> : null}
            <input inputmode={f.type === 'number' ? 'decimal' : undefined} value={form[f.key] !== undefined ? form[f.key] : preset(f)} placeholder={f.required ? '' : hint(f)} aria-label={f.label} onInput={(e) => set(f.key, e.currentTarget.value)} />
            {f.suffix ? <span class="affix">{f.suffix}</span> : null}
          </span>
        </label>
      );
    };
    const fields = q.fields.filter((f) => f.type === 'yarn' || f.required || f.type === 'text' || f.type === 'number' || f.type === 'weave');
    const required = fields.filter((f) => f.required);
    const yarnFieldOk = fields.filter((f) => f.type === 'yarn').every((f) => val(f.key === 'warp' ? 'yarn_warp' : 'yarn_weft'));
    const ok = required.every((f) => (f.type === 'yarn' ? true : String(val(f.key)).trim() !== '')) && yarnFieldOk;
    return (
      <div class="chat-card">{head}{text}
        <div class="group flush-card">{fields.map(box)}</div>
        {q.more ? (
          <>
            <button type="button" class="fold-head small" aria-expanded={showMore ? 'true' : 'false'} onClick={() => setShowMore(!showMore)}><span>Add more</span><span class="fold-mark">{showMore ? 'Hide' : 'Show'}</span></button>
            {showMore ? <div class="group flush-card">{q.more.map(box)}</div> : null}
          </>
        ) : null}
        <div class="chat-btns">
          <Button onClick={() => onAnswer(q.id, form)} disabled={!ok || !!missingRequired && !ok}>Continue</Button>
          <Button kind="secondary" onClick={onDiscard}>Discard</Button>
        </div>
      </div>
    );
  }
  return null;
}

function SearchAnswer({ kinds, ctx, onPick }) {
  const [q, setQ] = useState('');
  const items = [];
  if ((kinds || ['fabric', 'yarn']).includes('fabric')) for (const f of Object.values(ctx.idx.fabricsById)) items.push({ id: f.id, label: labelOf(f) });
  if ((kinds || ['fabric', 'yarn']).includes('yarn')) for (const y of Object.values(ctx.idx.yarnsById)) items.push({ id: y.id, label: y.name });
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = terms.length ? items.filter((x) => terms.every((t) => x.label.toLowerCase().includes(t))).slice(0, 10) : [];
  return (
    <div class="chat-search">
      <label class="search"><Icon.search size={16} /><input type="search" value={q} placeholder="Search the master" aria-label="Search the master" onInput={(e) => setQ(e.currentTarget.value)} /></label>
      {shown.map((x) => <Row label={x.label} onClick={() => onPick(x.id)} chevron />)}
      {terms.length && !shown.length ? <div class="pick-none">No match for “{q}”</div> : null}
    </div>
  );
}

function YarnPick({ label, ctx, value, onChange, extra }) {
  const [q, setQ] = useState('');
  const yarns = Object.values(ctx.idx.yarnsById).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = terms.length ? yarns.filter((y) => terms.every((t) => y.name.toLowerCase().includes(t))).slice(0, 8) : [];
  const cur = value ? ctx.idx.yarnsById[value] : null;
  return (
    <div class="row chat-yarnpick">
      <div class="row-main">
        <div class="row-label">{label}{cur ? <span class="hint"> {cur.name}</span> : null}</div>
        <label class="search"><Icon.search size={16} /><input type="search" value={q} placeholder="Search yarns" aria-label={`Search ${label}`} onInput={(e) => setQ(e.currentTarget.value)} /></label>
        {shown.map((y) => <button type="button" class={`pick-opt ${y.id === value ? 'on' : ''}`} onClick={() => { onChange(y.id); setQ(''); }}>{y.name}</button>)}
        {extra}
      </div>
    </div>
  );
}

function UnitsPick({ ctx, value, onChange }) {
  const units = Object.values(ctx.idx.unitsById).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const on = new Set(value || []);
  return (
    <>
      {units.map((u) => <Row label={u.name} onClick={() => onChange(on.has(u.id) ? [...on].filter((x) => x !== u.id) : [...on, u.id])} value={on.has(u.id) ? <span class="accent-text"><Icon.check size={20} /></span> : ''} />)}
    </>
  );
}

// Y9 / Y10: the new-yarn card, with the candidates above its Save button (Y5) and "Use X" when the name is exact (Y12).
function NewYarnForm({ q, ctx, onAnswer, onDiscard }) {
  const [f, setF] = useState({ ...q.prefill });
  useEffect(() => setF({ ...q.prefill }), [q.id]);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const tpm = q.yarnKind === 'tpm';
  const bases = Object.values(ctx.idx.yarnsById).filter((y) => !isTpm(y)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const types = (ctx.idx.tables.TfoTypes || []).filter((t) => (ctx.idx.unitsById[t.unit_id] || {}).has_tfo !== false);
  const field = (label, k, opts = {}) => (
    <label class={`row field${opts.num ? ' cmp' : ''}`}>
      <span class="row-label">{label}{opts.required ? <span class="req"> *</span> : null}</span>
      <span class={`field-input${opts.num ? ' compact' : ''}`}>{opts.prefix ? <span class="affix">{opts.prefix}</span> : null}<input inputmode={opts.num ? 'decimal' : undefined} type={opts.date ? 'date' : 'text'} value={f[k] ?? ''} placeholder={opts.placeholder || ''} aria-label={label} onInput={(e) => set(k)(e.currentTarget.value)} />{opts.suffix ? <span class="affix">{opts.suffix}</span> : null}</span>
    </label>
  );
  // 1.45.0: a TPM yarn's name is built from its base yarn, TPM and twist
  const baseName = tpm ? (q.newBase && f.base_yarn_id === q.newBase.id ? q.newBase.name : (ctx.idx.yarnsById[f.base_yarn_id] || {}).name) : '';
  const builtName = tpm && num(f.tpm) > 0 ? tpmYarnName(baseName, f.tpm, f.twist || 'S/Z') : '';
  const ok = tpm ? !!(f.base_yarn_id && num(f.tpm) > 0 && builtName) : String(f.name || '').trim() && (f.noCount || (num(f.count) !== null && f.count_unit));
  const rateOk = tpm || f.rate === '' || f.rate === undefined || (num(f.rate) !== null && String(f.rate_date || today()) <= today());
  return (
    <div class="chat-card">
      <div class="chat-card-title">{q.title}</div>
      {q.text ? <p class="chat-text">{q.text}</p> : null}
      {q.exact ? <div class="chat-warn">This is {q.exact.name} in the master. <button type="button" class="link-btn" onClick={() => onAnswer(q.id, { useId: q.exact.id })}>Use {q.exact.name}</button></div> : null}
      <div class="group flush-card">
        {tpm ? null : field('Name', 'name', { required: true })}
        {tpm ? (
          <div class="row"><div class="row-main"><div class="row-label">Name</div><div class="row-sub">Built from the base yarn, TPM and twist</div></div><span class="strong" data-testid="tpm-name">{builtName || '—'}</span></div>
        ) : null}
        {tpm ? (
          <>
            <div class="row"><div class="row-main"><div class="row-label">Base yarn<span class="req"> *</span></div></div><span class="field-input select"><select value={f.base_yarn_id || ''} aria-label="Base yarn" onChange={(e) => set('base_yarn_id')(e.currentTarget.value)}><option value="">Choose</option>{q.newBase ? <option value={q.newBase.id}>{q.newBase.name} (new)</option> : null}{bases.map((y) => <option value={y.id}>{y.name}</option>)}</select><Icon.chevron size={12} /></span></div>
            {field('TPM', 'tpm', { num: true, required: true })}
            <div class="row"><div class="row-main"><div class="row-label">Twist</div></div><Segmented small label="Twist" options={['S', 'Z', 'S/Z']} value={f.twist || 'S/Z'} onChange={set('twist')} /></div>
            {field('Count', 'count', { num: true, suffix: 'D', placeholder: 'base yarn' })}
            {field('Delta', 'tpm_delta', { num: true, prefix: '₹' })}
            {types.map((t) => <label class="row field cmp"><span class="row-label">TFO RPM · {t.name}<span class="hint">{(ctx.idx.unitsById[t.unit_id] || {}).name}</span></span><span class="field-input compact"><input inputmode="numeric" value={(f.speeds || {})[t.id] ?? ''} placeholder="optional" aria-label={`TFO RPM ${t.name}`} onInput={(e) => setF((x) => ({ ...x, speeds: { ...(x.speeds || {}), [t.id]: e.currentTarget.value } }))} /></span></label>)}
          </>
        ) : (
          <>
            {f.noCount ? null : field('Count', 'count', { num: true, required: true })}
            {f.noCount ? null : <div class="row"><div class="row-main"><div class="row-label">Count unit<span class="req"> *</span></div></div><Segmented small label="Count unit" options={[{ value: 'D', label: 'D' }, { value: 'Ne', label: 'Ne (s)' }]} value={f.count_unit || ''} onChange={set('count_unit')} /></div>}
            <div class="row"><div class="row-main"><div class="row-label">This yarn has no count</div></div><button type="button" class={`switch ${f.noCount ? 'on' : ''}`} aria-pressed={f.noCount ? 'true' : 'false'} aria-label="This yarn has no count" onClick={() => set('noCount')(!f.noCount)}><span /></button></div>
            {field('Material', 'material', { placeholder: 'optional' })}
            {field('Form', 'form', { placeholder: 'optional' })}
            {field('Filaments', 'filaments', { num: true, placeholder: 'optional' })}
            {field('Lustre', 'lustre', { placeholder: 'optional' })}
            {field('Rate per kg', 'rate', { num: true, prefix: '₹', placeholder: 'optional' })}
            {field('Rate from', 'rate_date', { date: true })}
            {field('Notes', 'notes', { placeholder: 'optional' })}
          </>
        )}
      </div>
      {q.candidates && q.candidates.length ? (
        <div class="chat-cands">
          <div class="row-sub">Not one of these?</div>
          {q.candidates.slice(0, 6).map((c) => <button type="button" class="chat-opt" onClick={() => onAnswer(q.id, { useId: c.value })}><span>Use {c.label}</span><span class="row-sub">{c.sub}</span></button>)}
        </div>
      ) : null}
      <div class="chat-btns">
        <Button onClick={() => onAnswer(q.id, { ...f, ...(tpm ? { name: builtName } : {}), rate_date: f.rate_date || today() })} disabled={!ok || !rateOk}>{q.standalone ? 'Continue' : 'Add this yarn'}</Button>
        <Button kind="secondary" onClick={onDiscard}>Discard</Button>
      </div>
    </div>
  );
}

// ---------- the review cards (V1–V7, X5, X6) ----------
function ReviewCard(props) {
  const { card, picture, draft, onTick, onConfirm, onSave, onDiscard, onEditor, onDelete, busy, ctx } = props;
  const [typed, setTyped] = useState('');
  const [zoom, setZoom] = useState(false);
  if (card.kind === 'delete') {
    const ok = tidy(typed) === tidy(card.label);
    return (
      <div class="chat-card danger">
        <div class="chat-card-title">Delete {card.label}?</div>
        {card.sub ? <p class="chat-text">{card.sub}</p> : null}
        {card.blocked ? (
          <>
            <div class="chat-warn">{card.label} can't be deleted while it is in use.</div>
            {card.blocked.fabrics.length ? <Row label="Used by" sub={card.blocked.fabrics.join(', ')} /> : null}
            {card.blocked.tpm.length ? <Row label="Base of" sub={card.blocked.tpm.join(', ')} /> : null}
            <div class="chat-btns"><Button kind="secondary" onClick={onDiscard}>OK</Button></div>
          </>
        ) : (
          <>
            <div class="group flush-card">
              {Object.entries(card.rows).filter(([, n]) => n).map(([k, n]) => <Row label={k} value={String(n)} />)}
              {!Object.values(card.rows).some(Boolean) ? <Row label="Nothing else goes with it" /> : null}
            </div>
            {card.twin ? <p class="chat-text">{card.twin} stays.</p> : null}
            {card.plans && card.plans.length ? <div class="chat-warn">Saved plans use it: {card.plans.join(', ')}</div> : null}
            <label class="row field"><span class="row-label">Type the name</span><span class="field-input"><input value={typed} placeholder={card.label} aria-label="Type the name to delete" onInput={(e) => setTyped(e.currentTarget.value)} /></span></label>
            <div class="chat-btns">
              <Button kind="danger-fill" disabled={!ok || !!busy} busy={busy === 'save'} onClick={() => onDelete(card, typed)}>Delete {card.label}</Button>
              <Button kind="secondary" onClick={onDiscard} disabled={busy === 'save'}>Cancel</Button>
            </div>
          </>
        )}
      </div>
    );
  }
  if (card.kind === 'rates') {
    return (
      <div class="chat-card">
        <div class="chat-card-title">{card.title}</div>
        <div class="group flush-card">
          {card.rows.map((r) => (r.note ? <Row label={r.note} /> : (
            <Row label={r.yarn.name} sub={`${r.from === null ? 'no rate' : fmt.rate(r.from)} → ${fmt.rate(r.to)} from ${fmt.date(r.date)}${r.big ? ' · over 25%' : ''}`} onClick={() => onTick(r.key, !r.ticked)} value={<span class={r.ticked ? 'accent-text' : 'row-sub'}>{r.ticked ? <Icon.check size={20} /> : 'Tap to tick'}</span>} />
          )))}
        </div>
        {card.nothing ? <p class="chat-text">Nothing to change.</p> : null}
        <div class="chat-btns">
          <Button onClick={() => onSave(card)} disabled={!card.canSave || !!busy} busy={busy === 'save'}>Save</Button>
          <Button kind="secondary" onClick={onDiscard} disabled={busy === 'save'}>Discard</Button>
        </div>
      </div>
    );
  }
  if (card.kind === 'yarn-new' || card.kind === 'yarn-edit') {
    const y = card.yarn;
    return (
      <div class="chat-card">
        <div class="chat-card-title">{card.title}</div>
        {Object.entries(card.amber || {}).map(([k, t]) => <div class="chat-amber"><span>{t}</span><button type="button" class="link-btn" onClick={() => onConfirm(k)}>It is right</button></div>)}
        <div class="group flush-card">
          {card.kind === 'yarn-new' ? (
            <>
              {card.newBase ? <Row label={`${card.newBase.name}`} sub="new base yarn" /> : null}
              <Row label="Name" value={y.name} />
              {y.kind === 'tpm' ? <><Row label="Base yarn" value={card.newBase && y.base_yarn_id === card.newBase.id ? card.newBase.name : (ctx.idx.yarnsById[y.base_yarn_id] || {}).name || '—'} /><Row label="TPM" value={y.tpm || '—'} /><Row label="Twist" value={y.twist || 'S/Z'} /><Row label="Delta" value={fmt.rate(num(y.tpm_delta) ?? 50)} /></> : <><Row label="Count" value={y.noCount ? 'none' : `${y.count} ${y.count_unit}`} />{y.material ? <Row label="Material" value={y.material} /> : null}{y.form ? <Row label="Form" value={y.form} /> : null}{y.filaments ? <Row label="Filaments" value={y.filaments} /> : null}{y.lustre ? <Row label="Lustre" value={y.lustre} /> : null}<Row label="Rate" value={num(y.rate) !== null ? `${fmt.rate(num(y.rate))} from ${fmt.date(y.rate_date || today())}` : 'none yet'} /></>}
            </>
          ) : card.rows.map((r) => <Row label={r.label} sub={`${r.from === '' ? 'blank' : r.col === 'base_yarn_id' ? (ctx.idx.yarnsById[r.from] || {}).name || r.from : r.from} → ${r.col === 'base_yarn_id' ? (ctx.idx.yarnsById[r.to] || {}).name || r.to : r.to}`} onClick={() => onTick(r.key, !r.ticked)} value={<span class={r.ticked ? 'accent-text' : 'row-sub'}>{r.ticked ? <Icon.check size={20} /> : 'Tap to tick'}</span>} />)}
        </div>
        {card.similar && card.similar.length ? <p class="chat-text">Similar yarns in the master: {card.similar.join(', ')}.</p> : null}
        {card.uses ? <p class="chat-text">Used by {card.uses} fabric{card.uses === 1 ? '' : 's'}.</p> : null}
        <div class="chat-btns">
          <Button onClick={() => onSave(card)} disabled={!card.canSave || !!busy} busy={busy === 'save'}>Save</Button>
          <Button kind="secondary" onClick={() => go(card.kind === 'yarn-edit' ? `/yarn/${y.id}` : '/yarn/new')}>Open the yarn page</Button>
          <Button kind="secondary" onClick={onDiscard} disabled={busy === 'save'}>Discard</Button>
        </div>
      </div>
    );
  }
  // the fabric card
  const f = card.fields;
  const amberKeys = Object.keys(card.amber || {});
  // P4: every amber value gets its "It is right" button; the ones with no row of their own are listed at the end
  const shown = new Set();
  const amberOf = (k) => { if (!card.amber || !card.amber[k]) return null; shown.add(k); return <div class="chat-amber"><span>{card.amber[k]}</span><button type="button" class="link-btn" onClick={() => onConfirm(k)}>It is right</button></div>; };
  const AMBER_LABEL = { name: 'Name', rs: 'RS', pick: 'Pick', reed: 'Reed', weave: 'Weave', finish: 'Finish', greige_width: 'Greige width', price: 'Selling price', loom_rpm: 'Loom RPM', ends: 'Ends', weight: 'Weight', border: 'Border', warp_job: 'Outside warping' };
  const amberLabel = (k) => AMBER_LABEL[k] || k.replace(/^(warp|weft):(\d+)(?::(ends|number))?$/, (m, side, i, part) => `${side === 'warp' ? 'Warp' : 'Weft'} ${Number(i) + 1}${part === 'ends' ? ' ends' : part === 'number' ? ' number' : ' yarn'}`);
  const crop = (k) => (picture && picture.crops && picture.crops[k] ? <CropImg canvas={picture.crops[k]} /> : null);
  const unitNames = (f.units || []).map((u) => (ctx.idx.unitsById[u] || {}).name).filter(Boolean).join(', ');
  return (
    <div class="chat-card">
      <div class="chat-card-title">{card.title}</div>
      {card.warnings.map((w) => <div class="chat-warn">{w}</div>)}
      {amberKeys.length ? <p class="chat-text amber-text">{amberKeys.length} value{amberKeys.length === 1 ? '' : 's'} to confirm before Save.</p> : null}
      {picture ? <div class="chat-pic"><img src={picture.dataUrl} alt="The picture" class={zoom ? 'zoom' : ''} onClick={() => setZoom(!zoom)} /><span class="row-sub">Tap to {zoom ? 'shrink' : 'zoom'}</span></div> : null}
      {card.mode === 'edit' ? (
        <>
          <div class="group flush-card">
            {card.changes.map((c) => <><Row label={c.label} sub={`${c.from === '' || c.from === null || c.from === undefined ? 'blank' : c.from} → ${c.to}`} onClick={() => onTick(c.key, !c.ticked)} value={<span class={c.ticked ? 'accent-text' : 'row-sub'}>{c.ticked ? <Icon.check size={20} /> : 'Tap to tick'}</span>} />{amberOf(c.key)}{crop(c.key)}</>)}
            {card.nothing ? <Row label="Already in the master. Nothing to change." onClick={() => go(`/fabric/${card.target.id}`)} chevron /> : null}
          </div>
          <p class="chat-text">Only ticked changes are written. Everything else on {labelOf(card.target)} stays as it is.{card.changes.length && !card.changes.some((c) => c.ticked) ? ' Tick a change to save.' : ''}</p>
        </>
      ) : (
        <div class="group flush-card">
          <Row label="Name" value={f.name} />{amberOf('name')}{crop('name')}
          <Row label="RS" value={`${f.rs}″`} />{amberOf('rs')}{crop('rs')}
          <Row label="Pick" value={String(f.pick)} />{amberOf('pick')}{crop('pick')}
          <Row label="Weave" value={f.weave} />{amberOf('weave')}
          <Row label="Finish" value={f.finish} />{amberOf('finish')}
          {f.reed ? <><Row label="Reed" value={f.reed} />{amberOf('reed')}{crop('reed')}</> : null}
          <Row label="Shortage" value={`${f.warp_shortage}% warp · ${f.weft_shortage}% weft`} />
          {f.warp_job && f.warp_job.basis !== 'in-house' ? <><Row label="Outside warping" value={warpJobText(f.warp_job)} valueSub={`from ${fmt.date(f.warp_job.date)}`} />{amberOf('warp_job')}</> : null}
          {f.price !== null ? <><Row label="Selling price" value={fmt.rs(f.price)} valueSub="sale date today" />{amberOf('price')}</> : null}
          {f.loom_rpm !== null ? <><Row label="Loom RPM" value={String(f.loom_rpm)} />{amberOf('loom_rpm')}</> : null}
          {f.loom_rpm_dp !== null ? <Row label="Loom RPM (double panna)" value={String(f.loom_rpm_dp)} /> : null}
          {f.vatav !== null ? <Row label="VATAV" value={`${f.vatav}%`} /> : null}
          {f.design_note ? <Row label="Design note" value={f.design_note} /> : null}
          <Row label="Units" value={unitNames || 'none'} />
        </div>
      )}
      {card.warp.length + card.weft.length ? <div class="group flush-card">
        {card.warp.map((l, i) => <><Row label={`Warp: ${l.name}`} sub={l.text && tidy(l.text) !== tidy(l.name) ? `written "${l.text}"` : undefined} value={l.ends !== null && l.ends !== undefined ? `${l.ends} ends` : ''} valueSub={l.isNew ? 'new' : undefined} />{amberOf(l.key)}{amberOf(`${l.key}:ends`)}{crop(`warp:${i}`)}{i === 0 ? amberOf('ends') : null}</>)}
        {card.weft.map((l, i) => <><Row label={`Weft: ${l.name}`} sub={l.text && tidy(l.text) !== tidy(l.name) ? `written "${l.text}"` : undefined} value={l.share !== null && l.share !== undefined ? `${card.weftMode === 'percent' ? `${l.share}%` : card.weftMode === 'picks' ? `${l.share} picks` : `share ${l.share}`}` : ''} valueSub={l.isNew ? 'new' : undefined} />{amberOf(l.key)}{amberOf(`${l.key}:number`)}{crop(`weft:${i}`)}</>)}
      </div> : null}
      {amberKeys.filter((k) => !shown.has(k)).length ? <div class="group flush-card">{amberKeys.filter((k) => !shown.has(k)).map((k) => <><Row label={amberLabel(k)} value={k === 'warp_job' ? warpJobText(f.warp_job) : String(k in f ? (f[k] ?? '') : '')} />{amberOf(k)}</>)}</div> : null}
      {card.sanity ? <p class="chat-text">{card.sanity}</p> : null}
      {card.notes.map((n) => <p class="chat-text">{n}</p>)}
      {card.notStored.length ? <p class="chat-text">Not stored: {card.notStored.join(' · ')}</p> : null}
      <div class="chat-btns">
        <Button onClick={() => onSave(card)} disabled={!card.canSave || !!busy} busy={busy === 'save'}>Save</Button>
        <Button kind="secondary" onClick={onEditor} disabled={busy === 'save'}>Open in the full editor</Button>
        <Button kind="secondary" onClick={onDiscard} disabled={busy === 'save'}>Discard</Button>
      </div>
    </div>
  );
}

function CropImg({ canvas }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && canvas && canvas.toDataURL) ref.current.src = canvas.toDataURL();
  }, [canvas]);
  return <img ref={ref} class="chat-crop" alt="The cell in the picture" />;
}
