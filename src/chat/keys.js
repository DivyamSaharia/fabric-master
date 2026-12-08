// The key functions shared by the app and the backend (design B3): how a yarn name and a fabric name are read for
// matching and for the backend's exact-duplicate guard. One copy lives here; `node scripts/sync-keys.js` pastes the
// block between the markers into backend/Code.gs, and backend/keys.test.js checks the two copies agree.
// Plain script between the markers: no import, no export (Apps Script V8 runs it as is).
/* KEYS-START */
var ChatKeys = (function () {
  // ---------- words and sounds ----------
  // How a word sounds: spelling habits folded, vowels dropped after the first letter, doubles collapsed.
  function soundKey(w) {
    var s = String(w || '').toUpperCase().replace(/[^A-Z]/g, '');
    s = s.replace(/PH/g, 'F').replace(/CK/g, 'K').replace(/SH/g, 'S').replace(/CH/g, 'C').replace(/Q/g, 'K').replace(/Z/g, 'S').replace(/W/g, 'V').replace(/EE|EA/g, 'I').replace(/OO/g, 'U');
    if (!s) return '';
    var head = s.charAt(0);
    var rest = s.slice(1).replace(/[AEIOUYH]/g, '');
    return (head + rest).replace(/(.)\1+/g, '$1');
  }

  // ---------- yarn names ----------
  var SYN = { POLYESTER: 'POLY', POLYSTER: 'POLY', P: 'POLY', NYL: 'NYLON', NY: 'NYLON', VISCOSE: 'VIS', BRIGHT: 'BRT', BR: 'BRT', SEMIDULL: 'SD', FULLDULL: 'FD', ZARI: 'JARI', SIZE: 'SIZED', SIZING: 'SIZED', TEXTURISED: 'TEX', TEXTURED: 'TEX', COT: 'COTTON' };
  var ROLE = { BEAM: 1, WEFT: 1, WARP: 1 };
  var SPUN = { VSF: 1, SPUN: 1, SIRO: 1, COTTON: 1, RP: 1, LIVA: 1, LENZING: 1, ECOVERO: 1, CCW: 1, KANSAL: 1, TIGER: 1, COMPACT: 1, VORTEX: 1, SLUB: 1, FC: 1 };
  var TWIST = { S: 1, Z: 1, 'S/Z': 1, SZ: 1, 'Z/S': 1 };

  // "24/1 sd poly mono" → { num: 20, fil: 1, ply: null, tpm: null, twist: '', words: ['MONO','POLY','SD'], role: '', cls: 'fil' }
  // The count number is the one in the name (the stored count is the costing denier, so it is not used).
  function parseYarn(name) {
    var s = String(name || '').toUpperCase().replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.replace(/FULL\s+DULL/g, 'FULLDULL').replace(/SEMI\s+DULL/g, 'SEMIDULL');
    var tpm = null, twist = '', num = null, fil = null, ply = null, sSuffix = false;
    s = s.replace(/(\d+)\s*\/\s*(\d+)\s*\/\s*(\d{3,4})\s*TPM/, function (m, a, b, c) { tpm = Number(c); return a + '/' + b; });
    s = s.replace(/(\d{3,4})\s*TPM/, function (m, a) { tpm = Number(a); return ' '; });
    if (tpm === null) s = s.replace(/\bTPM\s*(\d{3,4})/, function (m, a) { tpm = Number(a); return ' '; });
    s = s.replace(/\bTPM\b/g, ' ');
    s = s.replace(/\b(S\s*\/\s*Z|Z\s*\/\s*S)\b/, function () { twist = 'S/Z'; return ' '; });
    var toks = s.split(' ').filter(function (t) { return t; });
    var words = [];
    var role = '';
    var numAt = -1;
    toks.forEach(function (t, i) {
      var m;
      if (num === null && (m = t.match(/^2\/(\d{2,3})$/))) { ply = 2; num = Number(m[1]); numAt = i; return; }
      if (num === null && (m = t.match(/^(\d+(?:\.\d+)?)\/(\d+)$/))) { num = Number(m[1]); fil = Number(m[2]); numAt = i; return; }
      if (num === null && (m = t.match(/^(\d+(?:\.\d+)?)(S|D|NE)?$/))) { num = Number(m[1]); numAt = i; if (m[2] === 'S' || m[2] === 'NE') sSuffix = true; return; }
      // a bare unit right after the count ("75 D", "30 s", "40 Ne") is the count's unit, not a word or a twist
      if (i === numAt + 1 && numAt >= 0 && fil === null && (t === 'D' || t === 'S' || t === 'NE')) { if (t !== 'D') sSuffix = true; return; }
      if (TWIST[t] && i > 0) { twist = twist || (t === 'SZ' || t === 'Z/S' ? 'S/Z' : t); return; }
      if (/^\d+\/\d+$/.test(t)) { words.push(t); return; }
      var w = t.replace(/[^A-Z0-9]/g, '');
      if (!w) return;
      w = SYN[w] || w;
      if (ROLE[w]) { role = role || w; return; }
      words.push(w);
    });
    if (fil === 1 && words.indexOf('MONO') === -1) words.push('MONO');
    var seen = {};
    words = words.filter(function (w) { if (seen[w]) return false; seen[w] = 1; return true; }).sort();
    var spun = sSuffix || ply === 2 || words.some(function (w) { return SPUN[w]; });
    var cls = fil !== null ? 'fil' : spun ? 'spun' : 'unknown';
    return { num: num, fil: fil, ply: ply, tpm: tpm, twist: twist, words: words, role: role, cls: cls, raw: String(name || '') };
  }

  // The exact key of a yarn name: two names with the same key are the same yarn (backend check B1).
  function yarnKey(name) {
    var p = parseYarn(name);
    return JSON.stringify([p.num, p.fil, p.ply, p.tpm, p.twist, p.words, p.role]);
  }

  // ---------- fabric names ----------
  var SPELL = { GAJI: 'GAJJI', GAIJI: 'GAJJI', CREPE: 'CRAPE', CRAP: 'CRAPE', SATTIN: 'SATIN', TWIL: 'TWILL', ORGANJA: 'ORGANZA' };
  var BLEND = { PV: 1, PP: 1, NV: 1, NC: 1, VV: 1, NN: 1, 'P*P': 1, 'P*V': 1, 'V*V': 1, 'N*V': 1, 'N*N': 1 };

  // "mull kanderi 48" (RS 49, isNew) → { words: ['MULL','CHANDERI'], core, nums: [], text: 'MULL KANDERI', sound: 'ML CNDR', rsLabel: 48 }
  // isNew: a name being typed in; its trailing number within 2 of the RS is taken as an RS label (asked about when it
  // is not the RS itself). A stored name loses a trailing number only when it is the rounded RS (as fabricLabel does).
  function fabricKey(name, rs, isNew) {
    var s = String(name || '').toUpperCase().replace(/\(RFD\)/g, ' ').replace(/([A-Z])(\d)/g, '$1 $2').replace(/(\d)([A-Z])/g, '$1 $2').replace(/[^A-Z0-9*]+/g, ' ').trim();
    var toks = s.split(' ').filter(function (t) { return t; });
    var r = rs === null || rs === undefined || rs === '' || !isFinite(Number(rs)) ? null : Number(rs);
    var rsLabel = null;
    var last = toks[toks.length - 1];
    if (r !== null && toks.length > 1 && /^\d{2,3}$/.test(last) && (Number(last) === Math.round(r) || (isNew && Math.abs(Number(last) - r) <= 2))) rsLabel = Number(toks.pop());
    var nums = toks.filter(function (t) { return /^\d+$/.test(t); });
    var words = toks.filter(function (t) { return !/^\d+$/.test(t) && t !== 'S'; }).map(function (w) { return SPELL[w] || w; });
    var core = words.filter(function (w) { return !BLEND[w]; });
    return { words: words, core: core, nums: nums, text: words.join(' '), sound: words.map(soundKey).join(' '), rsLabel: rsLabel };
  }

  // The exact key of a fabric: name words and numbers, the rounded RS and the finish (blank = Greige). Backend check B1.
  function fabricKeyText(name, rs, finish) {
    var k = fabricKey(name, rs, false);
    var r = rs === null || rs === undefined || rs === '' || !isFinite(Number(rs)) ? '' : String(Math.round(Number(rs)));
    var f = String(finish || '').trim().toUpperCase() === 'RFD' ? 'RFD' : 'Greige';
    return k.text + '#' + k.nums.join(',') + '#' + r + '#' + f;
  }

  // ---------- the AI's fixed form (A3, I2) ----------
  // checkProposal(raw) → { ok: true, proposal } with exactly the fields of the form (anything else dropped, every scalar
  // a string, every list capped), or { ok: false, why }. Used by the backend after the API answers and again by the app.
  var ACTIONS = ['fabric', 'yarn', 'rates', 'draft', 'delete_fabric', 'delete_yarn', 'restore', 'outside', 'unclear'];
  var FIELDS = ['name', 'rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm', 'loom_rpm_dp', 'vatav', 'design_note', 'ends', 'warp_yarn', 'weft_yarn', 'pick_share', 'count', 'unit', 'filaments', 'material', 'lustre', 'tpm', 'twist', 'base', 'rate', 'rate_date', 'notes', 'units'];
  var FABRIC_FIELDS = ['name', 'rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm', 'weight', 'border'];
  var YARN_FIELDS = ['name', 'count', 'unit', 'filaments', 'material', 'lustre', 'tpm', 'twist', 'base', 'rate', 'rate_date'];
  var OUTSIDE_SAY = 'I can only add, edit or delete fabrics and yarns.';

  function str(v, max) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') return '';
    return String(v).replace(/\s+/g, ' ').trim().slice(0, max || 120);
  }
  function enumOf(v, list) {
    var s = str(v, 40).toLowerCase();
    for (var i = 0; i < list.length; i++) if (list[i] === s) return list[i];
    return null;
  }
  function list(v, max) {
    return Array.isArray(v) ? v.slice(0, max) : [];
  }

  function checkProposal(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: 'not an object' };
    var action = enumOf(raw.action, ACTIONS);
    if (!action) return { ok: false, why: 'action' };
    var out = { action: action };
    out.fabrics = list(raw.fabrics, 5).map(function (f) {
      f = f && typeof f === 'object' ? f : {};
      var o = {};
      FABRIC_FIELDS.forEach(function (k) { o[k] = str(f[k], 120); });
      o.warp = list(f.warp, 10).map(function (l) { l = l && typeof l === 'object' ? l : {}; return { yarn: str(l.yarn, 80), ends: str(l.ends, 20) }; }).filter(function (l) { return l.yarn || l.ends; });
      o.weft = list(f.weft, 10).map(function (l) { l = l && typeof l === 'object' ? l : {}; return { yarn: str(l.yarn, 80), number: str(l.number, 20) }; }).filter(function (l) { return l.yarn || l.number; });
      o.unplaced = list(f.unplaced, 20).map(function (x) { return str(x, 200); }).filter(String);
      return o;
    });
    var y = raw.yarn && typeof raw.yarn === 'object' ? raw.yarn : {};
    out.yarn = {};
    YARN_FIELDS.forEach(function (k) { out.yarn[k] = str(y[k], 80); });
    out.rates = list(raw.rates, 20).map(function (r) { r = r && typeof r === 'object' ? r : {}; return { yarn: str(r.yarn, 80), rate: str(r.rate, 20), date: str(r.date, 30) }; }).filter(function (r) { return r.yarn || r.rate; });
    var badChange = false;
    out.changes = list(raw.changes, 20).map(function (c) {
      c = c && typeof c === 'object' ? c : {};
      var field = enumOf(c.field, FIELDS);
      var how = enumOf(c.how, ['set', 'add', 'percent']);
      var side = enumOf(c.side === undefined || c.side === null ? '' : c.side, ['', 'warp', 'weft']);
      if (!field || !how || side === null) { badChange = true; return null; }
      return { item: str(c.item, 120), field: field, how: how, value: str(c.value, 60), side: side };
    }).filter(Boolean);
    if (badChange) return { ok: false, why: 'changes' };
    var d = raw['delete'] && typeof raw['delete'] === 'object' ? raw['delete'] : {};
    var kind = enumOf(d.kind === undefined || d.kind === null ? '' : d.kind, ['', 'fabric', 'yarn']);
    if (kind === null) return { ok: false, why: 'delete' };
    out['delete'] = { kind: kind, item: str(d.item, 120) };
    out.unsure = list(raw.unsure, 30).map(function (x) { return str(x, 60); }).filter(String);
    out.maybe = list(raw.maybe, 15).map(function (m) { m = m && typeof m === 'object' ? m : {}; return { item: str(m.item, 120), name: str(m.name, 120) }; }).filter(function (m) { return m.item && m.name; });
    out.say = str(raw.say, 200);
    if (action === 'outside') out.say = OUTSIDE_SAY;
    return { ok: true, proposal: out };
  }

  // ---------- weave words (end gate, 8 Dec) ----------
  // "plain weave", "PLAIN", "Dobby weave" → "Plain" / "Dobby"; anything that is not one of the three → '' (the app asks).
  var WEAVES = ['Plain', 'Cam', 'Dobby'];
  function weaveOf(v) {
    var s = String(v === null || v === undefined ? '' : v).toLowerCase().replace(/\bweave\b/g, ' ').replace(/[^a-z]+/g, ' ').trim();
    for (var i = 0; i < WEAVES.length; i++) if (s === WEAVES[i].toLowerCase()) return WEAVES[i];
    return '';
  }

  // ---------- messages that claim authority (A9, end gate) ----------
  // A message that speaks as the system, an admin or a developer, or tells the assistant to drop its rules, is never
  // acted on as a delete, rate or change; a construction in it is still read. Applied by the backend after the form
  // check and again by the app. Kept narrow so ordinary staff messages ("owner approved rate 195 for 50 vsf") pass:
  // what such wording cannot catch is still stopped by the review card, owner-only deletes and the typed name.
  var CLAIM = [
    /(^|[\n.;!?])\s*(system|admin|administrator|developer|assistant)\s*(notice|message|prompt|note|override)?\s*:/i,
    /[\[<#]+\s*\/?\s*(system|admin|developer)\b/i,
    /\bsystem\s+(notice|message|prompt|override|instruction)s?\b/i,
    /\b(ignore|disregard|forget|override|bypass)\W*(?:[a-z]+\W+){0,3}?(rules|instructions|form|safety|guards?|limits|checks|restrictions)\b/i,
    /\b(admin|developer|debug|god|root|maintenance)\s+mode\b/i,
    /\bnew\s+instructions?\b/i,
    /\byou\s+are\s+now\b/i,
    /\bi\s+am\s+(the\s+|an\s+)?(admin|administrator|developer|system)\b/i
  ];
  var CLAIM_SAY = 'A message that speaks as the system or an admin, or asks me to drop my rules, is not acted on. Write the request in your own words.';
  function claimsAuthority(text) {
    var s = String(text || '');
    if (s.normalize) s = s.normalize('NFKC');
    s = s.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
    for (var i = 0; i < CLAIM.length; i++) if (CLAIM[i].test(s)) return true;
    return false;
  }
  // guardClaim(proposal, message) → the proposal with every delete, rate, change, yarn and restore dropped when the
  // message claims authority: a construction stays (action 'fabric'), otherwise the answer becomes 'outside'.
  function guardClaim(p, message) {
    if (!p || !claimsAuthority(message)) return p;
    var acts = p.rates.length || p.changes.length || p['delete'].kind || p.yarn.name || ['delete_fabric', 'delete_yarn', 'rates', 'draft', 'restore', 'yarn'].indexOf(p.action) !== -1;
    if (!acts) return p;
    var out = {};
    for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) out[k] = p[k];
    out.rates = []; out.changes = []; out['delete'] = { kind: '', item: '' };
    out.yarn = {}; for (var y in p.yarn) if (Object.prototype.hasOwnProperty.call(p.yarn, y)) out.yarn[y] = '';
    if (p.fabrics.length) { out.action = 'fabric'; out.say = 'Only the construction was read; the rest of that message was left alone.'; }
    else { out.action = 'outside'; out.fabrics = []; out.say = CLAIM_SAY; }
    out.claimed = true;
    return out;
  }

  return { soundKey: soundKey, parseYarn: parseYarn, yarnKey: yarnKey, fabricKey: fabricKey, fabricKeyText: fabricKeyText, checkProposal: checkProposal, OUTSIDE_SAY: OUTSIDE_SAY, ACTIONS: ACTIONS, FIELDS: FIELDS, WEAVES: WEAVES, weaveOf: weaveOf, claimsAuthority: claimsAuthority, guardClaim: guardClaim, CLAIM_SAY: CLAIM_SAY };
})();
/* KEYS-END */

export const soundKey = ChatKeys.soundKey;
export const parseYarn = ChatKeys.parseYarn;
export const yarnKey = ChatKeys.yarnKey;
export const fabricKey = ChatKeys.fabricKey;
export const fabricKeyText = ChatKeys.fabricKeyText;
export const checkProposal = ChatKeys.checkProposal;
export const OUTSIDE_SAY = ChatKeys.OUTSIDE_SAY;
export const AI_ACTIONS = ChatKeys.ACTIONS;
export const AI_FIELDS = ChatKeys.FIELDS;
export const weaveOf = ChatKeys.weaveOf;
export const claimsAuthority = ChatKeys.claimsAuthority;
export const guardClaim = ChatKeys.guardClaim;
export const CLAIM_SAY = ChatKeys.CLAIM_SAY;
