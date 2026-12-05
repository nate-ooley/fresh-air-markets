const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { NextRequest } = require('next/server');
const request = (query = '') => new NextRequest('https://example.test/api/admin/applications' + query);
const page = (applications) => ({ applications, page: 1, pageSize: 50, total: applications.length, marketTotal: applications.length, counts: {} });

const fixture = {
  id: '11111111-1111-4111-8111-111111111111',
  sourceEventId: 'application:qa:current',
  reviewState: 'needs_review',
  reviewRevision: 0,
  hasOpportunity: true,
  identitySnapshot: {
    vendorName: 'QA Vendor',
    businessName: 'QA Booth',
    email: 'nate@autocraftstudios.com',
    applicantType: 'Vendor',
    dates: ['2027-05-29'],
    fullSeason: false,
    requiresFinalDateConfirmation: false,
    category: 'Produce',
    details: 'QA only',
  },
};

function loadRoute({ authenticated = true, list } = {}) {
  const filename = path.resolve(__dirname, '../src/app/api/admin/applications/route.ts');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  mod.require = (id) => {
    if (id === '@/lib/auth') return { getSessionAccountId: async () => authenticated ? 'qa-market' : null };
    if (id === '@/lib/application-review-pg') return { searchApplicationReviews: list || (async () => page([fixture])) };
    if (id === '@/lib/application-list-view') return require('../.test-build/application-list-view.js');
    return require(id);
  };
  mod._compile(compiled, filename);
  return mod.exports;
}

test('application review list requires a session before reading any market data', async () => {
  let calls = 0;
  const route = loadRoute({ authenticated: false, list: async () => { calls++; throw new Error('must not run'); } });
  const response = await route.GET(request());
  assert.equal(response.status, 401);
  assert.equal(calls, 0);
});

test('application review list binds its read to the signed-in market and a bounded limit', async () => {
  let input;
  const route = loadRoute({ list: async (...args) => { input = args; return page([fixture]); } });
  const response = await route.GET(request('?marketId=untrusted&q=QA+Ven&status=needs_review&sort=name&page=2'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(input, ['qa-market', {query: 'QA Ven', status: 'needs_review', sort: 'name', page: 2, pageSize: 50}]);
  assert.deepEqual(await response.json(), page([fixture]));
});

test('application review list returns an empty scoped result and hides storage failures', async () => {
  const empty = await loadRoute({ list: async () => page([]) }).GET(request());
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), page([]));

  const failed = await loadRoute({ list: async () => { throw new Error('private database detail'); } }).GET(request());
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: 'Application reviews are unavailable.' });
});

test('invalid filter values do not read any application data', async () => {
  let calls = 0;
  const route = loadRoute({list: async () => { calls++; return page([]); }});
  assert.equal((await route.GET(request('?status=bad'))).status, 400);
  assert.equal((await route.GET(request('?sort=constructor'))).status, 400);
  assert.equal(calls, 0);
});
