// The resolver (design sections 4, 8–12): fixed code between the AI's proposal and the Sheet. It matches names against
// the master, runs the duplicate checks, asks for gaps as labelled boxes and builds the review card. Nothing here
// writes; saveOps() hands rows to the store, which sends them only on a tap (I1).
//
// A draft is re-resolved from its raw proposal plus the answers given so far (draft.answers, keyed by question id),
// so answering is just recording a value and running resolve() again. resolve() returns the first open question, or
// the review card when there is none.
import { nameLike, matchYarn, parseMaster, constructionLike, constructionOf } from './match.js';
import { fabricKey, guardClaim, parseYarn, readWarpJob, weaveOf, yarnKey } from './keys.js';
import { parseNumber, readText, rsFrom, weftMode, weightKgPer100 } from './reader.js';
import { DEFAULT_TPM_DELTA, NE_TO_DENIER, fabricLabel, fmt, isTpm, num, rsText, stripRfd, warpJobOf, warpJobText, yarnDenier } from '../calc.js';
import { FUTURE_WARP_JOB, OLD_SCRIPT_WARP_JOB, copyWarpJob, sameJob, warpJobHistory } from '../warpJobs.js';
import { newId, today } from '../schema.js';
import { defaultsFor, sideTraits, writtenRates } from './defaults.js';

export const WEAVES = ['Plain', 'Cam', 'Dobby'];
// F3: head group names from the settled list (the typed name, upper case, with its RS → the master name and RS).
const HEAD_GROUPS = [
  { words: 'VISCOSE TWILL', name: 'Organza Twill' },
  { words: 'ROYAL TWILL', name: 'Organza Twill', rs: 54 },
  { words: 'DULL AQUA', name: 'PV Chanderi', rs: 48 },
  { words: 'GLASS GREIGE', name: 'Glass' },
];
// K4: the ranges the master holds today are worked out afresh each time; these are the fixed ones.
const RANGES = { denier: [5, 1000], ne: [6, 120], tpm: [100, 3500], rate: [50, 2000] };

export const tidy = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
const cap = (s) => String(s || '').trim().replace(/\s+/g, ' ').split(' ').map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');
export const labelOf = (f) => fabricLabel({ name: f.base_name ?? f.name, reed_space_in: f.reed_space_in, finish: f.finish });

// ---------- the draft ----------
export function newDraft(kind, raw, extra = {}) {
  return { id: newId('d'), kind, raw, answers: {}, confirmed: {}, learned: [], ids: { fabric: newId('f'), lines: {}, yarns: {}, rates: {} }, ...extra };
}

export function answerDraft(draft, qid, value) {
  return { ...draft, answers: { ...draft.answers, [qid]: value } };
}

export function confirmValue(draft, key) {
  return { ...draft, confirmed: { ...draft.confirmed, [key]: true } };
}

