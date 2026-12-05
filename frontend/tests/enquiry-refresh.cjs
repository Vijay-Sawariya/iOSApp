const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(require('node:path').join(__dirname, '../services/enquiryRefresh.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, { exports: exportsObject, setTimeout: callback => setTimeout(callback, 0) });
const { fetchEnquiriesWithRetry } = exportsObject;

test('temporary failure recovers without returning the failed page', async () => {
  let calls = 0;
  const result = await fetchEnquiriesWithRetry(async () => ({ status: ++calls < 3 ? 503 : 200 }), () => true);
  assert.equal(result.status, 200);
  assert.equal(calls, 3);
});
test('persistent failure stops after three attempts', async () => {
  let calls = 0;
  const result = await fetchEnquiriesWithRetry(async () => { calls++; return { status: 503 }; }, () => true);
  assert.equal(result.status, 503);
  assert.equal(calls, 3);
});
test('authentication, access and validation failures are never retried', async () => {
  for (const status of [200, 401, 403, 422, 500]) {
    let calls = 0;
    await fetchEnquiriesWithRetry(async () => { calls++; return { status }; }, () => true);
    assert.equal(calls, 1);
  }
});
test('switching accounts during backoff prevents another request', async () => {
  let current = true, calls = 0;
  await fetchEnquiriesWithRetry(async () => {
    calls++;
    setTimeout(() => { current = false; }, 0);
    return { status: 503 };
  }, () => current);
  assert.equal(calls, 1);
});
