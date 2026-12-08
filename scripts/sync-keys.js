// Copies the shared key functions (src/chat/keys.js, between /* KEYS-START */ and /* KEYS-END */) into backend/Code.gs
// between the same markers, so the app and the backend read names the same way (design B3).
// Run: node scripts/sync-keys.js    Check only: node scripts/sync-keys.js --check
import fs from 'node:fs';

const START = '/* KEYS-START */';
const END = '/* KEYS-END */';
const block = (text, file) => {
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a < 0 || b < 0 || b < a) throw new Error(`${file}: markers missing`);
  return text.slice(a + START.length, b);
};

const src = fs.readFileSync('src/chat/keys.js', 'utf8');
const gsPath = 'backend/Code.gs';
const gs = fs.readFileSync(gsPath, 'utf8');
const want = block(src, 'src/chat/keys.js');
const have = block(gs, gsPath);
if (process.argv.includes('--check')) {
  if (want !== have) {
    console.error('backend/Code.gs keys block differs from src/chat/keys.js. Run: node scripts/sync-keys.js');
    process.exit(1);
  }
  console.log('keys in step');
} else if (want !== have) {
  const a = gs.indexOf(START);
  const b = gs.indexOf(END);
  fs.writeFileSync(gsPath, gs.slice(0, a + START.length) + want + gs.slice(b));
  console.log('backend/Code.gs keys block updated');
} else console.log('keys already in step');
