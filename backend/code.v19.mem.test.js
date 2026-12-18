// @vitest-environment node
// Backend v20: the v19 tests again, with the Sheets advanced service on, so every save runs in memory (MEM_) and is
// written with one batchUpdate.
globalThis.FM_SHEETS_API = true;
await import('./code.v19.test.js');