// ---------- names (F1–F5) ----------
export function cleanName(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  let finish = '';
  if (/\b(rfd|finish(ed)?)\b|\(rfd\)/i.test(s)) {
    finish = 'RFD';
    s = s.replace(/\(\s*rfd\s*\)|\b(rfd|finish(ed)?)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  }
  return { name: cap(s), finish };
}

function headGroup(name, rs) {
  const k = fabricKey(name, rs, true);
  const hit = HEAD_GROUPS.find((h) => h.words === k.text && (!h.rs || h.rs === Math.round(Number(rs) || 0)));
  return hit ? { name: hit.name, rs: hit.rs || rs } : null;
}

function fabricsList(ctx) {
  return Object.values(ctx.idx.fabricsById);
}

const rsSame = (a, b) => num(a) !== null && num(b) !== null && Math.abs(num(a) - num(b)) <= 0.5;
const finishOf = (f) => (String(f.finish || '').toUpperCase() === 'RFD' ? 'RFD' : 'Greige');

// ---------- yarn matching (section 9) ----------
function masterYarns(ctx) {
  if (!ctx._parsed) ctx._parsed = parseMaster(Object.values(ctx.idx.yarnsById));
  return ctx._parsed;
}

function yarnAliases(ctx) {
  return (ctx.aliases || []).filter((a) => a.kind === 'yarn').map((a) => ({ text: a.text, side: a.side, id: a.target_id }));
}

// Y1–Y4: one written yarn on one side → { how, pick, options, q }.
export function resolveYarnText(text, side, ctx, target) {
  const yarns = Object.values(ctx.idx.yarnsById);
  const m = matchYarn(text, yarns, side, yarnAliases(ctx), masterYarns(ctx));
  // Y4: on the "Changes to X" path, X's yarn on that side heads the candidates
  if (target && m.how !== 'exact' && m.how !== 'alias') {
    const own = (ctx.idx.linesByFabric[target.id] || []).filter((l) => l.side === side).map((l) => ctx.idx.yarnsById[l.yarn_id]).filter(Boolean);
    const extra = own.filter((y) => !m.options.some((o) => o.yarn.id === y.id)).map((y) => ({ yarn: y, p: parseYarn(y.name), tier: -1, why: `${labelOf(target)} uses it here` }));
    const marked = m.options.map((o) => (own.some((y) => y.id === o.yarn.id) ? { ...o, why: `${labelOf(target)} uses it here`, tier: -1 } : o));
    const options = [...extra, ...marked].sort((a, b) => a.tier - b.tier);
    if (options.length) return { ...m, how: 'ask', pick: null, options };
  }
  return m;
}

// Y11/Y9/Y10: a yarn written with a TPM in its name asks whether it is twisted in-house.
export const hasTpm = (text) => parseYarn(text).tpm !== null;

// The new-yarn card's prefills (Y9, Y10) from the written text.
export function newYarnPrefill(text, side, ctx, kind) {
  const p = parseYarn(text);
  const words = p.words;
  const material = words.includes('NYLON') ? 'Nylon' : words.includes('POLY') ? 'Polyester' : words.includes('VIS') || words.includes('VSF') || words.includes('LENZING') || words.includes('LIVA') || words.includes('ECOVERO') ? 'Viscose' : words.includes('COTTON') ? 'Cotton' : '';
  const lustre = words.includes('SD') ? 'SD' : words.includes('BRT') ? 'BRT' : words.includes('FD') ? 'FD' : words.includes('DULL') ? 'Dull' : '';
  const form = words.includes('MONO') ? 'Mono' : p.cls === 'spun' ? 'Spun' : words.includes('TEX') ? 'Textured' : words.includes('ATY') ? 'ATY' : words.includes('JARI') ? 'Jari' : '';
  const unit = p.cls === 'spun' ? 'Ne' : p.cls === 'fil' ? 'D' : '';
  if (kind === 'tpm') {
    // the base yarn: the name without its TPM part
    const baseText = String(text).replace(/\d{3,4}\s*tpm/i, ' ').replace(/\btpm\b/i, ' ').replace(/\b(s\s*\/\s*z|z\s*\/\s*s)\b/i, ' ').replace(/\s+/g, ' ').trim();
    const base = baseText ? matchYarn(baseText, Object.values(ctx.idx.yarnsById).filter((y) => !isTpm(y)), '', yarnAliases(ctx)) : null;
    return { name: String(text).trim(), kind: 'tpm', base_yarn_id: base && base.pick ? base.pick.id : '', baseText, baseMatch: base, tpm: p.tpm === null ? '' : String(p.tpm), twist: p.twist || 'S/Z', count: '', tpm_delta: String(DEFAULT_TPM_DELTA), speeds: {} };
  }
  return { name: String(text).trim(), kind: 'base', count: p.num === null ? '' : String(p.num), count_unit: unit, filaments: p.fil === null ? '' : String(p.fil), material, form, lustre, rate: '', rate_date: today(), notes: '', noCount: p.num === null };
}

// Y12: a new yarn whose parsed name equals an existing yarn's.
export function exactYarn(name, ctx) {
  const k = yarnKey(name);
  return Object.values(ctx.idx.yarnsById).find((y) => yarnKey(y.name) === k) || null;
}

// ---------- the fabric path ----------
// state: everything the questions and the card need, built in order; the first open question stops the build.
export function resolve(draft, ctx) {
  if (draft.kind === 'fabric') return resolveFabric(draft, ctx);
  if (draft.kind === 'yarn') return resolveYarn(draft, ctx);
  if (draft.kind === 'rates') return resolveRates(draft, ctx);
  if (draft.kind === 'changes') return resolveChanges(draft, ctx);
  if (draft.kind === 'delete') return resolveDelete(draft, ctx);
  return { type: 'done', draft };
}

function question(q) {
  return { type: 'question', ...q };
}

function resolveFabric(draft, ctx) {
  const raw = draft.raw;
  const a = draft.answers;
  const st = { notes: { unplaced: [...(raw.unplaced || [])], lines: [] }, warnings: [], amber: {}, learn: [], notSame: [] };
  // --- name and RS (F1, F2, T2) ---
  const cn = cleanName(raw.name);
  let name = cn.name;
  let finish = cn.finish || (String(raw.finish || '').toUpperCase() === 'RFD' ? 'RFD' : 'Greige');
  let rs = rsFrom(raw.rs);
  if (rs.note) st.notes.lines.push(rs.note);
  let rsValue = a.rsUnit === 'cm' && rs.value !== null ? Math.round((rs.value / 2.54) * 100) / 100 : rs.value;
  if (rsValue !== null && (rsValue < 30 || rsValue > 90) && !a.rsUnit) {
    return question({ id: 'rsUnit', kind: 'choice', title: `RS ${rsValue}: inches or cm?`, text: 'Reed space in the master is between 41 and 74 inches.', options: [{ value: 'in', label: 'Inches, as written' }, { value: 'cm', label: `Centimetres (${Math.round((rsValue / 2.54) * 100) / 100}″)` }] });
  }
  if (a.rsUnit === 'cm') st.notes.lines.push(`${rs.value} cm read as ${rsValue}″`);
  const key = fabricKey(name, rsValue, true);
  if (key.rsLabel !== null && rsValue !== null && key.rsLabel !== Math.round(rsValue)) {
    if (!a.rsLabel) return question({ id: 'rsLabel', kind: 'choice', title: `The name says ${key.rsLabel}, RS is ${rsValue}.`, text: 'Names are stored without the RS and shown with it.', options: [{ value: 'label', label: `${key.rsLabel} is only a label (shown as ${key.text ? cap(key.text.toLowerCase()) : name} ${Math.round(rsValue)})` }, { value: 'rs', label: `RS is ${key.rsLabel}` }, { value: 'name', label: `${key.rsLabel} is part of the name` }] });
    if (a.rsLabel === 'rs') rsValue = key.rsLabel;
    if (a.rsLabel !== 'name') name = name.replace(/\s*\d{2,3}\s*$/, '').trim();
  } else if (key.rsLabel !== null) name = name.replace(/\s*\d{2,3}\s*$/, '').trim();
  const hg = headGroup(name, rsValue);
  if (hg) { st.notes.lines.push(`${name} is ${hg.name} in the master`); name = hg.name; if (hg.rs) rsValue = hg.rs; }
  // F4: a learned fabric name
  const learned = (ctx.aliases || []).find((x) => x.kind === 'fabric' && x.text === tidy(name) && ctx.idx.fabricsById[x.target_id]);
  const different = new Set((ctx.aliases || []).filter((x) => x.kind === 'fabric-different' && x.text === tidy(name)).map((x) => x.target_id));
  if (learned) name = ctx.idx.fabricsById[learned.target_id].base_name;
  // --- name check (F5, F7) ---
  const fabrics = fabricsList(ctx);
  const myKey = fabricKey(name, rsValue, false);
  let target = null;
  let mode = 'new';
  if (draft._target && ctx.idx.fabricsById[draft._target]) { target = ctx.idx.fabricsById[draft._target]; mode = 'edit'; }
  if (!target) {
  const hits = fabrics.map((f) => ({ f, how: learned && f.id === learned.target_id ? 'same' : nameLike(myKey, fabricKey(f.base_name, f.reed_space_in, false)) })).filter((x) => x.how !== 'no');
  const sameName = hits.filter((x) => x.how === 'same');
  const alike = hits.filter((x) => (x.how === 'sound' || x.how === 'close') && !different.has(x.f.id) && a[`same:${x.f.id}`] !== 'no');
  const parts = hits.filter((x) => x.how === 'part');
  // the fabric itself comes first (F7a)
  let own = sameName.find((x) => rsSame(x.f.reed_space_in, rsValue) && finishOf(x.f) === finish);
  if (!own && alike.length) {
    const yes = alike.find((x) => a[`same:${x.f.id}`] === 'yes');
    if (yes) {
      st.learn.push({ kind: 'fabric', text: tidy(cn.name.replace(/\s*\d{2,3}\s*$/, '')), side: '', target_id: yes.f.id });
      name = yes.f.base_name;
      sameName.push(yes);
      own = rsSame(yes.f.reed_space_in, rsValue) && finishOf(yes.f) === finish ? yes : null;
    } else {
      const open = alike.filter((x) => !a[`same:${x.f.id}`]);
      if (open.length) {
        const ids = open.map((x) => x.f.id).join(',');
        if (!a[`samelist:${ids}`]) {
          return question({ id: `samelist:${ids}`, kind: 'choice', title: open.length === 1 ? `Is this the same quality as ${labelOf(open[0].f)}?` : 'Is this one of these?', text: `You wrote "${cn.name}". ${open.length === 1 ? 'The name sounds the same.' : 'These names sound the same.'}`, options: [...open.map((x) => ({ value: `yes:${x.f.id}`, label: `Yes, it is ${labelOf(x.f)}`, sub: constructionText(x.f, ctx) })), { value: 'none', label: open.length === 1 ? 'No, a different quality' : 'None of these' }], answers: open.map((x) => `same:${x.f.id}`) });
        }
      }
    }
  }
  for (const x of alike) if (a[`same:${x.f.id}`] === 'no' && !different.has(x.f.id)) st.learn.push({ kind: 'fabric-different', text: tidy(cn.name.replace(/\s*\d{2,3}\s*$/, '')), side: '', target_id: x.f.id });
  if (own) { target = own.f; mode = 'edit'; }
  else if (sameName.length) {
    const sameRs = sameName.filter((x) => rsSame(x.f.reed_space_in, rsValue));
    if (sameRs.length) {
      const x = sameRs[0];
      const ans = a[`finish:${x.f.id}`];
      if (!ans) return question({ id: `finish:${x.f.id}`, kind: 'choice', title: `The ${finish === 'RFD' ? 'RFD' : 'greige'} version of ${labelOf(x.f)}?`, text: `${labelOf(x.f)} is in the master as ${finishOf(x.f) === 'RFD' ? 'RFD' : 'greige'}.`, options: [{ value: 'yes', label: `Yes, the ${finish === 'RFD' ? 'RFD' : 'greige'} version` }, { value: 'no', label: 'No, a separate fabric (rename it)' }] });
      if (ans === 'yes') { name = x.f.base_name; mode = 'copy-finish'; st.copyOf = x.f; }
      else if (!a.gapsName) return question({ id: 'gapsName', kind: 'form', title: 'Name', text: `Give it a name of its own; "${name}" at RS ${rsText(rsValue)} is ${labelOf(x.f)}.`, fields: [{ key: 'name', label: 'Quality name', value: name, type: 'text', required: true }] });
      else name = cleanName(a.gapsName.name).name;
    } else {
      const x = sameName[0];
      const ans = a[`newrs:${x.f.id}`];
      if (!ans) return question({ id: `newrs:${x.f.id}`, kind: 'choice', title: `A new RS of ${labelOf(x.f)}, or a separate fabric?`, text: `${sameName.map((y) => labelOf(y.f)).join(', ')} ${sameName.length === 1 ? 'is' : 'are'} in the master with this name.`, options: [{ value: 'newrs', label: `New RS ${rsText(rsValue)} of ${x.f.base_name}` }, { value: 'separate', label: 'A separate fabric with this name' }] });
      if (ans === 'newrs') { name = x.f.base_name; mode = 'copy-rs'; st.copyOf = x.f; }
    }
  }
  for (const x of parts) if (!target || x.f.id !== target.id) st.notes.lines.push(`Similar name: ${labelOf(x.f)}`);
  // F7a: once the fabric itself is found, names that only sound alike are lines on the card, not questions
  if (own) for (const x of alike) if (x.f.id !== own.f.id && !a[`same:${x.f.id}`]) st.notes.lines.push(`Sounds like: ${labelOf(x.f)}`);
  }
  // --- yarns (section 9) ---
  const sides = { warp: raw.warp || [], weft: raw.weft || [] };
  const lines = { warp: [], weft: [] };
  const seenText = {};
  for (const side of ['warp', 'weft']) {
    for (let i = 0; i < sides[side].length; i++) {
      const l = sides[side][i];
      let text = String(l.yarn || '').trim();
      let number = side === 'weft' ? l.number : undefined;
      // end gate: a pick number glued onto a weft yarn ("80s vsf 2", number blank) is split off when the yarn without
      // it is in the master and the whole text is not; the card says how it was read
      if (side === 'weft' && !String(number ?? '').trim()) {
        const glued = text.match(/^(.*\S)\s+(\d{1,2}(?:\.\d+)?)$/);
        if (glued) {
          const whole = resolveYarnText(text, side, ctx, null);
          const head = resolveYarnText(glued[1], side, ctx, null);
          if (whole.how !== 'exact' && whole.how !== 'alias' && (head.how === 'exact' || head.how === 'alias')) {
            const qid = `glued:weft:${i}`;
            if (!a[qid]) return question({ id: qid, kind: 'choice', title: `"${text}": is ${glued[2]} the weft number?`, text: `${head.pick.name} is in the master; "${text}" is not.`, options: [{ value: 'number', label: `Yes: ${head.pick.name}, weft number ${glued[2]}` }, { value: 'name', label: `No: "${text}" is the yarn` }] });
            if (a[qid] === 'number') { st.notes.lines.push(`"${text}" read as ${head.pick.name}, weft number ${glued[2]}`); text = glued[1]; number = glued[2]; }
          }
        }
      }
      const lineKey = `${side}:${i}`;
      const line = { side, i, text, ends: side === 'warp' ? l.ends : undefined, number, yarnId: '', how: 'none', newYarn: null, master: null };
      if (!text) { line.how = 'blank'; lines[side].push(line); continue; }
      const tk = tidy(text);
      // Y8: the same yarn written twice is asked about once
      if (seenText[tk]) { const first = seenText[tk]; Object.assign(line, { yarnId: first.yarnId, how: first.how, newYarn: first.newYarn, master: first.master, shared: first.key }); lines[side].push(line); continue; }
      const m = resolveYarnText(text, side, ctx, target);
      const ans = a[`yarn:${lineKey}`];
      if (ans && ans !== 'new' && ctx.idx.yarnsById[ans]) {
        line.yarnId = ans; line.how = 'picked'; line.master = ctx.idx.yarnsById[ans];
        const masterName = tidy(line.master.name);
        if (masterName !== tk) st.learn.push({ kind: 'yarn', text: tk, side, target_id: ans });
      } else if (m.how === 'exact' || m.how === 'alias') {
        line.yarnId = m.pick.id; line.how = m.how; line.master = m.pick;
      } else if (m.how === 'ask' && !ans) {
        const close = m.options.filter((o) => o.tier <= 2);
        const more = m.options.filter((o) => o.tier > 2);
        return question({ id: `yarn:${lineKey}`, kind: 'yarn', title: `Which yarn is "${text}"?`, text: `${side === 'warp' ? 'Warp' : 'Weft'} yarn${target ? ` of ${labelOf(target)}` : ''}.`, close: close.map((o) => ({ value: o.yarn.id, label: o.yarn.name, sub: o.why })), more: more.map((o) => ({ value: o.yarn.id, label: o.yarn.name, sub: o.why })), moreOpen: !close.length, none: { value: 'new', label: 'None of these: new yarn' } });
      } else {
        // a new yarn (Y5, Y9–Y12)
        const ex = exactYarn(text, ctx);
        if (ex) { line.yarnId = ex.id; line.how = 'exact'; line.master = ex; }
        else {
          const kindAns = a[`tpmkind:${lineKey}`];
          if (hasTpm(text) && !kindAns) return question({ id: `tpmkind:${lineKey}`, kind: 'choice', title: `"${text}": twisted in-house on a base yarn, or bought as it is?`, options: [{ value: 'tpm', label: 'Twisted in-house (TPM yarn on a base yarn)' }, { value: 'base', label: 'Bought as it is (a yarn of its own)' }] });
          const kind = kindAns === 'tpm' ? 'tpm' : 'base';
          const form = a[`newyarn:${lineKey}`];
          const pre = newYarnPrefill(text, side, ctx, kind);
          if (kind === 'tpm' && !pre.base_yarn_id) {
            // the base yarn is missing: its card comes first (Y10); both are saved together
            const baseForm = a[`newbase:${lineKey}`];
            if (!baseForm) return question({ id: `newbase:${lineKey}`, kind: 'newyarn', yarnKind: 'base', title: `Base yarn of "${text}"`, text: `No base yarn matches "${pre.baseText || text}". Add it first.`, prefill: newYarnPrefill(pre.baseText || text, side, ctx, 'base'), candidates: pre.baseMatch ? pre.baseMatch.options.map((o) => ({ value: o.yarn.id, label: o.yarn.name, sub: o.why })) : [] });
            if (baseForm.useId) pre.base_yarn_id = baseForm.useId;
            else { line.newBase = { ...baseForm, id: draft.ids.yarns[`base:${lineKey}`] || (draft.ids.yarns[`base:${lineKey}`] = newId('y')) }; pre.base_yarn_id = line.newBase.id; }
          }
          if (!form) return question({ id: `newyarn:${lineKey}`, kind: 'newyarn', yarnKind: kind, title: `New ${kind === 'tpm' ? 'TPM ' : ''}yarn: ${text}`, prefill: pre, candidates: m.options.map((o) => ({ value: o.yarn.id, label: o.yarn.name, sub: o.why })), newBase: line.newBase || null });
          if (form.useId && ctx.idx.yarnsById[form.useId]) { line.yarnId = form.useId; line.how = 'picked'; line.master = ctx.idx.yarnsById[form.useId]; }
          else {
            const dup = exactYarn(form.name, ctx);
            if (dup) return question({ id: `newyarn:${lineKey}`, kind: 'newyarn', yarnKind: kind, title: `New ${kind === 'tpm' ? 'TPM ' : ''}yarn: ${text}`, prefill: { ...pre, ...form }, candidates: m.options.map((o) => ({ value: o.yarn.id, label: o.yarn.name, sub: o.why })), exact: dup, newBase: line.newBase || null });
            line.newYarn = { ...form, kind, id: draft.ids.yarns[lineKey] || (draft.ids.yarns[lineKey] = newId('y')) };
            if (line.newBase) line.newYarn.base_yarn_id = line.newBase.id;
            line.how = 'new';
            line.yarnId = line.newYarn.id;
          }
        }
      }
      line.key = lineKey;
      seenText[tk] = line;
      lines[side].push(line);
    }
  }
  // --- construction check (F6, F7), after the yarns are known ---
  const mine = { rs: rsValue, ppi: parseNumber(raw.pick).value, warp: lines.warp.filter((l) => l.yarnId).map((l) => ({ yarn: l.yarnId, ends: parseNumber(l.ends).value })), weft: lines.weft.filter((l) => l.yarnId).map((l) => ({ yarn: l.yarnId, parts: 1 })) };
  const twinOf = (f) => target && f.id !== target.id && tidy(f.base_name) === tidy(target.base_name) && rsSame(f.reed_space_in, target.reed_space_in);
  if (mine.warp.length && mine.weft.length && mine.rs !== null && mine.ppi !== null) {
    for (const f of fabrics) {
      if (target && (f.id === target.id || twinOf(f))) continue;
      if (st.copyOf && (f.id === st.copyOf.id)) continue;
      if (different.has(f.id) || a[`cons:${f.id}`] === 'no') continue;
      const r = constructionLike(mine, constructionOf(f, ctx.idx.linesByFabric[f.id] || []));
      if (r === 'same' && !target) {
        const ans = a[`cons:${f.id}`];
        if (!ans) return question({ id: `cons:${f.id}`, kind: 'choice', title: `Same construction as ${labelOf(f)}. Is it ${labelOf(f)} under another name?`, text: constructionText(f, ctx), options: [{ value: 'yes', label: `Yes, it is ${labelOf(f)}` }, { value: 'no', label: `No, a different quality named ${name}` }] });
        if (ans === 'yes') { target = f; mode = 'edit'; name = f.base_name; st.learn.push({ kind: 'fabric', text: tidy(cn.name.replace(/\s*\d{2,3}\s*$/, '')), side: '', target_id: f.id }); }
      } else if (r === 'same' && target) st.notes.lines.push(`Same construction as ${labelOf(f)}`);
      else if (r === 'near') st.warnings.push(`Close to ${labelOf(f)}: ${nearText(mine, f, ctx)}`);
    }
  }
  for (const f of fabrics) if (a[`cons:${f.id}`] === 'no' && !different.has(f.id)) st.learn.push({ kind: 'fabric-different', text: tidy(cn.name.replace(/\s*\d{2,3}\s*$/, '')), side: '', target_id: f.id });
  // --- numbers (T4, T5) ---
  const pick = parseNumber(raw.pick).value;
  let wm = weftMode(lines.weft, pick);
  if (wm === 'ask' && target) {
    // the numbers are the stored pick shares of this very fabric: nothing to ask
    const stored = (ctx.idx.linesByFabric[target.id] || []).filter((l) => l.side === 'weft');
    const real = lines.weft.filter((l) => l.how !== 'blank');
    if (stored.length === real.length && real.every((l, i) => stored[i].yarn_id === l.yarnId && parseNumber(String(l.number || '').replace(/%$/, '')).value === num(stored[i].parts))) wm = 'ratio';
  }
  if (wm === 'ask') {
    if (!a.weftnums) return question({ id: 'weftnums', kind: 'choice', title: 'What are these numbers?', text: lines.weft.map((l) => `${l.text}: ${l.number}`).join(' · '), options: [{ value: 'picks', label: 'Picks per yarn' }, { value: 'percent', label: 'Per cent of the picks' }, { value: 'ratio', label: 'A ratio' }] });
    wm = a.weftnums;
  }
  const warpEnds = lines.warp.map((l) => parseNumber(l.ends).value);
  const unplacedEnds = st.notes.unplaced.find((u) => /^Ends:/i.test(u));
  if (unplacedEnds && warpEnds.every((e) => e !== null) && warpEnds.length) {
    const total = parseNumber(unplacedEnds.replace(/^Ends:/i, '')).value;
    const sum = warpEnds.reduce((s, e) => s + e, 0);
    if (total !== null && Math.abs(total - sum) > 0.5) {
      if (!a.ends) return question({ id: 'ends', kind: 'choice', title: `Ends: ${total} written, ${sum} from the yarn lines. Which is right?`, options: [{ value: 'lines', label: `${sum} (the yarn lines)` }, { value: 'total', label: `${total} (the Ends line)` }] });
      if (a.ends === 'total' && lines.warp.length === 1) lines.warp[0].ends = String(total);
    }
    st.notes.unplaced = st.notes.unplaced.filter((u) => u !== unplacedEnds);
  }
  // --- gaps (G1–G4) ---
  const g = a.gaps || {};
  // a yarn picked in the form counts before the gaps are listed, or the form would ask for it again for ever
  if (g.yarn_warp) lines.warp.push({ side: 'warp', i: lines.warp.length, text: '', ends: String(g['ends:warp:new'] || ''), yarnId: g.yarn_warp, how: 'picked', master: ctx.idx.yarnsById[g.yarn_warp], key: 'warp:new' });
  if (g.yarn_weft) lines.weft.push({ side: 'weft', i: lines.weft.length, text: '', number: String(g['share:weft:new'] || ''), yarnId: g.yarn_weft, how: 'picked', master: ctx.idx.yarnsById[g.yarn_weft], key: 'weft:new' });
  // shortage and VATAV of a new fabric: the box in the form, else as written, else the default for its yarns
  const traits = sideTraits(lines, ctx.idx);
  const auto = defaultsFor(traits);
  let written = {};
  if (mode !== 'edit') {
    const w = writtenRates(st.notes.unplaced);
    written = w.values;
    st.notes.unplaced = w.rest;
    // an RFD copy keeps its greige fabric's VATAV
    if (mode === 'copy-finish') auto.vatav = num(st.copyOf.vatav_pct) ?? auto.vatav;
  }
  const rate = (key) => num(g[key]) ?? written[key] ?? auto[key];
  const f = {
    name: g.name !== undefined ? cleanName(g.name).name : name,
    rs: g.rs !== undefined ? num(g.rs) : rsValue,
    pick: g.pick !== undefined ? num(g.pick) : pick,
    weave: g.weave || weaveOf(raw.weave) || (target ? target.weave : ''),
    finish: mode === 'edit' ? finishOf(target) : finish,
    reed: g.reed !== undefined ? String(g.reed) : String(raw.reed || '').trim(),
    greige_width: null, // 1.46.0: greige width is no longer used; a width the AI reads is ignored and never saved
    price: g.price !== undefined ? num(g.price) : parseNumber(raw.price).value,
    loom_rpm: g.loom_rpm !== undefined ? num(g.loom_rpm) : parseNumber(raw.loom_rpm).value,
    loom_rpm_dp: g.loom_rpm_dp !== undefined ? num(g.loom_rpm_dp) : null,
    vatav: mode === 'edit' ? num(g.vatav) : rate('vatav'),
    design_note: g.design_note !== undefined ? String(g.design_note) : '',
    units: g.units || (ctx.lastUnits || []),
    warp_shortage: rate('warp_shortage'), weft_shortage: rate('weft_shortage'),
  };
  // --- outside warping charge (1.48.0): as written with its unit; a missing unit is asked, an unreadable one is not stored ---
  const wj = resolveJob(raw, a, target, ctx);
  if (wj && wj.question) return wj.question;
  if (wj && wj.unread) st.notes.unplaced.push(`Outside warping ${wj.unread}`);
  // a copy of a fabric in the master carries its charge, as Duplicate does, unless the message gives one
  f.warp_job = wj && wj.job ? wj.job : st.copyOf ? copyWarpJob(st.copyOf.id, ctx.idx) || null : null;
  for (const l of lines.warp) if (g[`ends:${l.key}`] !== undefined) l.ends = String(g[`ends:${l.key}`]);
  for (const l of lines.weft) if (g[`share:${l.key}`] !== undefined) l.number = String(g[`share:${l.key}`]);
  const missing = [];
  if (mode !== 'edit') {
    if (!f.name) missing.push({ key: 'name', label: 'Quality name', type: 'text', required: true });
    if (f.rs === null) missing.push({ key: 'rs', label: 'Reed space', type: 'number', suffix: 'in', required: true });
    if (f.pick === null) missing.push({ key: 'pick', label: 'Pick (PPI)', type: 'number', required: true });
    if (!f.weave) missing.push({ key: 'weave', label: 'Weave', type: 'weave', required: true });
    const realWarp = lines.warp.filter((l) => l.how !== 'blank');
    if (!realWarp.length) missing.push({ key: 'warp', label: 'Warp yarn', type: 'yarn', side: 'warp', required: true });
    for (const l of realWarp) if (parseNumber(l.ends).value === null) missing.push({ key: `ends:${l.key}`, label: `Ends of ${l.master ? l.master.name : l.text}`, type: 'number', required: true });
    const realWeft = lines.weft.filter((l) => l.how !== 'blank');
    if (!realWeft.length) missing.push({ key: 'weft', label: 'Weft yarn', type: 'yarn', side: 'weft', required: true });
    if (realWeft.length > 1) for (const l of realWeft) if (parseNumber(String(l.number || '').replace(/%$/, '')).value === null) missing.push({ key: `share:${l.key}`, label: `Pick share of ${l.master ? l.master.name : l.text}`, type: 'number', required: true });
  }
  if (missing.length) {
    const more = moreFields(f);
    // which boxes follow the yarns picked in the form: not those with a figure written in the message
    const follow = { sides: traits, keys: ['warp_shortage', 'weft_shortage', 'vatav'].filter((k) => written[k] === undefined && !(k === 'vatav' && mode === 'copy-finish')) };
    const form = { id: 'gaps', kind: 'form', title: 'Still needed', fields: missing, more, follow };
    if (a.gaps) return question({ ...form, text: 'Some boxes are still empty.', values: g });
    const shortage = traits.warp.known && traits.weft.known ? `Shortage is ${f.warp_shortage}% warp and ${f.weft_shortage}% weft` : 'Shortage is 15% on a side with a TPM yarn, else 10%';
    return question({ ...form, text: `Fill these in to go on. ${shortage}, ${f.vatav !== null ? `VATAV ${f.vatav}%, ` : ''}finish ${f.finish} unless you change them under Add more.` });
  }
  if (g.finish) f.finish = g.finish === 'RFD' ? 'RFD' : 'Greige';
  // --- the review card (section 11), checks (K1–K7), amber (P4) ---
  return { type: 'review', card: buildCard(draft, ctx, { f, lines, wm, mode, target, st, raw, finish: f.finish }) };
}

// The outside warping charge a construction or an edit gives: { job: { basis, rate, date } }, { question }, { unread } (text
// that can't be used) or null (none given). raw.warp_job is the text as written; raw.warp_job_date its date, blank = today;
// raw._jobHow 'add' / 'percent' works on the charge in use.
function resolveJob(raw, a, target, ctx) {
  const text = String(raw.warp_job ?? '').trim();
  if (!text) return null;
  const now = ctx.now || today();
  const cur = target ? warpJobOf(target.id, { warpJobsByFabric: ctx.idx.warpJobsByFabric || {} }) : null;
  if (ctx.warpJobs === false) return { question: question({ id: 'info', kind: 'info', title: OLD_SCRIPT_WARP_JOB, text: 'Nothing was saved. Send it again without the outside warping charge, or after the update.' }) };
  const moves = raw._jobHow === 'add' || raw._jobHow === 'percent';
  const j = readWarpJob(moves ? text.replace(/^[+-]\s*/, '') : text);
  if (!j) return raw._jobHow ? { question: question({ id: 'info', kind: 'info', title: `I could not read "${text}" as an outside warping charge.`, text: 'Give it per kg of warp or per metre, like "₹30/kg", or say "in-house".' }) } : { unread: text };
  if (j.basis === 'other') return { question: question({ id: 'info', kind: 'info', title: `"${text}" can't be used as an outside warping charge.`, text: 'Give it per kg of warp or per metre, like "₹30/kg".' }) };
  const dText = String(raw.warp_job_date || j.date || '').trim();
  const date = dateFrom(dText, now);
  if (dText && date === now && dateFrom(dText, '2099-06-15') === '2099-06-15' && dateFrom(dText, '2098-03-14') === '2098-03-14' && !/^(today|aaj|now|abhi|ab)$/i.test(dText)) return { question: question({ id: 'info', kind: 'info', title: `I could not read "${dText}" as a date.`, text: 'Send it again with a date like 1 Dec.' }) };
  if (date > now) return { question: question({ id: 'info', kind: 'info', title: FUTURE_WARP_JOB, text: `${dText} is in the future.` }) };
  // a date without a year that comes up in the next three months is that one: on 23 Dec, "25 Dec" and "1 Jan" are not last year's
  const noYear = dateFrom(dText, '2099-06-15').slice(0, 4) !== dateFrom(dText, '2095-06-15').slice(0, 4);
  if (dText && noYear && Date.parse(now) - Date.parse(date) > 273 * 864e5) return { question: question({ id: 'info', kind: 'info', title: FUTURE_WARP_JOB, text: `${dText} is in the future. If you mean ${fmt.date(date)}, send it again with the year.` }) };
  if (j.basis === 'in-house') return { job: { basis: 'in-house', rate: '', date } };
  let basis = j.basis || a.jobbasis || '';
  let rate = j.rate;
  if (moves) {
    if (!cur) return { question: question({ id: 'info', kind: 'info', title: `${target ? labelOf(target) : 'This fabric'} has no outside warping charge yet, so "${text}" can't be worked out.`, text: 'Give the charge itself, like "₹30/kg".' }) };
    const sign = /^-/.test(text) ? -1 : 1;
    basis = cur.basis;
    rate = Math.round((raw._jobHow === 'add' ? cur.rate + sign * j.rate : cur.rate * (1 + (sign * j.rate) / 100)) * 1000) / 1000;
    if (!(rate > 0)) return { question: question({ id: 'info', kind: 'info', title: `That makes the outside warping charge ₹${rate}.`, text: 'Say "in-house" if the warping is no longer done outside.' }) };
  }
  if (!basis) return { question: question({ id: 'jobbasis', kind: 'choice', title: `Outside warping ₹${rate}: per kg of warp or per metre?`, options: [{ value: 'kg', label: `₹${rate} per kg of warp` }, { value: 'metre', label: `₹${rate} per greige metre` }] }) };
  return { job: { basis, rate, date } };
}

function moreFields(f) {
  return [
    { key: 'finish', label: 'Finish', type: 'finish', value: f.finish },
    { key: 'reed', label: 'Reed', type: 'text', value: f.reed },
    { key: 'warp_shortage', label: 'Warp shortage', type: 'number', suffix: '%', value: f.warp_shortage },
    { key: 'weft_shortage', label: 'Weft shortage', type: 'number', suffix: '%', value: f.weft_shortage },
    { key: 'loom_rpm', label: 'Loom RPM (single panna)', type: 'number', value: f.loom_rpm },
    { key: 'loom_rpm_dp', label: 'Loom RPM (double panna)', type: 'number', value: f.loom_rpm_dp },
    { key: 'price', label: 'Selling price', type: 'number', prefix: '₹', value: f.price },
    { key: 'vatav', label: 'VATAV', type: 'number', suffix: '%', value: f.vatav },
    { key: 'design_note', label: 'Design note or code', type: 'text', value: f.design_note },
    { key: 'units', label: 'Units', type: 'units', value: f.units },
  ];
}

export function constructionText(f, ctx) {
  const ls = ctx.idx.linesByFabric[f.id] || [];
  const nm = (l) => (ctx.idx.yarnsById[l.yarn_id] || {}).name || 'yarn';
  const warp = ls.filter((l) => l.side === 'warp').map((l) => `${nm(l)}${num(l.ends) !== null ? ` ${num(l.ends)}` : ''}`).join(' + ');
  const weft = ls.filter((l) => l.side === 'weft').map(nm).join(' + ');
  return `${warp || '—'} × ${weft || '—'} · RS ${f.reed_space_in ?? '—'} · pick ${f.ppi ?? '—'}`;
}

function nearText(mine, f, ctx) {
  const c = constructionOf(f, ctx.idx.linesByFabric[f.id] || []);
  const parts = [];
  if (Math.abs(mine.ppi - c.ppi) > 0.5) parts.push(`pick ${mine.ppi} against ${c.ppi}`);
  if (Math.abs(mine.rs - c.rs) > 0.5) parts.push(`RS ${mine.rs} against ${c.rs}`);
  const e1 = mine.warp.reduce((s, l) => s + (l.ends || 0), 0), e2 = c.warp.reduce((s, l) => s + (Number(l.ends) || 0), 0);
  if (e1 && e2 && Math.abs(e1 - e2) > 0.005 * Math.max(e1, e2)) parts.push(`ends ${e1} against ${e2}`);
  return parts.join(', ') || 'near the same';
}

// ---------- the review card ----------
function shareOf(line, wm) {
  const n = parseNumber(String(line.number || '').replace(/%$/, '')).value;
  if (wm === 'none' || n === null) return null;
  return n;
}

export function buildCard(draft, ctx, s) {
  const { f, lines, wm, mode, target, st, raw } = s;
  const idx = ctx.idx;
  const warnings = [...st.warnings];
  const amber = {};
  const rangeOf = (key) => {
    const vals = fabricsList(ctx).map((x) => num(key === 'epi' ? (idx.linesByFabric[x.id] || []).filter((l) => l.side === 'warp').reduce((t, l) => t + (num(l.ends) || 0), 0) / (num(x.reed_space_in) || 1) : x[key])).filter((v) => v !== null && v > 0);
    if (!vals.length) return null;
    return [Math.min(...vals) * 0.8, Math.max(...vals) * 1.2];
  };
  const amberIf = (key, value, text) => { if (!draft.confirmed[key]) amber[key] = text; };
  // K4: 20% outside what the master holds
  const rPick = rangeOf('ppi'), rRs = rangeOf('reed_space_in'), rEpi = rangeOf('epi');
  if (f.pick !== null && rPick && (f.pick < rPick[0] || f.pick > rPick[1])) amberIf('pick', f.pick, `Pick ${f.pick} is outside the usual ${Math.round(rPick[0] / 0.8)}–${Math.round(rPick[1] / 1.2)}`);
  if (f.rs !== null && rRs && (f.rs < rRs[0] || f.rs > rRs[1])) amberIf('rs', f.rs, `RS ${f.rs} is outside the usual ${Math.round(rRs[0] / 0.8)}–${Math.round(rRs[1] / 1.2)}`);
  const totalEnds = lines.warp.reduce((t, l) => t + (parseNumber(l.ends).value || 0), 0);
  if (totalEnds && f.rs && rEpi) { const epi = totalEnds / f.rs; if (epi < rEpi[0] || epi > rEpi[1]) amberIf('ends', totalEnds, `${Math.round(epi)} ends per inch is outside the usual ${Math.round(rEpi[0] / 0.8)}–${Math.round(rEpi[1] / 1.2)}`); }
  // picture readings and "unsure" fields (P3, P4)
  for (const [key, text] of Object.entries(draft.amberFields || {})) if (!draft.confirmed[key]) amber[key] = text;
  // K2: weft picks per yarn add up to the pick
  if (wm === 'picks' && f.pick !== null) {
    const sum = lines.weft.reduce((t, l) => t + (shareOf(l, wm) || 0), 0);
    if (Math.abs(sum - f.pick) > 0.5) warnings.push(`Weft picks add up to ${sum}, pick is ${f.pick}`);
  }
  // K3: weight, no shortage
  const denierOf = (l) => (l.master ? yarnDenier(l.master, idx) : l.newYarn ? newYarnDenier(l.newYarn, idx) : null);
  let gpm = 0, gpmOk = true;
  for (const l of lines.warp) { const d = denierOf(l), e = parseNumber(l.ends).value; if (d && e) gpm += (e * d) / 9000; else gpmOk = false; }
  const sh = weftSharesOf(lines.weft, wm);
  for (const l of lines.weft) { const d = denierOf(l); if (d && f.pick && f.rs) gpm += (f.pick * f.rs * sh(l) * d) / 9000; else gpmOk = false; }
  const written = weightKgPer100(raw.weight);
  if (written !== null && gpmOk && gpm) {
    const calc = gpm / 10;
    const gap = ((calc - written) / written) * 100;
    if (Math.abs(gap) > 5) warnings.push(`Weight: ${calc.toFixed(3)} kg per 100 m from the construction, ${written.toFixed(3)} written (${gap > 0 ? '+' : ''}${gap.toFixed(1)}%)`);
  }
  // K7: a yarn with no rate
  const noRate = lines.warp.concat(lines.weft).filter((l) => l.master && !isTpm(l.master) && !(idx.ratesByYarn[l.master.id] || []).length).map((l) => l.master.name);
  const notes = [...st.notes.lines];
  if (noRate.length) notes.push(`No rate yet: ${[...new Set(noRate)].join(', ')}`);
  // an older-dated charge goes into the history only
  if (target && f.warp_job) {
    const newest = warpJobHistory(target.id, idx)[0];
    if (newest && newest.date > f.warp_job.date) notes.push(`${newest.text} from ${fmt.date(newest.date)} is newer, so it stays in use.`);
  }
  const notStored = [];
  if (raw.weight) notStored.push(`Weight ${raw.weight}`);
  if (raw.border) notStored.push(`Border ${raw.border}`);
  for (const u of st.notes.unplaced) notStored.push(u);
  // RM cost per metre where rates exist (V5)
  let rm = 0, rmOk = true;
  for (const l of lines.warp.concat(lines.weft)) {
    const r = l.master && !isTpm(l.master) ? (idx.ratesByYarn[l.master.id] || [])[0] : l.master && isTpm(l.master) ? (idx.ratesByYarn[l.master.base_yarn_id] || [])[0] : null;
    const d = denierOf(l);
    const g = l.side === 'warp' ? (d && parseNumber(l.ends).value ? (parseNumber(l.ends).value * d) / 9000 : null) : d && f.pick && f.rs ? (f.pick * f.rs * sh(l) * d) / 9000 : null;
    if (r && g !== null) rm += (g / 1000) * (num(r.rate) + (l.master && isTpm(l.master) ? (num(l.master.tpm_delta) ?? DEFAULT_TPM_DELTA) : 0));
    else rmOk = false;
  }
  const sanity = gpmOk && gpm ? `${gpm.toFixed(1)} g/m${f.greige_width ? `, GSM ${(gpm / (f.greige_width * 0.0254)).toFixed(1)}` : f.rs ? `, GSM ${(gpm / (f.rs * 0.0254)).toFixed(1)} on reed space` : ''}${rmOk ? `, raw material ₹${rm.toFixed(2)}/m` : ''}` : '';
  const yarnLines = (side) => lines[side].filter((l) => l.how !== 'blank').map((l) => ({ key: l.key, side, text: l.text, name: l.master ? l.master.name : l.newYarn ? l.newYarn.name : l.text, isNew: l.how === 'new', yarnId: l.yarnId, ends: side === 'warp' ? parseNumber(l.ends).value : undefined, share: side === 'weft' ? shareOf(l, wm) : undefined, number: l.number, newYarn: l.newYarn, newBase: l.newBase || null }));
  const card = {
    mode, target, title: mode === 'edit' ? `Changes to ${labelOf(target)}` : `New fabric: ${fabricLabel({ name: f.name, reed_space_in: f.rs, finish: f.finish })}`,
    fields: { name: f.name, rs: f.rs, pick: f.pick, reed: f.reed, weave: f.weave, finish: f.finish, greige_width: f.greige_width, price: f.price, loom_rpm: f.loom_rpm, loom_rpm_dp: f.loom_rpm_dp, vatav: f.vatav, design_note: f.design_note, units: f.units, warp_shortage: f.warp_shortage, weft_shortage: f.weft_shortage, warp_job: f.warp_job || null },
    warp: yarnLines('warp'), weft: yarnLines('weft'), weftMode: wm,
    warnings, amber, notes, notStored, sanity, learn: st.learn, copyOf: st.copyOf || null,
    changes: [],
  };
  if (mode === 'edit') card.changes = editChanges(card, ctx, draft);
  card.nothing = mode === 'edit' && !card.changes.length;
  card.canSave = !Object.keys(amber).length && !card.nothing && (mode !== 'edit' || card.changes.some((c) => c.ticked));
  return card;
}

export function weftSharesOf(weftLines, wm) {
  const real = weftLines.filter((l) => l.how !== 'blank');
  const n = (l) => { const v = shareOf(l, wm); return v === null ? 1 : v; };
  const total = real.reduce((t, l) => t + n(l), 0) || 1;
  return (l) => n(l) / total;
}

function newYarnDenier(y, idx) {
  if (y.kind === 'tpm') { const b = idx.yarnsById[y.base_yarn_id]; return num(y.count) || (b ? yarnDenier(b, idx) : null); }
  const c = num(y.count);
  if (!c) return null;
  return y.count_unit === 'Ne' ? NE_TO_DENIER / c : c;
}

// E1, E3: differences between the card and the stored fabric. A field named in a plain-word edit starts ticked
// (draft.ticked); differences found by reading a whole construction start unticked.
function editChanges(card, ctx, draft) {
  const t = card.target;
  const idx = ctx.idx;
  const out = [];
  const ticked = draft.ticked || {};
  const given = draft.raw._given || {};
  const add = (key, label, from, to) => { if (String(from ?? '') !== String(to ?? '')) out.push({ key, label, from, to, ticked: !!ticked[key] }); };
  if (given.name !== false && card.fields.name && tidy(card.fields.name) !== tidy(t.base_name)) add('name', 'Name', t.base_name, card.fields.name);
  if (card.fields.pick !== null && (draft.raw.pick || ticked.pick)) add('pick', 'Pick', num(t.ppi), card.fields.pick);
  if (card.fields.rs !== null && (draft.raw.rs || ticked.rs) && !rsSame(t.reed_space_in, card.fields.rs)) add('rs', 'RS', num(t.reed_space_in), card.fields.rs);
  if (card.fields.reed && String(card.fields.reed) !== String(t.reed ?? '')) add('reed', 'Reed', t.reed ?? '', card.fields.reed);
  if (draft.raw.weave && card.fields.weave && card.fields.weave !== t.weave) add('weave', 'Weave', t.weave, card.fields.weave);
  if (card.fields.price !== null && num(t.price) !== card.fields.price) add('price', 'Selling price', num(t.price), card.fields.price);
  if (card.fields.loom_rpm !== null && num(t.loom_rpm) !== card.fields.loom_rpm) add('loom_rpm', 'Loom RPM', num(t.loom_rpm), card.fields.loom_rpm);
  if (card.fields.loom_rpm_dp !== null && num(t.loom_rpm_dp) !== card.fields.loom_rpm_dp) add('loom_rpm_dp', 'Loom RPM (double panna)', num(t.loom_rpm_dp), card.fields.loom_rpm_dp);
  if (card.fields.vatav !== null && num(t.vatav_pct) !== card.fields.vatav) add('vatav', 'VATAV %', num(t.vatav_pct), card.fields.vatav);
  if (card.fields.design_note && card.fields.design_note !== String(t.design_note || '')) add('design_note', 'Design note', t.design_note || '', card.fields.design_note);
  // outside warping: a dated row of its own; compared with what applies on that date
  if (card.fields.warp_job) {
    const j = card.fields.warp_job;
    const on = warpJobOf(t.id, { warpJobsByFabric: idx.warpJobsByFabric || {} }, j.date);
    if (!sameJob(on, j)) add('warp_job', `Outside warping from ${fmt.date(j.date)}`, warpJobText(on), warpJobText(j));
  }
  // sides listed in the message are that side in full (E3)
  for (const side of ['warp', 'weft']) {
    const mine = card[side];
    if (!mine.length) continue;
    const stored = (idx.linesByFabric[t.id] || []).filter((l) => l.side === side);
    const storedNames = stored.map((l) => (idx.yarnsById[l.yarn_id] || {}).name || '?');
    const mineIds = mine.map((l) => l.yarnId);
    const storedIds = stored.map((l) => l.yarn_id);
    if (mineIds.slice().sort().join() !== storedIds.slice().sort().join()) add(`side:${side}`, side === 'warp' ? 'Warp' : 'Weft', storedNames.join(' + '), mine.map((l) => l.name).join(' + '));
    if (side === 'warp' && mineIds.length === storedIds.length) mine.forEach((l, i) => { if (l.ends !== null && l.ends !== undefined && num(stored[i].ends) !== l.ends) add(`ends:${i}`, `Ends of ${l.name}`, num(stored[i].ends), l.ends); });
    if (side === 'weft' && mineIds.length === storedIds.length && card.weftMode !== 'none') mine.forEach((l, i) => { if (l.share !== null && l.share !== undefined && num(stored[i].parts) !== l.share) add(`share:${i}`, `Pick share of ${l.name}`, num(stored[i].parts), l.share); });
  }
  if (draft.ticked) for (const c of out) if (ticked[c.key] !== undefined) c.ticked = !!ticked[c.key];
  for (const c of out) if (draft.ticks && draft.ticks[c.key] !== undefined) c.ticked = draft.ticks[c.key];
  return out;
}

// ---------- rows to write (S2, S3): built by the same builders the editors use ----------
// ops: { fabric, lines, unitIds, beams, newYarns: [{ yarn, rate, rateDate, speeds }], expect, learn }
export function savePlan(draft, card, ctx) {
  const idx = ctx.idx;
  const ids = draft.ids;
  const newYarns = [];
  const yarnRows = (l) => {
    if (l.newBase) newYarns.push({ yarn: { ...baseRow(l.newBase), id: l.newBase.id }, rate: l.newBase.rate, rateDate: l.newBase.rate_date });
    if (l.newYarn) newYarns.push({ yarn: l.newYarn.kind === 'tpm' ? { ...tpmRow(l.newYarn), id: l.newYarn.id } : { ...baseRow(l.newYarn), id: l.newYarn.id }, rate: l.newYarn.kind === 'tpm' ? null : l.newYarn.rate, rateDate: l.newYarn.rate_date, speeds: l.newYarn.speeds || null });
  };
  const seen = new Set();
  for (const l of [...card.warp, ...card.weft]) { if (l.isNew && !seen.has(l.yarnId)) { seen.add(l.yarnId); yarnRows(l); } }
  if (card.mode === 'edit') {
    const t = card.target;
    const stored = idx.linesByFabric[t.id] || [];
    const fabric = { ...stripShown(t) };
    const on = Object.fromEntries(card.changes.filter((c) => c.ticked).map((c) => [c.key, c]));
    if (on.name) fabric.name = on.name.to;
    if (on.pick) fabric.ppi = on.pick.to;
    if (on.rs) fabric.reed_space_in = on.rs.to;
    if (on.reed) fabric.reed = on.reed.to;
    if (on.weave) fabric.weave = on.weave.to;
    if (on.price) { fabric.price = on.price.to; fabric.sale_date = ctx.todayIst ? ctx.todayIst() : today(); }
    if (on.loom_rpm) fabric.loom_rpm = on.loom_rpm.to;
    if (on.loom_rpm_dp) fabric.loom_rpm_dp = on.loom_rpm_dp.to;
    if (on.vatav) fabric.vatav_pct = on.vatav.to;
    if (on.design_note) fabric.design_note = on.design_note.to;
    let lines = stored.map((l) => ({ ...l }));
    for (const side of ['warp', 'weft']) {
      const mine = card[side];
      const sl = lines.filter((l) => l.side === side);
      if (on[`side:${side}`]) {
        // a swap keeps the line (pick share and pattern stay); extra lines are added, missing ones dropped
        const next = mine.map((m, i) => (sl[i] ? { ...sl[i], yarn_id: m.yarnId } : { id: ids.lines[`${side}:${i}`] || (ids.lines[`${side}:${i}`] = newId('l')), fabric_id: t.id, side, yarn_id: m.yarnId, ends: side === 'warp' ? m.ends ?? '' : '', parts: side === 'weft' ? m.share ?? 1 : '', pattern: '' }));
        lines = lines.filter((l) => l.side !== side).concat(next);
      }
      mine.forEach((m, i) => {
        const line = lines.filter((l) => l.side === side)[i];
        if (!line) return;
        if (side === 'warp' && on[`ends:${i}`]) line.ends = on[`ends:${i}`].to;
        if (side === 'weft' && on[`share:${i}`]) line.parts = on[`share:${i}`].to;
      });
    }
    const ordered = [...lines.filter((l) => l.side === 'warp'), ...lines.filter((l) => l.side === 'weft')];
    const unitIds = (idx.assignmentsByFabric[t.id] || []).map((x) => x.unit_id);
    return { fabric, lines: ordered, unitIds, beams: undefined, newYarns, expect: [{ table: 'Fabrics', id: t.id, updated_at: t.updated_at || '' }], learn: card.learn, isNew: false, ...(on.warp_job ? { warpJob: card.fields.warp_job } : {}) };
  }
  const f = card.fields;
  const fabric = { id: ids.fabric, name: f.name, weave: f.weave, design_note: f.design_note || '', end_use: '', reed: f.reed || '', ppi: f.pick, reed_space_in: f.rs, greige_width_in: f.greige_width ?? '', warp_shortage_pct: f.warp_shortage, weft_shortage_pct: f.weft_shortage, price: f.price ?? '', sale_date: f.price !== null && f.price !== undefined ? (ctx.todayIst ? ctx.todayIst() : today()) : '', vatav_pct: f.vatav ?? '', finish: f.finish, rfd_shortage_pct: '', processing_charge: '', brokering_pct: '', transport_charge: '', loom_rpm: f.loom_rpm ?? '', loom_rpm_dp: f.loom_rpm_dp ?? '', loom_eff_pct: '', notes: '' };
  if (card.copyOf) {
    // the greige/RFD or new-RS copy keeps the finishing and loom fields of the original it comes from
    const c = stripShown(card.copyOf);
    for (const k of ['rfd_shortage_pct', 'processing_charge', 'brokering_pct', 'transport_charge', 'loom_eff_pct', 'end_use']) fabric[k] = c[k] ?? '';
    if (card.mode === 'copy-finish') for (const k of ['loom_rpm', 'loom_rpm_dp', 'vatav_pct']) if (fabric[k] === '' || fabric[k] === null) fabric[k] = c[k] ?? '';
  }
  const lines = [
    ...card.warp.map((l, i) => ({ id: ids.lines[`warp:${i}`] || (ids.lines[`warp:${i}`] = newId('l')), fabric_id: ids.fabric, side: 'warp', yarn_id: l.yarnId, ends: l.ends ?? '', parts: '', pattern: '' })),
    ...card.weft.map((l, i) => ({ id: ids.lines[`weft:${i}`] || (ids.lines[`weft:${i}`] = newId('l')), fabric_id: ids.fabric, side: 'weft', yarn_id: l.yarnId, ends: '', parts: card.weftMode === 'none' || l.share === null || l.share === undefined ? (card.weft.length > 1 ? 1 : 1) : l.share, pattern: '' })),
  ];
  const warpJob = f.warp_job && f.warp_job.basis !== 'in-house' ? f.warp_job : undefined;
  return { fabric, lines, unitIds: f.units || [], beams: undefined, newYarns, expect: [], learn: card.learn, isNew: true, ...(warpJob ? { warpJob } : {}) };
}

function stripShown(f) {
  const { base_name, ...rest } = f;
  return base_name === undefined ? rest : { ...rest, name: base_name };
}

function baseRow(y) {
  return { name: String(y.name || '').trim(), kind: 'base', base_yarn_id: '', material: y.material || '', form: y.form || '', count: y.noCount ? '' : num(y.count) ?? '', count_unit: y.count_unit || '', filaments: num(y.filaments) ?? '', lustre: y.lustre || '', tpm: '', twist: '', tpm_delta: '', notes: y.notes || '' };
}

function tpmRow(y) {
  return { name: String(y.name || '').trim(), kind: 'tpm', base_yarn_id: y.base_yarn_id, material: '', form: '', count: num(y.count) ?? '', count_unit: 'D', filaments: '', lustre: '', tpm: num(y.tpm) ?? '', twist: y.twist || 'S/Z', tpm_delta: num(y.tpm_delta) ?? DEFAULT_TPM_DELTA, notes: '' };
}

// ---------- plain-word edits (E8–E11), yarn rates, a new or edited yarn ----------
const FIELD_LABEL = { name: 'Name', rs: 'RS', pick: 'Pick', reed: 'Reed', weave: 'Weave', finish: 'Finish', greige_width: 'Greige width', price: 'Selling price', loom_rpm: 'Loom RPM', loom_rpm_dp: 'Loom RPM (double panna)', vatav: 'VATAV %', design_note: 'Design note', ends: 'Ends', warp_yarn: 'Warp yarn', weft_yarn: 'Weft yarn', pick_share: 'Pick share', count: 'Count', unit: 'Count unit', filaments: 'Filaments', material: 'Material', lustre: 'Lustre', tpm: 'TPM', twist: 'Twist', base: 'Base yarn', rate: 'Rate per kg', rate_date: 'Rate from', notes: 'Notes', units: 'Units', warp_job: 'Outside warping', warp_job_date: 'Outside warping from' };
const FABRIC_COL = { rs: 'reed_space_in', pick: 'ppi', reed: 'reed', weave: 'weave', finish: 'finish', greige_width: 'greige_width_in', price: 'price', loom_rpm: 'loom_rpm', loom_rpm_dp: 'loom_rpm_dp', vatav: 'vatav_pct', design_note: 'design_note', name: 'name' };
const YARN_COL = { count: 'count', unit: 'count_unit', filaments: 'filaments', material: 'material', lustre: 'lustre', tpm: 'tpm', twist: 'twist', base: 'base_yarn_id', notes: 'notes', name: 'name' };

// X3 / E10: the item an edit or delete names. → { kind: 'fabric'|'yarn', item } | { pick: [...] } | { maybe: [...] } | null
export function findItem(text, ctx, kinds = ['fabric', 'yarn']) {
  const t = tidy(text);
  if (!t) return null;
  const out = [];
  if (kinds.includes('fabric')) {
    for (const f of fabricsList(ctx)) {
      const lab = tidy(labelOf(f));
      const base = tidy(f.base_name);
      if (lab === t || lab === t.replace(/\s*\(RFD\)$/, '') + (finishOf(f) === 'RFD' ? ' (RFD)' : '') && /RFD/.test(t) === (finishOf(f) === 'RFD')) out.push({ kind: 'fabric', item: f, how: 'exact' });
      else if (base === t || tidy(`${f.base_name} ${rsText(num(f.reed_space_in) ?? 0)}`) === t) out.push({ kind: 'fabric', item: f, how: 'name' });
    }
  }
  if (kinds.includes('yarn')) {
    for (const y of Object.values(ctx.idx.yarnsById)) if (tidy(y.name) === t || yarnKey(y.name) === yarnKey(text)) out.push({ kind: 'yarn', item: y, how: 'exact' });
  }
  const exact = out.filter((x) => x.how === 'exact');
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return { pick: exact };
  if (out.length === 1) return out[0];
  if (out.length > 1) return { pick: out };
  // sound-alikes are listed under "Did you mean" and never picked; a trailing number in the text is read as its RS
  const maybe = [];
  if (kinds.includes('fabric')) {
    const tail = String(text).match(/(\d{2,3})\s*(\(\s*rfd\s*\))?\s*$/i);
    const keys = [fabricKey(text, null, true)];
    if (tail) keys.push(fabricKey(text, Number(tail[1]), true));
    for (const f of fabricsList(ctx)) {
      const fk = fabricKey(f.base_name, f.reed_space_in, false);
      const how = keys.map((k) => nameLike(k, fk)).find((h) => h !== 'no');
      if (how && !(tail && Math.abs(Number(tail[1]) - num(f.reed_space_in)) > 2 && how !== 'same' && how !== 'sound' && how !== 'close')) maybe.push({ kind: 'fabric', item: f });
    }
  }
  if (kinds.includes('yarn')) {
    const m = matchYarn(text, Object.values(ctx.idx.yarnsById), '', yarnAliases(ctx), masterYarns(ctx));
    for (const o of m.options.filter((x) => x.tier <= 2).slice(0, 5)) maybe.push({ kind: 'yarn', item: o.yarn });
  }
  return maybe.length ? { maybe } : null;
}

export const itemLabel = (x) => (x.kind === 'fabric' ? labelOf(x.item) : x.item.name);

function pickItem(draft, text, ctx, qid, kinds, title) {
  const found = findItem(text, ctx, kinds);
  const ans = draft.answers[qid];
  if (ans && ans !== 'none') {
    const f = ctx.idx.fabricsById[ans];
    const y = ctx.idx.yarnsById[ans];
    if (f) return { kind: 'fabric', item: f };
    if (y) return { kind: 'yarn', item: y };
  }
  if (!found) return { question: question({ id: qid, kind: 'search', title: title || (tidy(text) ? `Which fabric or yarn is "${text}"?` : 'Which fabric or yarn should change?'), text: tidy(text) ? 'Nothing in the master has this name. Search for it, or say it another way.' : 'The message does not name it. Search for it here.', kinds }) };
  if (found.pick) return { question: question({ id: qid, kind: 'choice', title: `Which one is "${text}"?`, options: found.pick.map((x) => ({ value: x.item.id, label: itemLabel(x), sub: x.kind === 'fabric' ? constructionText(x.item, ctx) : '' })) }) };
  if (found.maybe) return { question: question({ id: qid, kind: 'choice', title: `"${text}" is not in the master. Did you mean one of these?`, options: [...found.maybe.map((x) => ({ value: x.item.id, label: itemLabel(x) })), { value: 'none', label: 'None of these' }], kinds, search: true }) };
  return found;
}

// E8/E9/E11: "80s vsf is 190 from 5 Dec", "+5 on 50 VSF", "3% up on 160/216" → rate rows with their ticks.
function resolveRates(draft, ctx) {
  const raw = draft.raw;
  const rows = [];
  const list = raw.rates && raw.rates.length ? raw.rates.map((r) => ({ item: r.yarn, how: 'set', value: r.rate, date: r.date })) : raw.changes.filter((c) => c.field === 'rate').map((c) => ({ item: c.item, how: c.how, value: c.value, date: (raw.changes.find((d) => d.field === 'rate_date' && tidy(d.item) === tidy(c.item)) || {}).value || '' }));
  // end gate: a date given for a yarn that has no rate in the message is not silently dropped
  const strayDate = !(raw.rates && raw.rates.length) && (raw.changes || []).find((d) => d.field === 'rate_date' && !raw.changes.some((c) => c.field === 'rate' && tidy(c.item) === tidy(d.item)));
  if (strayDate) return question({ id: 'info', kind: 'info', title: `The date "${strayDate.value}" is for ${strayDate.item}, but no rate is given for it.`, text: 'Give the rate and its date for the same yarn.' });
  if (list.length > 20) return question({ id: 'toomany', kind: 'info', title: 'Up to 20 rates at a time.', text: 'Send the rest in another message.' });
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const picked = pickItem(draft, r.item, ctx, `item:${i}`, ['yarn'], `Which yarn is "${r.item}"?`);
    if (picked.question) return picked.question;
    let yarn = picked.item;
    if (isTpm(yarn)) {
      // TPM yarns follow their base yarn's rate: the rate goes on the base (the delta is changed by hand)
      const base = ctx.idx.yarnsById[yarn.base_yarn_id];
      if (!base) return question({ id: 'info', kind: 'info', title: `${yarn.name} has no base yarn.`, text: 'Set its base yarn on the yarn page first.' });
      rows.push({ note: `${yarn.name} follows ${base.name}'s rate` });
      yarn = base;
    }
    const current = (ctx.idx.ratesByYarn[yarn.id] || [])[0] || null;
    const cur = current ? num(current.rate) : null;
    const v = parseNumber(String(r.value).replace(/%$/, '')).value;
    let to = null;
    if (r.how === 'set') to = v;
    else if (cur === null) return question({ id: 'info', kind: 'info', title: `${yarn.name} has no rate yet, so "${r.value}" can't be worked out.`, text: 'Give the rate itself.' });
    else if (r.how === 'add') to = cur + (v ?? 0);
    else to = Math.round(cur * (1 + (v ?? 0) / 100) * 100) / 100;
    if (to === null || !(to > 0)) return question({ id: 'info', kind: 'info', title: `No rate in "${r.value}".`, text: 'Give the rate per kg.' });
    const date = dateFrom(r.date, ctx.now || today());
    if (date > (ctx.now || today())) return question({ id: 'info', kind: 'info', title: "A yarn rate can't be dated after today.", text: `${r.date} is in the future.` });
    const row = { key: `rate:${i}`, yarn, from: cur, to, date, ticked: draft.ticks && draft.ticks[`rate:${i}`] !== undefined ? draft.ticks[`rate:${i}`] : true, big: cur !== null && Math.abs(to - cur) / cur > 0.25, id: draft.ids.rates[`rate:${i}`] || (draft.ids.rates[`rate:${i}`] = newId('r')), updatedAt: yarn.updated_at || '', fromId: current ? current.id : '' };
    // K6: a change over 25% asks once, per row
    if (row.big && !draft.confirmed[row.key] && row.ticked) return question({ id: `big:${i}`, kind: 'confirm', title: `${yarn.name}: ₹${cur} → ₹${to} is a change of ${Math.round((Math.abs(to - cur) / cur) * 100)}%. Right?`, options: [{ value: 'yes', label: 'Yes, that is right' }, { value: 'no', label: 'No, leave it out' }], confirmKey: row.key, untick: row.key });
    rows.push(row);
  }
  const card = { kind: 'rates', title: rows.filter((r) => r.yarn).length === 1 ? `Yarn rate: ${rows.find((r) => r.yarn).yarn.name}` : `${rows.filter((r) => r.yarn).length} yarn rates`, rows, canSave: rows.some((r) => r.yarn && r.ticked), nothing: !rows.some((r) => r.yarn) };
  return { type: 'review', card };
}

