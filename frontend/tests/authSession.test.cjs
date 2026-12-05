const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function setup(fetch) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '../services/api.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(compiled, { exports, fetch, Headers, AbortController, setTimeout, clearTimeout, console,
    require: name => name === 'react-native' ? { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } } : {} });
  return exports;
}

test('only a 401 for the current session expires authentication', async () => {
  let respond;
  const api = setup(() => new Promise(resolve => { respond = resolve; }));
  let failures = 0;
  api.setAuthFailureHandler(() => { failures++; });
  api.setAuthToken('old');
  const pending = api.fetchWithTimeout('https://example.test', { headers: { Authorization: 'Bearer old' } });
  api.setAuthToken('new');
  respond(new Response('', { status: 401 }));
  await pending;
  assert.equal(failures, 0);
  const current = api.fetchWithTimeout('https://example.test', { headers: { Authorization: 'Bearer new' } });
  respond(new Response('', { status: 401 }));
  await current;
  assert.equal(failures, 1);
});

test('service outages and unauthenticated login failures preserve the session', async () => {
  let status = 503;
  const api = setup(async () => new Response('', { status }));
  let failures = 0;
  api.setAuthFailureHandler(() => { failures++; });
  api.setAuthToken('valid');
  await api.fetchWithTimeout('https://example.test', { headers: { Authorization: 'Bearer valid' } });
  status = 401;
  await api.fetchWithTimeout('https://example.test/login', { method: 'POST' });
  assert.equal(failures, 0);
});
