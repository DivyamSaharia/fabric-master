// @vitest-environment node
// Backend v21: the v21 tests again, with the Sheets advanced service on, so every save runs in memory (MEM_) and is
// written with one batchUpdate.
globalThis.FM_SHEETS_API = true;
await import('./code.v21.test.js');