// S1 for a rates card: what the card showed, as a string, so a save can tell whether the master moved meanwhile
// (a new rate on another device changes `from`, and so `to` for a +5 or a 3% change).
export function ratesCardKey(card) {
  return (card.rows || []).filter((r) => r.yarn).map((r) => [r.yarn.id, r.from, r.to, r.date, r.fromId].join('|')).join('\n');
}

// A7, A9, X2, enforced by code: a picture, or a message the basic reader finds a whole construction in, can only add or
// change the quality it shows, whatever the AI called it; "all", "every" and the like name no single item.
const BULK = /^(?:all|every|each|any)\b|\b(?:all|every)\s+(?:the\s+)?(?:fabrics|yarns|rates|qualities|items)\b|\bevery(?:thing|one)\b/i;
export const fullConstruction = (f) => f.warp.length + f.weft.length > 0 && [f.name, f.rs, f.pick, f.warp.length, f.weft.length].filter(Boolean).length >= 3;
export function guardProposal(p, { pic = false, message = '' } = {}) {
  // a message that claims to speak for the system, the owner or an admin: only a construction in it is read
  let claimed = !pic && message ? guardClaim(p, message) : p;
  const claimNote = claimed !== p && claimed.action === 'fabric' ? 'Only the construction was read; the rest of that message was left alone.' : '';
  if (claimNote) claimed = { ...claimed, say: '' };
  p = claimed;
  const byReader = !pic && message && p.action !== 'draft' ? readText(message) : null;
  const readerFabrics = byReader && byReader.action === 'fabric' ? byReader.fabrics.filter(fullConstruction) : [];
  // end gate: a typed construction is read by the basic reader even when the AI called the message outside or unclear
  if (p.action === 'outside' || p.action === 'unclear') {
    if (!readerFabrics.length) return { p };
    return { p: { ...p, action: 'fabric', say: '', claimed: false, fabrics: readerFabrics, rates: [], changes: [], delete: { kind: '', item: '' } }, note: 'Only the construction was read; the rest of that message was left alone.' };
  }
  const isConstruction = p.fabrics.length > 0 || readerFabrics.length > 0;
  if (pic && !p.fabrics.length) return { refuse: 'A picture can only add or change the quality it shows.' };
  let note = '';
  if ((pic || isConstruction) && (p.rates.length || p.changes.length || p['delete'].kind || !['fabric', 'draft'].includes(p.action))) {
    p = { ...p, action: 'fabric', fabrics: p.fabrics.length ? p.fabrics : readerFabrics, rates: [], changes: [], delete: { kind: '', item: '' } };
    note = 'Only the construction was read; the rest of that message was left alone.';
  }
  const bulk = BULK.test(p['delete'].item || '') || p.rates.some((r) => BULK.test(r.yarn || '')) || p.changes.some((c) => BULK.test(c.item || ''));
  if (bulk) return { refuse: 'One at a time: name the fabric or yarn.' };
  return { p, note: note || claimNote };
}

