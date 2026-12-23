// Chatbot questions (1.44.0, build spec 12 Dec, sections 2.6 and 5.3): the 86 question types, their titles and flags,
// and the fixed replies for questions the app does not answer. Plain data; nothing here reads or writes the master.
import { OUTSIDE_SAY_OLD as OLD, PICTURE_SAY as PIC, QUESTION_TYPES, WARP_JOB_CHAT } from '../keys.js';

export const OUTSIDE_SAY_OLD = OLD;
export const PICTURE_SAY = PIC;
export const MIXED_SAY = 'Send the question and the change as two messages.';
export const OFF_MENU_SAY = "I can't answer that yet.";
// shown by the app for the AI's "outside" when questions are on (backend v19); plainer than the form's own OUTSIDE_SAY
export const OUTSIDE_PLAIN = "That isn't something the app holds. I can add, edit or delete fabrics and yarns, and answer questions about them.";
// a greeting gets a greeting and an example, not the outside reply
export const GREETING_RE = /^\s*(hi+|hello+|hey+|hii+|helo|namaste|namaskar|good (morning|afternoon|evening)|kem cho|ram ram|jai shree krishna)\b[\s!.,]*(there|ji|bhai|sir)?[\s!.,]*$/i;
export const GREETING_SAY = 'Hello. I can add, edit or delete fabrics and yarns, and answer questions about them. Try "realisation of Poly Crepe 60".';
export const GREETING_SAY_OLD = 'Hello. I can add, edit or delete fabrics and yarns. Type a construction, or "make Poly Crepe 60 pick 74".';
// backend older than v19 (section 2.6): the old words plus an update note
export const OLD_BACKEND_SAY = 'I can only add, edit or delete fabrics and yarns. Questions need the script in your Google Sheet updated.';
export const BASIC_SAY = 'The basic reader reads constructions only. Questions need the assistant.';
export const OFFLINE_SAY = 'This needs a connection to the Sheet. Try again when the signal is back.';
export const BROKEN_SAY = 'Chat had a problem working this out. The rest of the app is not affected.';
export const OWNER_SAY = 'Only the owner can see Recently deleted.';

// The left-out replies, by the AI's `outside` reason (section 2.6). link: a screen the reply may point to.
export const LEFT_OUT = {
  not_in_app: 'That is not in this app\'s data. Orders, stock, dispatch, payments and buyers are kept elsewhere.',
  other_app: 'That is kept in another app or sheet, not in Fabric Master.',
  cost_build: 'The app keeps each unit\'s cost per pick, not how it is made up.',
  judgement: 'That needs judgement, not a fixed sum. Ask for the facts: what moved since a date, or what a yarn rate does.',
  forecast: 'The app has no forecasts of rates, demand or prices.',
  market: 'Market and competitor prices are not in the app.',
  optimise: 'The app cannot work out a best plan. The Planner shows any plan you enter.',
  free_calc: 'I answer from the app\'s data only, not other sums.',
  people_settings: 'People, keys, access and settings are not shown in chat.',
  hidden: 'Deleted rows, test data and photos are not shown in chat.',
};
export const LEFT_OUT_LINK = { cost_build: { label: 'Open Units', to: '/units' }, optimise: { label: 'Open the Planner', to: '/planner' } };

// [id, title, money (₹ type), group]
const LIST = [
  ['F1', 'Realisation', 1], ['F2', 'Profit at a unit', 1], ['F3', 'Sale rate now', 1], ['F4', 'Sale rate history', 1],
  ['F5', 'Realisation at a past sale rate', 1], ['F6', 'Realisation on past yarn rates', 1], ['F7', 'What-if sale rate', 1],
  ['F8', 'What-if yarn rate', 1], ['F9', 'What-if loom RPM', 1], ['F10', 'What-if on a costing field', 1],
  ['F11', 'Break-even and target sale rate', 1], ['F12', 'Raw material cost', 1], ['F13', 'RFD cost breakdown', 1],
  ['F14', 'Yarn rates used', 1], ['F15', 'Construction', 0], ['F16', 'Weight and GSM', 0], ['F17', 'Daily production per loom', 0],
  ['F18', 'Loom realisation', 1], ['F19', 'Yarn consumption', 0], ['F20', 'TFO per side', 0], ['F21', 'Spindle requirement', 0],
  ['F22', 'Spindle profitability', 1], ['F23', 'Looms it fits', 0], ['F24', 'Beam length', 0], ['F25', 'Units it is on', 0],
  ['F26', 'Missing data', 0], ['F27', 'Greige vs RFD', 1], ...(WARP_JOB_CHAT ? [['F28', 'Outside warping', 1]] : []),
  ['O1', 'Yarn for an order', 0], ['O2', 'Time and looms for an order', 0], ['O3', 'Metres from a yarn quantity', 0],
  ['O4', 'TFO for an order', 0], ['O5', 'Value of an order', 1],
  ['C1', 'Fabrics side by side', 1], ['C2', 'Spindles side by side', 1], ['C3', 'Top or bottom fabrics', 1], ['C4', 'Fabrics losing money', 1],
  ['C5', 'Moved most since a date', 1], ['C6', 'Effect of a yarn rate on all fabrics', 1], ['C7', 'Yarns that matter most in a plan', 1],
  ['L1', 'Fabrics using a yarn', 0], ['L2', 'Fabrics by property', 0], ['L3', 'Fabrics by construction', 0], ['L4', 'Fabrics on a reed', 0],
  ['L5', 'Find by code or note', 0], ['L6', 'Fabrics missing a field', 0], ['L7', 'Old sale rates', 0], ['L8', 'Fabrics on old yarn rates', 1],
  ['L9', 'Fabrics not on any unit', 0], ['L10', 'Fabrics a loom group can run', 0], ['L11', 'Fabric count', 0],
  ['Y1', 'Yarn rate now', 1], ['Y2', 'Yarn rate history', 1], ['Y3', 'Yarn rate on a date', 1], ['Y4', 'Yarn rates changed', 1],
  ['Y5', 'Yarn rates to review', 0], ['Y6', 'Yarns with no rate or not used', 0], ['Y7', 'Yarn details', 0], ['Y8', 'TPM yarns of a base yarn', 1],
  ['Y9', 'TFO output of a TPM yarn', 0], ['Y10', 'Yarns of a count', 0],
  ['U1', 'Unit settings', 1], ['U2', 'Looms', 0], ['U3', 'TFO types and capacity', 0], ['U4', 'TFO speed', 0], ['U5', 'Missing TFO speeds', 0],
  ['U6', 'Reed stock', 0], ['U7', 'Reed use vs stock', 0],
  ['P1', 'Saved plans', 0], ['P2', 'Plan totals', 1], ['P3', 'Plan TPM balance', 0], ['P4', 'Plan production and consumption', 0],
  ['P5', 'Two plans compared', 1], ['P6', 'All units', 1], ['P7', 'Plan settings off master', 0], ['P8', 'Plans using a fabric', 0],
  ['P9', 'Old rates in a plan', 0],
  ['H1', 'Who changed it', 0], ['H2', 'Changes', 0], ['H3', 'When it was added', 0], ['H4', 'Recently deleted', 0],
  ['H5', 'Look-alikes and duplicates', 0], ['H6', 'Master data health', 0],
  ['A1', 'Where is it', 0], ['A2', 'What it means', 0], ['A3', "What's new", 0], ['A4', 'Is the data up to date', 0],
];

