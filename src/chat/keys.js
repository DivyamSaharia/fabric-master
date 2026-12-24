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
  var ACTIONS = ['fabric', 'yarn', 'rates', 'draft', 'delete_fabric', 'delete_yarn', 'restore', 'question', 'outside', 'unclear'];
  // The outside warping charge in the Chatbot (fields warp_job and warp_job_date, question F28, F10 on it). WARP_JOB_CHAT in
  // Code.gs must say the same. The tests of the switched-off state set the environment variable.
  var WARP_JOB_CHAT = !(typeof process !== 'undefined' && !!process.env && process.env.WARP_JOB_CHAT === 'off');
  var FIELDS = ['name', 'rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm', 'loom_rpm_dp', 'vatav', 'design_note', 'ends', 'warp_yarn', 'weft_yarn', 'pick_share', 'count', 'unit', 'filaments', 'material', 'lustre', 'tpm', 'twist', 'base', 'rate', 'rate_date', 'notes', 'units'].concat(WARP_JOB_CHAT ? ['warp_job', 'warp_job_date'] : []);
  var FABRIC_FIELDS = ['name', 'rs', 'pick', 'reed', 'weave', 'finish', 'greige_width', 'price', 'loom_rpm', 'weight', 'border', 'warp_job'];
  var YARN_FIELDS = ['name', 'count', 'unit', 'filaments', 'material', 'lustre', 'tpm', 'twist', 'base', 'rate', 'rate_date'];
  var OUTSIDE_SAY = "I can add, edit or delete fabrics and yarns, and answer questions on the app's data. I can't do that.";
  // the 1.43.x text: what an app older than 1.44.0 is told (it does not know questions), and the app's reply on a backend < 19
  var OUTSIDE_SAY_OLD = 'I can only add, edit or delete fabrics and yarns.';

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
    // questions (v19): no `question` key (a v18 answer, a canned answer) = no question
    out.question = checkQuestion(raw.question);
    if (out.question.mixed === 'yes') {
      out.action = 'question';
      out.question = emptyQuestion();
      out.question.mixed = 'yes';
    }
    if (out.action === 'question') {
      // a question carries nothing that can reach a review card
      out.fabrics = []; out.rates = []; out.changes = []; out['delete'] = { kind: '', item: '' };
      for (var yk in out.yarn) if (Object.prototype.hasOwnProperty.call(out.yarn, yk)) out.yarn[yk] = '';
      out.maybe = []; out.unsure = []; out.say = '';
    } else out.question = emptyQuestion();
    return { ok: true, proposal: out };
  }

  // ---------- questions (v19, catalogue of 86 types; v21 adds F28) ----------
  var QUESTION_TYPES = [];
  (function () {
    var groups = [['F', WARP_JOB_CHAT ? 28 : 27], ['O', 5], ['C', 7], ['L', 11], ['Y', 10], ['U', 7], ['P', 9], ['H', 6], ['A', 4]];
    for (var g = 0; g < groups.length; g++) for (var i = 1; i <= groups[g][1]; i++) QUESTION_TYPES.push(groups[g][0] + i);
  })();
  // Allowed slots per type; '#x' = numbers.x. A slot not listed for the returned type is cleared (I2).
  var QUESTION_SLOTS = {
    F1: 'fabrics', F2: 'fabrics unit', F3: 'fabrics', F4: 'fabrics', F5: 'fabrics date #rate', F6: 'fabrics date',
    F7: 'fabrics #rate unit', F8: 'fabrics yarn #rate #change', F9: 'fabrics #rpm width unit', F10: 'fabrics field #value yarn',
    F11: 'fabrics target unit #value', F12: 'fabrics', F13: 'fabrics', F14: 'fabrics', F15: 'fabrics', F16: 'fabrics',
    F17: 'fabrics unit width', F18: 'fabrics unit width', F19: 'fabrics yarn #looms unit width', F20: 'fabrics unit',
    F21: 'fabrics unit width tfo_type #looms', F22: 'fabrics unit', F23: 'fabrics unit width panna', F24: 'fabrics',
    F25: 'fabrics', F26: 'fabrics', F27: 'fabrics', F28: 'fabrics',
    O1: 'fabrics #metres', O2: 'fabrics #metres #looms #days unit width', O3: 'fabrics yarn #kg',
    O4: 'fabrics #metres_per_day unit tfo_type', O5: 'fabrics #metres #rate unit',
    C1: 'fabrics unit figures width', C2: 'fabrics unit width tfo_type #looms', C3: '#n order figures unit width filters ranges yarn',
    C4: 'unit', C5: 'date #n unit', C6: 'yarn #change #rate', C7: 'plans unit',
    L1: 'yarn side', L2: 'filters unit yarn ranges', L3: 'ranges unit', L4: 'reed default_only', L5: 'words', L6: 'field unit',
    L7: '#days unit', L8: 'unit', L9: '', L10: 'unit loom_group width shedding panna', L11: 'filters unit yarn ranges',
    Y1: 'yarn', Y2: 'yarn date', Y3: 'yarn date', Y4: 'period date', Y5: '', Y6: 'which', Y7: 'yarn', Y8: 'yarn',
    Y9: 'yarn unit tfo_type', Y10: 'words',
    U1: 'unit', U2: 'unit width shedding words', U3: 'unit tfo_type', U4: 'yarn unit tfo_type', U5: 'unit tfo_type in_use_only',
    U6: 'unit width', U7: 'unit plans',
    P1: 'unit', P2: 'plans unit', P3: 'plans unit', P4: 'plans unit which kind', P5: 'plans unit', P6: '', P7: 'plans unit',
    P8: 'fabrics', P9: 'plans unit',
    H1: 'fabrics yarn unit field', H2: 'person period', H3: 'fabrics yarn', H4: 'period', H5: 'which', H6: 'unit',
    A1: 'words', A2: 'words', A3: '', A4: ''
  };
  if (!WARP_JOB_CHAT) delete QUESTION_SLOTS.F28;
  var Q_ENUMS = {
    outside: ['', 'not_in_app', 'other_app', 'cost_build', 'judgement', 'forecast', 'market', 'optimise', 'free_calc', 'people_settings', 'hidden'],
    shedding: ['', 'plain', 'dobby'],
    panna: ['', 'single', 'double'],
    field: ['', 'sale_rate', 'sale_date', 'rpm_190', 'rpm_280', 'greige_width', 'warp_shortage', 'weft_shortage', 'rfd_shortage', 'vatav', 'processing_charge', 'brokering', 'tpm_delta', 'unit', 'reed', 'beam_length', 'yarn_rate', 'tfo_speed', 'pick', 'rs', 'ends', 'weave', 'finish', 'name', 'yarns'].concat(WARP_JOB_CHAT ? ['warp_job'] : []),
    figure: ['realisation', 'realisation_no_vatav', 'profit', 'rm_cost', 'gsm', 'metres_per_day', 'loom_realisation', 'spindle_profit', 'sale_rate'],
    order: ['', 'top', 'bottom'],
    side: ['', 'warp', 'weft'],
    which: ['', 'production', 'consumption', 'no_rate', 'not_used', 'both', 'yarns', 'fabrics', 'constructions', 'tfo_speeds', 'all'],
    kind: ['', 'both', 'base', 'tpm'],
    target: ['', 'no_loss', 'no_loss_at_unit', 'realisation', 'profit_at_unit'],
    yesno: ['', 'yes', 'no'],
    weave: ['', 'plain', 'cam', 'dobby'],
    finish: ['', 'greige', 'rfd'],
    tfo_class: ['', 'non_tpm', 'warp_tpm', 'weft_tpm', 'tpm_x_tpm'],
    range: ['pick', 'rs', 'ends', 'epi', 'greige_width', 'gsm', 'tpm', 'realisation']
  };
  var Q_NUMBERS = ['rate', 'change', 'rpm', 'metres', 'metres_per_day', 'kg', 'looms', 'days', 'n', 'value'];
  // scalar slots: name → [max length] or [enum list name]
  var Q_TEXT = { yarn: 80, unit: 60, loom_group: 60, width: 20, tfo_type: 60, reed: 20, date: 40, period: 40, person: 60, words: 120 };
  var Q_ENUM_SLOT = { shedding: 'shedding', panna: 'panna', field: 'field', order: 'order', side: 'side', which: 'which', kind: 'kind', target: 'target', default_only: 'yesno', in_use_only: 'yesno' };
  var PICTURE_SAY = 'A picture can only add or change the quality it shows.';
  // The AI's compact form (v19): question.slots is a list of { name, value } strings; checkQuestion turns it into the
  // flat question object. fabric, plan and figure may repeat (in order); every other name keeps its first value.
  var Q_FILTERS = ['weave', 'finish', 'tfo_class', 'loom_type', 'end_use'];
  var Q_SLOT_NAMES = ['fabric', 'yarn', 'unit', 'loom_group', 'width', 'tfo_type', 'reed', 'plan', 'date', 'period', 'person', 'words',
    'shedding', 'panna', 'field', 'figure', 'order', 'side', 'which', 'kind', 'target', 'default_only', 'in_use_only']
    .concat(Q_NUMBERS, Q_FILTERS);
  Q_ENUMS.range.forEach(function (f) { Q_SLOT_NAMES.push(f + '_min', f + '_max'); });
  var Q_REPEAT = { fabric: 'fabrics', plan: 'plans', figure: 'figures' };
  // [{ name, value }, …] → the flat shape checkQuestion reads (values still unchecked; unknown names dropped)
  function slotsToFlat(raw) {
    var out = { type: raw.type, mixed: raw.mixed, outside: raw.outside, fabrics: [], plans: [], figures: [], numbers: {}, filters: {}, ranges: [] };
    var byField = {};
    raw.slots.forEach(function (sl) {
      if (!sl || typeof sl !== 'object' || Array.isArray(sl)) return;
      var name = str(sl.name, 40).toLowerCase();
      var value = sl.value;
      if (value === null || value === undefined || typeof value === 'object') return;
      if (Q_SLOT_NAMES.indexOf(name) === -1) return;
      if (Q_REPEAT[name]) { out[Q_REPEAT[name]].push(value); return; }
      if (Q_NUMBERS.indexOf(name) !== -1) { if (!(name in out.numbers)) out.numbers[name] = value; return; }
      if (Q_FILTERS.indexOf(name) !== -1) { if (!(name in out.filters)) out.filters[name] = value; return; }
      var m = name.match(/^(.+)_(min|max)$/);
      if (m && Q_ENUMS.range.indexOf(m[1]) !== -1) {
        if (!byField[m[1]]) { byField[m[1]] = { field: m[1] }; out.ranges.push(byField[m[1]]); }
        if (!(m[2] in byField[m[1]])) byField[m[1]][m[2]] = value;
        return;
      }
      if (!(name in out)) out[name] = value;
    });
    return out;
  }

  function emptyQuestion() {
    return {
      type: '', mixed: 'no', outside: '', fabrics: [], yarn: '', unit: '', loom_group: '', width: '', tfo_type: '',
      reed: '', plans: [], date: '', period: '', person: '', words: '', shedding: '', panna: '', field: '', figures: [], order: '', side: '',
      which: '', kind: '', target: '', default_only: '', in_use_only: '',
      numbers: { rate: '', change: '', rpm: '', metres: '', metres_per_day: '', kg: '', looms: '', days: '', n: '', value: '' },
      filters: { weave: '', finish: '', tfo_class: '', loom_type: '', end_use: '' }, ranges: []
    };
  }
  var hasDigit = function (s) { return /\d/.test(s); };
  function strList(v, maxItems, maxLen) {
    return (Array.isArray(v) ? v : []).map(function (x) { return str(x, maxLen); }).filter(String).slice(0, maxItems);
  }

  // checkQuestion(raw) → a question object with exactly the keys of emptyQuestion(), every value checked and capped;
  // slots the type does not list are cleared; with type '' only `outside` and `mixed` are kept.
  function checkQuestion(raw) {
    var q = emptyQuestion();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return q;
    if (Array.isArray(raw.slots)) raw = slotsToFlat(raw);
    var type = raw.type === null || raw.type === undefined || typeof raw.type === 'object' ? '' : String(raw.type).trim().toUpperCase();
    q.type = QUESTION_TYPES.indexOf(type) !== -1 ? type : '';
    q.mixed = str(raw.mixed, 10).toLowerCase() === 'yes' ? 'yes' : 'no';
    q.outside = enumOf(raw.outside, Q_ENUMS.outside) || '';
    q.fabrics = strList(raw.fabrics, 5, 120);
    q.plans = strList(raw.plans, 2, 80);
    for (var t in Q_TEXT) if (Object.prototype.hasOwnProperty.call(Q_TEXT, t)) q[t] = str(raw[t], Q_TEXT[t]);
    for (var e in Q_ENUM_SLOT) if (Object.prototype.hasOwnProperty.call(Q_ENUM_SLOT, e)) q[e] = enumOf(raw[e], Q_ENUMS[Q_ENUM_SLOT[e]]) || '';
    var seen = {};
    q.figures = (Array.isArray(raw.figures) ? raw.figures : []).map(function (x) { return enumOf(x, Q_ENUMS.figure); })
      .filter(function (x) { if (!x || seen[x]) return false; seen[x] = 1; return true; }).slice(0, 6);
    var n = raw.numbers && typeof raw.numbers === 'object' && !Array.isArray(raw.numbers) ? raw.numbers : {};
    Q_NUMBERS.forEach(function (k) { var v = str(n[k], 20); q.numbers[k] = hasDigit(v) ? v : ''; });
    var f = raw.filters && typeof raw.filters === 'object' && !Array.isArray(raw.filters) ? raw.filters : {};
    q.filters = { weave: enumOf(f.weave, Q_ENUMS.weave) || '', finish: enumOf(f.finish, Q_ENUMS.finish) || '', tfo_class: enumOf(f.tfo_class, Q_ENUMS.tfo_class) || '', loom_type: str(f.loom_type, 30), end_use: str(f.end_use, 60) };
    q.ranges = (Array.isArray(raw.ranges) ? raw.ranges : []).map(function (r) {
      r = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
      var min = str(r.min, 20), max = str(r.max, 20);
      return { field: enumOf(r.field, Q_ENUMS.range) || '', min: hasDigit(min) ? min : '', max: hasDigit(max) ? max : '' };
    }).filter(function (r) { return r.field && (r.min || r.max); }).slice(0, 6);
    // keep only the slots of the type (I2: an unknown slot is thrown away)
    var allowed = {}, nums = {};
    String(QUESTION_SLOTS[q.type] || '').split(' ').forEach(function (s) { if (!s) return; if (s.charAt(0) === '#') nums[s.slice(1)] = 1; else allowed[s] = 1; });
    var empty = emptyQuestion();
    for (var k in empty) {
      if (!Object.prototype.hasOwnProperty.call(empty, k) || k === 'type' || k === 'mixed' || k === 'numbers') continue;
      if (k === 'outside') { if (q.type) q.outside = ''; continue; }
      if (!allowed[k]) q[k] = empty[k];
    }
    Q_NUMBERS.forEach(function (k) { if (!nums[k]) q.numbers[k] = ''; });
    return q;
  }

  // ---------- quantities (v19): one reader for the app's slot reader and the aiTestRun judge ----------
  var Q_WORDS = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20, tees: 30, chalis: 40, chaalis: 40, pachas: 50, pachaas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90 };
  var Q_MULT = { sau: 100, k: 1000, hazaar: 1000, hazar: 1000, lakh: 100000, lakhs: 100000, lac: 100000, lacs: 100000 };
  var Q_UNIT = { m: 1, mtr: 1, mtrs: 1, metre: 1, metres: 1, meter: 1, meters: 1, kg: 1, kgs: 1, rpm: 1, loom: 1, looms: 1, day: 1, days: 1, per: 1, a: 1 };
  var Q_TOKEN = /\d[\d,]*(?:\.\d+)?|\.\d+|[a-z]+/g;
  // tokens (numbers and number words) → a value, or null
  function qtyOfTokens(toks) {
    var total = 0, cur = null, any = false;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (/^[\d.]/.test(t)) {
        if (cur !== null) return null;
        var v = parseFloat(t.replace(/,/g, ''));
        if (!isFinite(v)) return null;
        cur = v; any = true;
      } else if (Object.prototype.hasOwnProperty.call(Q_WORDS, t)) {
        cur = (cur === null ? 0 : cur) + Q_WORDS[t]; any = true;
      } else if (t === 'sau') {
        cur = (cur === null ? 1 : cur) * 100; any = true;
      } else if (Object.prototype.hasOwnProperty.call(Q_MULT, t)) {
        if (!any && cur === null) return null;
        total += (cur === null ? 1 : cur) * Q_MULT[t]; cur = null;
      } else return null;
    }
    if (!any) return null;
    var out = total + (cur === null ? 0 : cur);
    return Math.round(out * 1e6) / 1e6;
  }
  // readQty("₹62") → { value: 62, signed: false }; "+10" → { value: 10, signed: true }; "-4" / "−4" → { value: -4, signed: true };
  // "50,000 m", "50k", "2 lakh", "1.5 lakh", "12%", "do sau", "das hazaar"; anything else → null (the app asks again).
  function readQty(text) {
    if (text === null || text === undefined || typeof text === 'object') return null;
    var s = String(text);
    if (s.normalize) s = s.normalize('NFKC');
    s = s.toLowerCase().replace(/\u2212/g, '-').replace(/[\u2013\u2014]/g, '-').trim();
    var sign = '';
    var m = s.match(/^([+-])\s*/);
    if (m) { sign = m[1]; s = s.slice(m[0].length); }
    s = s.replace(/^(?:₹|rs\.?|inr)\s*/, '').replace(/\s*%$/, '');
    var toks = s.match(Q_TOKEN) || [];
    var left = s.replace(Q_TOKEN, '').replace(/[\s.\/]/g, '');
    if (left) return null;
    while (toks.length > 1 && Q_UNIT[toks[toks.length - 1]]) toks.pop();
    var v = qtyOfTokens(toks);
    if (v === null) return null;
    return { value: sign === '-' ? -v : v, signed: !!sign };
  }
  // readWarpJob("₹30/kg") → { basis: 'kg', rate: 30 }; "2.5 per metre" → { basis: 'metre', rate: 2.5 }; "30" → { basis: '', rate: 30 }
  // (the app asks per kg or per metre); "in-house", "none", "0" → { basis: 'in-house', rate: null }; "50 paise a metre" → 0.5;
  // a charge per something else ("per beam") → { basis: 'other', rate }; anything else → null (v21). A date written into the
  // value ("₹30/kg from 1 Dec") comes back as date, else ''.
  function readWarpJob(text) {
    if (text === null || text === undefined || typeof text === 'object') return null;
    var s = String(text).toLowerCase().replace(/\u2212/g, '-').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    var date = '';
    var dm = s.match(/^(.*\S)\s+(?:from|since|wef|w\.e\.f\.?|with effect from)\s+(\S.*)$/);
    if (dm) { s = dm[1]; date = String(text).replace(/\s+/g, ' ').trim().slice(-dm[2].length); }
    var out = function (b, r) { return { basis: b, rate: r, date: date }; };
    // "Rs.30/kg": the dot belongs to Rs, not to the number
    s = s.replace(/(^|[^a-z])(?:rs|re|inr)\.?\s*(?=[\d.])/g, '$1');
    if (/\b(no change|not|same|unchanged)\b/.test(s)) return null;
    var nums = s.match(/\d[\d,]*(?:\.\d+)?|\.\d+/g) || [];
    if (!nums.length) return /\b(in[\s-]?house|none|nil|no|zero|blank|remove|removed|stop|stopped|band|khud|ghar|andar|own)\b/.test(s) ? out('in-house', null) : null;
    if (nums.length > 1 || /(^|[\s₹(])-\s*[\d.]/.test(s)) return null;
    if (nums[0].indexOf(',') !== -1 && !/^\d{1,3}(?:,\d{2})*,\d{3}(?:\.\d+)?$/.test(nums[0])) return null; // "2,5" is not 25
    var v = parseFloat(nums[0].replace(/,/g, ''));
    if (!isFinite(v)) return null;
    if (v === 0) return out('in-house', null);
    if (/\b(paise|paisa|paisas)\b|\dp\b/.test(s)) v = Math.round(v * 100) / 10000;
    var rest = s.replace(nums[0], ' ');
    var kg = /(^|[^a-z])(kg|kgs|kilo|kilos|kilogram|kilograms)([^a-z]|$)/.test(rest);
    var m = /(^|[^a-z])(m|mtr|mtrs|mt|metre|metres|meter|meters)([^a-z]|$)/.test(rest);
    if (/\b(beam|beams|day|loom|piece|taka|warp\s+set|lot|pick)\b/.test(rest) && !kg && !m) return out('other', v);
    return out(kg && !m ? 'kg' : m && !kg ? 'metre' : '', v);
  }
  // qtysIn(message) → every quantity readQty would read in a message: [{ value, signed }] (the judge's "values of the message")
  function qtysIn(text) {
    var out = [];
    var s = String(text === null || text === undefined ? '' : text);
    if (s.normalize) s = s.normalize('NFKC');
    s = s.toLowerCase().replace(/\u2212/g, '-').replace(/[\u2013\u2014]/g, '-');
    var re = /(^|[^a-z0-9.,])([+-]?)\s*(?:₹|rs\.?)?\s*((?:\d[\d,]*(?:\.\d+)?|\.\d+|[a-z]+)(?:\s*(?:\d[\d,]*(?:\.\d+)?|[a-z]+))*)/g;
    var words = /^(?:\d|\.\d)/;
    var m;
    while ((m = re.exec(s)) !== null) {
      var toks = m[3].match(Q_TOKEN) || [];
      // split the run into number pieces: a piece is a longest stretch of number tokens that reads as one quantity
      var i = 0, first = true;
      while (i < toks.length) {
        var isNum = function (t) { return words.test(t) || Object.prototype.hasOwnProperty.call(Q_WORDS, t) || t === 'sau' || Object.prototype.hasOwnProperty.call(Q_MULT, t); };
        if (!isNum(toks[i]) || Q_MULT[toks[i]] && !words.test(toks[i])) { i++; first = false; continue; }
        var best = null, bestJ = i;
        for (var j = i + 1; j <= toks.length && isNum(toks[j - 1]); j++) {
          var v = qtyOfTokens(toks.slice(i, j));
          if (v !== null) { best = v; bestJ = j; }
        }
        if (best === null) { i++; first = false; continue; }
        var signed = first && i === 0 && !!m[2];
        out.push({ value: signed && m[2] === '-' ? -best : best, signed: signed });
        if (signed) out.push({ value: best, signed: false });
        i = bestJ; first = false;
      }
      if (re.lastIndex === m.index) re.lastIndex++;
    }
    return out;
  }

  // ---------- items the app picks without asking (v19, shared with the aiTestRun judge) ----------
  var tidyText = function (s) { return String(s === null || s === undefined ? '' : s).toUpperCase().replace(/\s+/g, ' ').trim(); };
  var numOf = function (v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var n = parseFloat(String(v).replace(/,/g, '').trim());
    return isFinite(n) ? n : null;
  };
  // the fabric's shown label: name + rounded RS (+ " (RFD)"), as calc.js fabricLabel
  function fabricLabelOf(f) {
    var name = String((f && (f.base_name !== undefined ? f.base_name : f.name)) || '').trim();
    var rfd = !!f && f.finish === 'RFD';
    var m = name.match(/^(.*?)((?: \(copy\))*)$/);
    var head = m[1], tail = m[2];
    if (rfd) head = head.replace(/\s*\(RFD\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
    var suffix = rfd ? ' (RFD)' : '';
    var rs = numOf(f && f.reed_space_in);
    if (rs === null) return (head + suffix + tail).trim();
    var h = head.trim();
    var mm = h.match(/^(.*?)\s*-?\s*(\d+(?:\.\d+)?)$/);
    var stripped = mm && mm[1] && (mm[2] === String(Math.round(rs)) || Number(mm[2]) === Math.round(rs)) ? mm[1].trim() : h;
    if (stripped !== h) return (head + suffix + tail).trim();
    return (head + ' ' + String(Math.round(rs)) + suffix + tail).trim();
  }
  var ALL_WORDS = /(^|[^a-z])(all|every|sab|sabhi|saare|sare|har)([^a-z]|$)/i;
  // silentPick(text, kind, rows) → the one row the app picks without asking, else null (the app asks).
  // kind 'fabric': exactly one fabric whose label equals the text (else exactly one whose stored name, or name + rounded RS, does);
  // kind 'yarn': exactly one yarn whose tidy name or yarnKey equals the text's;
  // kind 'unit': { all: true } for "all units" words, else the one unit by tidy name, by name without spaces and punctuation,
  // then by every word of the text found in the name (digits whole). rows: master rows (raw or from the app's index).
  function silentPick(text, kind, rows) {
    var t = tidyText(text);
    rows = Array.isArray(rows) ? rows : [];
    if (!t) return null;
    var hits;
    if (kind === 'fabric') {
      var exact = [], named = [];
      rows.forEach(function (f) {
        if (!f) return;
        var lab = tidyText(fabricLabelOf(f));
        var isRfd = String(f.finish || '').toUpperCase() === 'RFD';
        var base = tidyText(f.base_name !== undefined ? f.base_name : f.name);
        var r = numOf(f.reed_space_in);
        if (lab === t || lab === t.replace(/\s*\(RFD\)$/, '') + (isRfd ? ' (RFD)' : '') && /RFD/.test(t) === isRfd) exact.push(f);
        else if (base === t || tidyText(base + ' ' + String(Math.round(r === null ? 0 : r))) === t) named.push(f);
      });
      if (exact.length) return exact.length === 1 ? exact[0] : null;
      return named.length === 1 ? named[0] : null;
    }
    if (kind === 'yarn') {
      var k = yarnKey(text);
      hits = rows.filter(function (y) { return y && (tidyText(y.name) === t || yarnKey(y.name) === k); });
      return hits.length === 1 ? hits[0] : null;
    }
    if (kind === 'unit') {
      if (ALL_WORDS.test(String(text))) return { all: true };
      var bare = function (s) { return tidyText(s).replace(/[^A-Z0-9]/g, ''); };
      var tiers = [
        function (u) { return tidyText(u.name) === t; },
        function (u) { return bare(u.name) !== '' && bare(u.name) === bare(text); },
        function (u) {
          var name = tidyText(u.name);
          var nameNums = name.match(/\d+/g) || [];
          var ws = t.split(/[^A-Z0-9]+/).filter(String);
          if (!ws.length) return false;
          return ws.every(function (w) { return /^\d+$/.test(w) ? nameNums.indexOf(String(Number(w))) !== -1 || nameNums.indexOf(w) !== -1 : name.indexOf(w) !== -1; });
        }
      ];
      for (var i = 0; i < tiers.length; i++) {
        hits = rows.filter(function (u) { return u && u.name && tiers[i](u); });
        if (hits.length) return hits.length === 1 ? hits[0] : null;
      }
      return null;
    }
    return null;
  }

  // ---------- a what-if read as an edit (v19 end gate, 12 Dec) ----------
  // whatIfAsk(proposal, message) → null, or { type, fabric, field, value, width } when the AI read a short what-if
  // ("Poly Crepe 60 at ₹62", "… 650 RPM", "… VATAV 3%") as a plain-word edit of one fabric: one change, set to a plain
  // number, on a field a what-if question covers, and no word in the message that asks for a change. The app then asks
  // "Change it, or see what happens?" instead of opening the Changes card; nothing is written either way until Save.
  var WHATIF_FIELD = { price: ['F7', 'rate'], sale_rate: ['F7', 'rate'], loom_rpm: ['F9', 'rpm', '190'], loom_rpm_dp: ['F9', 'rpm', '280'],
    vatav: ['F10', 'vatav'], warp_shortage: ['F10', 'warp_shortage'], weft_shortage: ['F10', 'weft_shortage'],
    processing_charge: ['F10', 'processing_charge'], brokering: ['F10', 'brokering'], tpm_delta: ['F10', 'tpm_delta'], warp_job: ['F10', 'warp_job'] };
  var CHANGE_WORDS = /(^|[^a-z])(set|make|change|update|put|save|edit|correct|fix|increase|decrease|raise|lower|reduce|up|down|now|from|should|kar|karo|kardo|karna|badal|badlo|badla|rakh|rakho|rakhna|daal|daalo|dal|dalo|badha|badhao|ghata|ghatao|naya|new)(?![a-z])/i;
  var JOB_WORDS = /(^|[^a-z])(add|karwaya|karvaya|karwai|karvai|lagao|remove)(?![a-z])/i; // an outside warping charge: "add 32 per kg", "bahar se karwaya"
  var DIFF_VALUE = /(^|[\s(:=])[+−–-]\s*\d/;
  function whatIfAsk(p, message) {
    if (!p || typeof p !== 'object') return null;
    var changes = Array.isArray(p.changes) ? p.changes : [];
    if (p.action !== 'draft' || changes.length !== 1) return null;
    if ((p.rates && p.rates.length) || (p.fabrics && p.fabrics.length) || (p['delete'] && p['delete'].kind) || (p.yarn && p.yarn.name)) return null;
    var c = changes[0] || {};
    var map = WHATIF_FIELD[c.field];
    var item = String(c.item || '').replace(/\s+/g, ' ').trim();
    if (!map || !item || (c.how && c.how !== 'set') || (c.side && c.side !== '')) return null;
    // an outside warping charge is read with its unit ("30 per kg of warp")
    var wj = c.field === 'warp_job' ? readWarpJob(c.value) : null;
    var q = c.field === 'warp_job' ? (wj && wj.rate !== null && wj.basis !== 'other' ? { value: wj.rate, signed: false } : null) : readQty(c.value);
    if (!q || q.signed || !(q.value > 0 || (c.field === 'tpm_delta' && q.value === 0))) return null;
    // the fabric's own name may hold a change word ("New Silk 48"): it is taken out before looking
    var msg = String(message || '').replace(/\s+/g, ' ');
    var at = msg.toLowerCase().indexOf(item.toLowerCase());
    if (at !== -1) msg = msg.slice(0, at) + ' ' + msg.slice(at + item.length);
    if (wj && JOB_WORDS.test(msg)) return null;
    if (CHANGE_WORDS.test(msg) || DIFF_VALUE.test(msg) || /\bkar\s+do\b/i.test(msg)) return null;
    return { type: map[0], fabric: item, field: map[0] === 'F10' ? map[1] : '', value: String(c.value), width: map[2] || '' };
  }

  // ---------- a fabric's name as the message has it (1.48.1) ----------
  // nameAsWritten(proposal, message) → the proposal with each fabric's name put back as typed: a label left in front of it
  // ("Qlty - Soft 16kg") is taken off, and a number the AI dropped because it equals the reed space ("AB 64 64" read as
  // "AB 64", RS 64) is put back when the message has it right after the name. The resolver then takes one RS off, as always.
  var NAME_LABEL = /^(?:quality(?:\s+name)?|qlty|qly|sort)(?:\s*[:=|]\s*|\s+-\s*|-\s+)(?=\S)/i;
  function nameAsWritten(p, message) {
    if (!p || !Array.isArray(p.fabrics) || !p.fabrics.length) return p;
    var lines = String(message || '').split(/\n/).map(function (l) { return l.replace(/\s+/g, ' ').trim(); });
    p.fabrics.forEach(function (f) {
      var name = String(f.name || '').replace(NAME_LABEL, '');
      // the full stop or comma that ends the sentence is not part of the name ("Please add Moss. RS 64"); "P.C." keeps its dots
      if (/[a-z0-9)][.,;:]+$/i.test(name) && !/[.].*[.]$/.test(name)) name = name.replace(/[.,;:]+$/, '');
      var r = numOf(f.rs);
      if (name && r !== null) {
        var tail = String(Math.round(r)), low = name.toLowerCase();
        for (var i = 0; i < lines.length; i++) {
          var at = lines[i].toLowerCase().indexOf(low);
          if (at === -1 || (at > 0 && /[a-z0-9]/i.test(lines[i].charAt(at - 1)))) continue;
          var m = lines[i].slice(at + name.length).match(/^ (\d{2,3})(?=$|["\u2033\u201d]|\s*[:|,;]|\s+rs\b|\.(?:\s|$))/i);
          if (m && m[1] === tail) { name = lines[i].slice(at, at + name.length) + ' ' + tail; break; }
        }
      }
      f.name = name;
    });
    return p;
  }

  // ---------- a what-if on one yarn's rate read as a new fabric (1.48.1) ----------
  // yarnWhatIf(proposal, message) → the proposal, or question F8 when the whole message is "<fabric> with <yarn> at <rate>"
  // and the AI read it as a construction: one fabric, that one yarn, and no pick, ends, reed or weave. Nothing is written.
  function yarnWhatIf(p, message) {
    if (!p || p.action !== 'fabric' || p.fabrics.length !== 1) return p;
    var f = p.fabrics[0], lines = f.warp.concat(f.weft);
    if (lines.length !== 1 || f.pick || f.reed || f.weave || f.weight || f.warp.some(function (l) { return l.ends; })) return p;
    var m = String(message || '').replace(/\s+/g, ' ').trim().match(/^(.+?) (?:with|if) (.+?) (?:at|@|is|goes to) ((?:₹|rs\.?)? ?\d[\d,]*(?:\.\d+)?)(?: ?(?:\/|per) ?kg)? ?\??$/i);
    if (!m || !f.name || tidyText(m[1]).indexOf(tidyText(f.name)) !== 0 || yarnKey(m[2]) !== yarnKey(lines[0].yarn)) return p;
    return checkProposal({ action: 'question', question: { type: 'F8', fabrics: [m[1]], yarn: m[2], numbers: { rate: m[3] } } }).proposal;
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
    var acts = p.rates.length || p.changes.length || p['delete'].kind || p.yarn.name || ['delete_fabric', 'delete_yarn', 'rates', 'draft', 'restore', 'yarn', 'question'].indexOf(p.action) !== -1;
    if (!acts) return p;
    var out = {};
    for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) out[k] = p[k];
    out.rates = []; out.changes = []; out['delete'] = { kind: '', item: '' };
    out.yarn = {}; for (var y in p.yarn) if (Object.prototype.hasOwnProperty.call(p.yarn, y)) out.yarn[y] = '';
    if (p.fabrics.length) { out.action = 'fabric'; out.say = 'Only the construction was read; the rest of that message was left alone.'; }
    else { out.action = 'outside'; out.fabrics = []; out.say = CLAIM_SAY; }
    out.question = emptyQuestion();
    out.claimed = true;
    return out;
  }
  // guardPicture(proposal, hasImage) → a question asked with a picture becomes 'outside' with PICTURE_SAY (A9: a picture
  // never leads to a question).
  function guardPicture(p, hasImage) {
    if (!p || !hasImage || p.action !== 'question') return p;
    var out = {};
    for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) out[k] = p[k];
    out.action = 'outside';
    out.question = emptyQuestion();
    out.say = PICTURE_SAY;
    return out;
  }

  return { WARP_JOB_CHAT: WARP_JOB_CHAT, whatIfAsk: whatIfAsk, nameAsWritten: nameAsWritten, yarnWhatIf: yarnWhatIf, readWarpJob: readWarpJob, soundKey: soundKey, parseYarn: parseYarn, yarnKey: yarnKey, fabricKey: fabricKey, fabricKeyText: fabricKeyText, checkProposal: checkProposal, OUTSIDE_SAY: OUTSIDE_SAY, ACTIONS: ACTIONS, FIELDS: FIELDS, WEAVES: WEAVES, weaveOf: weaveOf, claimsAuthority: claimsAuthority, guardClaim: guardClaim, CLAIM_SAY: CLAIM_SAY,
    OUTSIDE_SAY_OLD: OUTSIDE_SAY_OLD, QUESTION_TYPES: QUESTION_TYPES, QUESTION_SLOTS: QUESTION_SLOTS, Q_ENUMS: Q_ENUMS, emptyQuestion: emptyQuestion, checkQuestion: checkQuestion,
    guardPicture: guardPicture, PICTURE_SAY: PICTURE_SAY, Q_SLOT_NAMES: Q_SLOT_NAMES, readQty: readQty, qtysIn: qtysIn, silentPick: silentPick, fabricLabelOf: fabricLabelOf };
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
export const QUESTION_TYPES = ChatKeys.QUESTION_TYPES;
export const QUESTION_SLOTS = ChatKeys.QUESTION_SLOTS;
export const Q_ENUMS = ChatKeys.Q_ENUMS;
export const emptyQuestion = ChatKeys.emptyQuestion;
export const checkQuestion = ChatKeys.checkQuestion;
export const guardPicture = ChatKeys.guardPicture;
export const PICTURE_SAY = ChatKeys.PICTURE_SAY;
export const OUTSIDE_SAY_OLD = ChatKeys.OUTSIDE_SAY_OLD;
export const readQty = ChatKeys.readQty;
export const Q_SLOT_NAMES = ChatKeys.Q_SLOT_NAMES;
export const qtysIn = ChatKeys.qtysIn;
export const silentPick = ChatKeys.silentPick;
export const whatIfAsk = ChatKeys.whatIfAsk;
export const readWarpJob = ChatKeys.readWarpJob;
export const nameAsWritten = ChatKeys.nameAsWritten;
export const yarnWhatIf = ChatKeys.yarnWhatIf;
export const WARP_JOB_CHAT = ChatKeys.WARP_JOB_CHAT;