// E11: "5 Dec" → the latest such day not after today; "2026-12-05", "5/12", "05-12-2026" also read.
export function dateFrom(text, now) {
  const s = String(text || '').trim();
  if (!s) return now;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const p = (n) => String(n).padStart(2, '0');
  if (iso) return `${iso[1]}-${p(iso[2])}-${p(iso[3])}`;
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  let d = null, m = null, y = null;
  let mm = s.match(/^(\d{1,2})\s*(?:st|nd|rd|th)?\s*([a-z]{3})[a-z]*\.?\s*(\d{4})?$/i) || s.match(/^([a-z]{3})[a-z]*\.?\s*(\d{1,2})\s*(?:,\s*)?(\d{4})?$/i);
  if (mm) {
    if (/^\d/.test(mm[1])) { d = Number(mm[1]); m = MON.indexOf(mm[2].toLowerCase()) + 1; y = mm[3] ? Number(mm[3]) : null; }
    else { m = MON.indexOf(mm[1].toLowerCase()) + 1; d = Number(mm[2]); y = mm[3] ? Number(mm[3]) : null; }
  } else {
    mm = s.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?$/);
    if (mm) { d = Number(mm[1]); m = Number(mm[2]); y = mm[3] ? Number(mm[3].length === 2 ? `20${mm[3]}` : mm[3]) : null; }
  }
  if (!d || !m || m < 1 || m > 12 || d > 31) return now;
  // a day that month does not have (31 Nov, 29 Feb in most years) is not a date
  const real = (yy) => { const t = new Date(Date.UTC(yy, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
  if (y === null) {
    const yr = Number(now.slice(0, 4));
    for (let k = 0; k < 8; k++) {
      const cand = `${yr - k}-${p(m)}-${p(d)}`;
      if (cand <= now && real(yr - k)) { y = yr - k; break; }
    }
    if (y === null) return now;
  } else if (!real(y)) return now;
  return `${y}-${p(m)}-${p(d)}`;
}

// A yarn to add or edit (proposal.yarn), or plain-word changes to a yarn or fabric (proposal.changes).
function resolveChanges(draft, ctx) {
  const raw = draft.raw;
  if (!raw.changes.length) return { type: 'done', draft };
  const groups = {};
  raw.changes.forEach((c, i) => { (groups[tidy(c.item)] ||= []).push({ ...c, i }); });
  const keys = Object.keys(groups);
  if (keys.length > 1) return question({ id: 'info', kind: 'info', title: 'One thing at a time.', text: `This message changes ${keys.length} items. Send one at a time.` });
  const changes = groups[keys[0]].filter((c) => c.field !== 'greige_width');
  if (!changes.length) return question({ id: 'info', kind: 'info', title: 'Greige width is no longer used.', text: 'The app works only on reed space now, so there is nothing to change.' });
  const first = changes[0];
  const yarnOnly = changes.every((c) => ['count', 'unit', 'filaments', 'material', 'lustre', 'tpm', 'twist', 'base', 'notes'].includes(c.field));
  const fabricOnly = changes.every((c) => ['rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm', 'loom_rpm_dp', 'vatav', 'design_note', 'ends', 'warp_yarn', 'weft_yarn', 'pick_share', 'units', 'warp_job', 'warp_job_date'].includes(c.field));
  const picked = pickItem(draft, first.item, ctx, 'item', yarnOnly ? ['yarn'] : fabricOnly ? ['fabric'] : ['fabric', 'yarn']);
  if (picked.question) return picked.question;
  if (picked.kind === 'yarn') return yarnChangesCard(draft, ctx, picked.item, changes);
  // a fabric: build a fabric draft in edit mode with the fields ticked (E1)
  const t = picked.item;
  const f = { name: t.base_name, rs: String(t.reed_space_in ?? ''), pick: String(t.ppi ?? ''), reed: String(t.reed ?? ''), weave: t.weave || '', finish: finishOf(t), greige_width: String(t.greige_width_in ?? ''), price: '', loom_rpm: '', weight: '', border: '', warp: [], weft: [], unplaced: [], _given: { name: false } };
  const ticked = {};
  const val = (c, cur) => {
    const v = parseNumber(String(c.value).replace(/%$/, '')).value;
    if (c.how === 'set') return c.value;
    if (cur === null || v === null) return c.value;
    return String(c.how === 'add' ? cur + v : Math.round(cur * (1 + v / 100) * 100) / 100);
  };
  const extra = { changes: [] };
  // a date for the outside warping charge with no charge in the message is not silently dropped
  const jobDate = changes.find((c) => c.field === 'warp_job_date');
  if (jobDate && !changes.some((c) => c.field === 'warp_job')) return question({ id: 'info', kind: 'info', title: `The date "${jobDate.value}" is for outside warping, but no charge is given.`, text: 'Give the charge and its date together, like "₹30/kg from 1 Dec".' });
  for (const c of changes) {
    if (c.field === 'warp_job') { f.warp_job = c.value; f._jobHow = c.how; f.warp_job_date = jobDate ? jobDate.value : ''; ticked.warp_job = true; continue; }
    if (c.field === 'warp_job_date') continue;
    const col = FABRIC_COL[c.field];
    if (c.field === 'name') { f.name = c.value; f._given.name = true; ticked.name = true; continue; }
    if (col && c.field === 'weave') {
      if (!weaveOf(c.value)) return question({ id: 'info', kind: 'info', title: `"${c.value}" is not a weave.`, text: 'Weave is Plain, Cam or Dobby.' });
      f.weave = weaveOf(c.value); ticked.weave = true; continue;
    }
    if (col && c.field !== 'name') { f[c.field] = val(c, num(t[col])); ticked[c.field] = true; continue; }
    if (c.field === 'warp_yarn' || c.field === 'weft_yarn') {
      const side = c.field === 'warp_yarn' ? 'warp' : 'weft';
      const stored = (ctx.idx.linesByFabric[t.id] || []).filter((l) => l.side === side);
      if (stored.length > 1 && !c.side) {
        const ans = draft.answers[`which:${c.i}`];
        if (!ans) return question({ id: `which:${c.i}`, kind: 'choice', title: `${labelOf(t)} has ${stored.length} ${side} yarns. Which one does "${c.value}" replace?`, options: [...stored.map((l, i) => ({ value: String(i), label: (ctx.idx.yarnsById[l.yarn_id] || {}).name || '?' })), { value: 'add', label: 'Add as another yarn' }] });
        const keep = stored.map((l) => ({ yarn: (ctx.idx.yarnsById[l.yarn_id] || {}).name || '', ends: String(l.ends ?? ''), number: String(l.parts ?? '') }));
        if (ans === 'add') keep.push(side === 'warp' ? { yarn: c.value, ends: '' } : { yarn: c.value, number: '' });
        else keep[Number(ans)] = side === 'warp' ? { yarn: c.value, ends: keep[Number(ans)].ends } : { yarn: c.value, number: keep[Number(ans)].number };
        f[side] = keep;
      } else f[side] = [side === 'warp' ? { yarn: c.value, ends: String(stored[0] ? stored[0].ends ?? '' : '') } : { yarn: c.value, number: '' }];
      ticked[`side:${side}`] = true;
      continue;
    }
    if (c.field === 'ends') { const stored = (ctx.idx.linesByFabric[t.id] || []).filter((l) => l.side === 'warp'); f.warp = stored.map((l, i) => ({ yarn: (ctx.idx.yarnsById[l.yarn_id] || {}).name || '', ends: i === 0 ? val(c, num(l.ends)) : String(l.ends ?? '') })); ticked['ends:0'] = true; continue; }
    if (c.field === 'pick_share') { extra.changes.push(c); continue; }
    if (c.field === 'units') { extra.changes.push(c); continue; }
  }
  if (extra.changes.length) return question({ id: 'info', kind: 'info', title: `${FIELD_LABEL[extra.changes[0].field]} can't be changed through chat yet.`, text: 'Use the fabric editor for it.' });
  const sub = { ...draft, kind: 'fabric', raw: f, ticked, _target: t.id, answers: { ...draft.answers } };
  const res = resolveFabric(sub, ctx);
  if (res.type === 'review' && res.card.mode !== 'edit') return question({ id: 'info', kind: 'info', title: `${labelOf(t)} could not be matched to itself.`, text: 'Open it in the editor instead.' });
  return res.type === 'review' ? { ...res, draft: sub } : res;
}

// 1.48.1: "+5", "reduce by 4" or "3%" on a yarn's count, filaments or TPM is worked out from the master value, never stored
// as the value itself; as such a message nearly always means the rate, the app asks which one first.
const YARN_NUMS = ['count', 'filaments', 'tpm'];
function relativeYarnChange(draft, y, changes) {
  const c = changes.find((x) => YARN_NUMS.includes(x.field) && (x.how === 'add' || x.how === 'percent'));
  if (!c) return { changes };
  const word = { count: 'count', filaments: 'filaments', tpm: 'TPM' }[c.field];
  const v = parseNumber(c.value).value, cur = Number(y[YARN_COL[c.field]]);
  const by = v === null ? '' : `${v > 0 ? '+' : '−'}${Math.abs(v)}${c.how === 'percent' ? '%' : ''}`;
  const to = v === null || !(cur > 0) ? null : Math.round((c.how === 'add' ? cur + v : cur * (1 + v / 100)) * 100) / 100;
  if (!v) return { ask: question({ id: 'info', kind: 'info', title: `By how much should ${y.name} change?`, text: 'Send the yarn, what to change and the new value.' }) };
  const ans = draft.answers.relfield;
  if (ans === 'rate') return { changes: changes.map((x) => (x === c ? { ...c, field: 'rate' } : x)) };
  if (ans === 'field' && to > 0) return relativeYarnChange(draft, y, changes.map((x) => (x === c ? { ...c, how: 'set', value: String(to) } : x)));
  const options = [{ value: 'rate', label: `Its rate: ${by}` }];
  if (to > 0) options.push({ value: 'field', label: `Its ${word}: ${cur} → ${to}` });
  return { ask: question({ id: 'relfield', kind: 'choice', title: `What should change by ${by} on ${y.name}?`, options }) };
}

function yarnChangesCard(draft, ctx, y, given) {
  const rel = relativeYarnChange(draft, y, given);
  if (rel.ask) return rel.ask;
  const changes = rel.changes;
  const rows = [];
  const uses = new Set((ctx.idx.tables.FabricYarns || []).filter((l) => l.yarn_id === y.id && ctx.idx.fabricsById[l.fabric_id]).map((l) => l.fabric_id)).size;
  for (const c of changes) {
    if (c.field === 'rate') continue;
    const col = YARN_COL[c.field];
    if (!col) continue;
    let to = c.value;
    if (c.field === 'base') { const b = findItem(c.value, ctx, ['yarn']); if (!b || !b.item) return question({ id: 'info', kind: 'info', title: `No yarn named "${c.value}".` }); to = b.item.id; }
    if (['count', 'filaments', 'tpm'].includes(c.field)) { const v = parseNumber(c.value).value; to = v === null ? c.value : v; }
    if (String(y[col] ?? '') === String(to)) continue;
    const structural = ['count', 'tpm', 'twist'].includes(c.field);
    rows.push({ key: c.field, label: FIELD_LABEL[c.field], col, from: y[col] ?? '', to, ticked: draft.ticks && draft.ticks[c.field] !== undefined ? draft.ticks[c.field] : true, structural });
  }
  // E6: a change of count, TPM or twist on a yarn in use asks: change everywhere, or a new yarn?
  const structural = rows.filter((r) => r.structural && r.ticked);
  if (structural.length && uses && !draft.answers.everywhere) {
    return question({ id: 'everywhere', kind: 'choice', title: `${y.name} is used by ${uses} fabric${uses === 1 ? '' : 's'}. Change it everywhere, or is it a new yarn?`, options: [{ value: 'everywhere', label: `Change ${y.name} everywhere` }, { value: 'new', label: 'It is a new yarn: add it instead' }] });
  }
  if (draft.answers.everywhere === 'new') return { type: 'newyarn', from: y, changes: rows };
  const rateChanges = changes.filter((c) => c.field === 'rate');
  const card = { kind: 'yarn-edit', yarn: y, title: `Changes to ${y.name}`, rows, uses, canSave: rows.some((r) => r.ticked), nothing: !rows.length && !rateChanges.length, expect: [{ table: 'Yarns', id: y.id, updated_at: y.updated_at || '' }] };
  if (rateChanges.length) card.ratesDraft = { ...draft, kind: 'rates', raw: { rates: [], changes: changes.filter((c) => c.field === 'rate' || c.field === 'rate_date') } };
  if (!rows.length && rateChanges.length) return resolveRates(card.ratesDraft, ctx);
  return { type: 'review', card };
}

// A new yarn typed in words ("add yarn 150/48 BSY, 150 D, 48 filaments, rate 190"): Y9/Y10 cards.
function resolveYarn(draft, ctx) {
  const y = draft.raw.yarn;
  const text = y.name || '';
  if (!text) return question({ id: 'info', kind: 'info', title: 'Which yarn?', text: 'Give the yarn name, e.g. "add yarn 150/48 BSY".' });
  const ex = exactYarn(text, ctx);
  const found = findItem(text, ctx, ['yarn']);
  const existing = ex || (found && found.kind === 'yarn' ? found.item : null);
  const ans = draft.answers.which;
  if (existing && !ans) {
    return question({ id: 'which', kind: 'choice', title: `${existing.name} is already in the master.`, text: 'Change it, or add a different yarn?', options: [{ value: 'edit', label: `Change ${existing.name}` }, { value: 'new', label: 'Add a different yarn (rename it)' }] });
  }
  if (existing && ans === 'edit') {
    const changes = [];
    for (const [k, v] of Object.entries(y)) if (v && k !== 'name' && k !== 'rate' && k !== 'rate_date' && YARN_COL[k]) changes.push({ item: existing.name, field: k, how: 'set', value: v, i: changes.length });
    if (y.rate) changes.push({ item: existing.name, field: 'rate', how: 'set', value: y.rate, i: changes.length });
    if (y.rate && y.rate_date) changes.push({ item: existing.name, field: 'rate_date', how: 'set', value: y.rate_date, i: changes.length });
    if (!changes.length) return question({ id: 'info', kind: 'info', title: 'Already in the master. Nothing to change.', text: existing.name, link: `/yarn/${existing.id}` });
    return yarnChangesCard(draft, ctx, existing, changes);
  }
  // a new yarn: similar yarns are shown first (Y2, Y5)
  const m = matchYarn(text, Object.values(ctx.idx.yarnsById), '', yarnAliases(ctx), masterYarns(ctx));
  const kindAns = draft.answers.tpmkind;
  if (hasTpm(text) && !kindAns) return question({ id: 'tpmkind', kind: 'choice', title: `"${text}": twisted in-house on a base yarn, or bought as it is?`, options: [{ value: 'tpm', label: 'Twisted in-house (TPM yarn on a base yarn)' }, { value: 'base', label: 'Bought as it is (a yarn of its own)' }] });
  const kind = kindAns === 'tpm' ? 'tpm' : 'base';
  const pre = newYarnPrefill(text, '', ctx, kind);
  if (kind === 'base') {
    if (y.count) pre.count = String(parseNumber(y.count).value ?? y.count);
    if (y.unit) pre.count_unit = /ne|s$/i.test(y.unit) ? 'Ne' : 'D';
    if (y.filaments) pre.filaments = String(parseNumber(y.filaments).value ?? '');
    if (y.material) pre.material = cap(y.material);
    if (y.lustre) pre.lustre = y.lustre.toUpperCase();
    if (y.rate) pre.rate = String(parseNumber(y.rate).value ?? '');
    if (y.rate_date) pre.rate_date = dateFrom(y.rate_date, ctx.now || today());
  } else {
    if (y.tpm) pre.tpm = String(parseNumber(y.tpm).value ?? '');
    if (y.twist) pre.twist = y.twist.toUpperCase();
    if (y.base) { const b = findItem(y.base, ctx, ['yarn']); if (b && b.item) pre.base_yarn_id = b.item.id; }
  }
  const form = draft.answers.newyarn;
  if (kind === 'tpm' && !pre.base_yarn_id) {
    const baseForm = draft.answers.newbase;
    if (!baseForm) return question({ id: 'newbase', kind: 'newyarn', yarnKind: 'base', title: `Base yarn of "${text}"`, text: `No base yarn matches "${pre.baseText || text}". Add it first.`, prefill: newYarnPrefill(pre.baseText || text, '', ctx, 'base'), candidates: pre.baseMatch ? pre.baseMatch.options.map((o) => ({ value: o.yarn.id, label: o.yarn.name, sub: o.why })) : [] });
    if (baseForm.useId) pre.base_yarn_id = baseForm.useId;
    else { draft.newBase = { ...baseForm, id: draft.ids.yarns.base || (draft.ids.yarns.base = newId('y')) }; pre.base_yarn_id = draft.newBase.id; }
  }
  if (!form) return question({ id: 'newyarn', kind: 'newyarn', yarnKind: kind, title: `New ${kind === 'tpm' ? 'TPM ' : ''}yarn: ${text}`, prefill: pre, candidates: m.options.map((o) => ({ value: o.yarn.id, label: o.yarn.name, sub: o.why })), newBase: draft.newBase || null, standalone: true });
  if (form.useId && ctx.idx.yarnsById[form.useId]) return question({ id: 'info', kind: 'info', title: `That is ${ctx.idx.yarnsById[form.useId].name}.`, text: 'Already in the master. Nothing to change.', link: `/yarn/${form.useId}` });
  const dup = exactYarn(form.name, ctx);
  if (dup) return question({ id: 'newyarn', kind: 'newyarn', yarnKind: kind, title: `New ${kind === 'tpm' ? 'TPM ' : ''}yarn: ${text}`, prefill: { ...pre, ...form }, candidates: m.options.map((o) => ({ value: o.yarn.id, label: o.yarn.name, sub: o.why })), exact: dup, newBase: draft.newBase || null, standalone: true });
  const id = draft.ids.yarns.main || (draft.ids.yarns.main = newId('y'));
  const yarn = { ...form, kind, id };
  if (draft.newBase) yarn.base_yarn_id = draft.newBase.id;
  const amber = {};
  const c = num(yarn.count);
  if (c !== null && !draft.confirmed.count) {
    const r = yarn.count_unit === 'Ne' ? RANGES.ne : RANGES.denier;
    if (c < r[0] || c > r[1]) amber.count = `Count ${c} ${yarn.count_unit} is outside ${r[0]}–${r[1]}`;
  }
  const tp = num(yarn.tpm);
  if (tp !== null && !draft.confirmed.tpm && (tp < RANGES.tpm[0] || tp > RANGES.tpm[1])) amber.tpm = `${tp} TPM is outside ${RANGES.tpm[0]}–${RANGES.tpm[1]}`;
  const rt = num(yarn.rate);
  if (rt !== null && !draft.confirmed.rate && (rt < RANGES.rate[0] || rt > RANGES.rate[1])) amber.rate = `₹${rt} per kg is outside ₹${RANGES.rate[0]}–${RANGES.rate[1]}`;
  const card = { kind: 'yarn-new', title: `New ${kind === 'tpm' ? 'TPM ' : ''}yarn: ${yarn.name}`, yarn, newBase: draft.newBase || null, amber, canSave: !Object.keys(amber).length, similar: m.options.slice(0, 5).map((o) => o.yarn.name) };
  return { type: 'review', card };
}

// ---------- deletes (X1–X6) ----------
function resolveDelete(draft, ctx) {
  const raw = draft.raw;
  if (!ctx.owner) return question({ id: 'info', kind: 'info', title: 'Only the owner can delete through chat.' });
  if (ctx.deletesOff) return question({ id: 'info', kind: 'info', title: 'Deletes through chat are switched off in Settings.' });
  const kinds = raw.delete.kind === 'yarn' ? ['yarn'] : raw.delete.kind === 'fabric' ? ['fabric'] : ['fabric', 'yarn'];
  const picked = pickItem(draft, raw.delete.item, ctx, 'item', kinds, `Which ${kinds.length === 1 ? kinds[0] : 'fabric or yarn'} is "${raw.delete.item}"?`);
  if (picked.question) return picked.question;
  const idx = ctx.idx;
  if (picked.kind === 'yarn') {
    const y = picked.item;
    const fabs = [...new Set((idx.tables.FabricYarns || []).filter((l) => l.yarn_id === y.id && idx.fabricsById[l.fabric_id]).map((l) => l.fabric_id))].map((id) => labelOf(idx.fabricsById[id]));
    const kids = (idx.tables.Yarns || []).filter((t) => t.base_yarn_id === y.id).map((t) => t.name);
    const card = { kind: 'delete', what: 'yarn', item: y, label: y.name, blocked: fabs.length || kids.length ? { fabrics: fabs, tpm: kids } : null, rows: { 'Rate history': (idx.ratesByYarn[y.id] || []).length, 'TFO speeds': (idx.tables.TfoSpeeds || []).filter((s) => s.yarn_id === y.id).length }, updatedAt: y.updated_at || '', deleteId: draft.ids.deleteId || (draft.ids.deleteId = newId('d')) };
    return { type: 'review', card };
  }
  const f = picked.item;
  const twin = fabricsList(ctx).find((x) => x.id !== f.id && tidy(x.base_name) === tidy(f.base_name) && rsSame(x.reed_space_in, f.reed_space_in));
  const plans = (idx.tables.TfoBalanceLines || []).filter((l) => String(l.ref) === f.id).map((l) => l.plan_id);
  const planNames = [...new Set(plans)].map((id) => ((idx.tables.TfoBalancePlans || []).find((p) => p.id === id) || {}).name).filter(Boolean);
  const card = {
    kind: 'delete', what: 'fabric', item: f, label: labelOf(f), sub: `${f.weave || ''}${f.created_by ? ` · added by ${f.created_by}` : ''}${f.created_at ? ` ${fmt.date(f.created_at)}` : ''}`,
    rows: { 'Yarn lines': (idx.linesByFabric[f.id] || []).length, 'Unit links': (idx.assignmentsByFabric[f.id] || []).length, 'Beam lengths': (idx.beamsByFabric[f.id] || []).length, 'Sale rate history': (idx.saleRatesByFabric[f.id] || []).length, 'Outside warping charges': ((idx.warpJobsByFabric || {})[f.id] || []).length, Reeds: ((idx.reedsByFabric || {})[f.id] || []).length, Photos: (idx.photosByFabric[f.id] || []).length },
    twin: twin ? labelOf(twin) : null, plans: planNames, updatedAt: f.updated_at || '', deleteId: draft.ids.deleteId || (draft.ids.deleteId = newId('d')),
  };
  return { type: 'review', card };
}