// Slots a type cannot be answered without (checked by slots.js before the builder runs). 'fabric' = at least one fabric.
// Alternatives ("date or rate") are checked by the builders.
const REQUIRED = {
  F6: ['fabric', 'date'], F7: ['fabric', 'rate'], F8: ['fabric', 'yarn'], F9: ['fabric', 'rpm'], F10: ['fabric', 'field', 'value'],
  O1: ['fabric', 'metres'], O2: ['fabric', 'metres'], O3: ['fabric', 'yarn', 'kg'], O4: ['fabric', 'metres_per_day'], O5: ['fabric', 'metres'],
  C1: ['fabric'], C2: ['fabric'], C5: ['date'], C6: ['yarn'],
  L1: ['yarn'], L3: ['ranges'], L4: ['reed'], L5: ['words'], L6: ['field'], L7: ['days'],
  Y1: ['yarn'], Y2: ['yarn'], Y3: ['yarn', 'date'], Y7: ['yarn'], Y8: ['yarn'], Y9: ['yarn'], Y10: ['words'],
  U1: ['unit'], U4: ['yarn'], U6: ['unit'], P8: ['fabric'], A1: ['words'], A2: ['words'],
};
for (let i = 1; i <= 28; i++) if (!REQUIRED[`F${i}`]) REQUIRED[`F${i}`] = ['fabric'];

// What to say when a required slot is missing (section 4.4). Examples use the demo master's names only.
const ASK = {
  rate: 'Which sale rate? Ask again with the rate, like "Poly Crepe 60 at ₹48".',
  rpm: 'Which loom RPM? Ask again with the RPM, like "Poly Crepe 60 at 650 RPM".',
  field: WARP_JOB_CHAT ? 'Which field? Ask again with it, like "at 12% shortage", "at 3% VATAV" or "at ₹30/kg outside warping".' : 'Which field? Ask again with it, like "at 12% shortage" or "at 3% VATAV".',
  value: 'Which value? Ask again with the number, like "at 12% shortage".',
  metres: 'How many metres? Ask again with the metres, like "50,000 m of Poly Crepe 60".',
  metres_per_day: 'How many metres a day? Ask again with them, like "5,000 m a day of Poly Crepe 60".',
  kg: 'How many kg? Ask again with the kg, like "2,000 kg of 75D Polyester FDY".',
  date: 'Which date? Ask again with a date like 1 Oct.',
  ranges: 'Which range? Ask again with it, like "pick between 60 and 70" or "RS 60".',
  reed: 'Which reed? Ask again with the reed count, like "reed 96".',
  words: 'Ask again with the words to look for.',
  days: 'How many days? Ask again with them, like "sale rates older than 60 days".',
  unit: 'Which unit?',
};

export const ORDER = LIST.map((x) => x[0]);
export const TITLE = Object.fromEntries(LIST.map(([id, title]) => [id, title]));
const groupOf = (id) => ({ F: 'fabric', O: 'order', C: 'compare', L: 'list', Y: 'yarn', U: 'unit', P: 'plan', H: 'history', A: 'help' })[id[0]];

export const QTYPES = Object.fromEntries(LIST.map(([id, title, money]) => [id, {
  id,
  title,
  group: groupOf(id),
  money: !!money,
  owner: id === 'H4',
  needs: id === 'H1' || id === 'H2' || id === 'H3' ? ['log'] : id === 'H4' ? ['deleted'] : [],
  required: REQUIRED[id] || [],
  askMissing: Object.fromEntries((REQUIRED[id] || []).filter((k) => ASK[k]).map((k) => [k, ASK[k]])),
}]));

// The ids agree with the AI form's list (keys.js); a test checks it.
export const SAME_AS_KEYS = () => ORDER.length === QUESTION_TYPES.length && ORDER.every((id, i) => QUESTION_TYPES[i] === id);
