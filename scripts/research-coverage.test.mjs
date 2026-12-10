import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet } from '../functions/api/research/coverage.js';

const expectedHeaders = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

test('coverage reports unconfigured storage without exposing internals', async () => {
  const response = await onRequestGet({ env: {} });
  assert.equal(response.status, 503);
  assert.deepEqual(Object.fromEntries(response.headers), expectedHeaders);
  const body = await response.json();
  assert.deepEqual(body, {
    status: 'unconfigured',
    message: 'Research storage is not bound.',
  });
});

test('coverage returns only aggregate rows from D1', async () => {
  const rows = [
    { sport: 'NBA', contests: 2, field_entries: 5, scored_entries: 5 },
    { sport: 'NFL', contests: 0, field_entries: 0, scored_entries: 0 },
  ];
  const calls = [];
  const response = await onRequestGet({ env: { RESEARCH_DB: {
    prepare(sql) {
      calls.push(sql);
      return { all: async () => ({ results: rows }) };
    },
  } } });
  assert.equal(response.status, 200);
  assert.deepEqual(Object.fromEntries(response.headers), expectedHeaders);
  assert.deepEqual(await response.json(), { status: 'ok', kind: 'historical-descriptive', sports: rows });
  assert.deepEqual(calls, ['SELECT sport, contests, field_entries, scored_entries FROM research_coverage ORDER BY sport']);
});

test('coverage database errors return a generic response and do not leak error details', async () => {
  const response = await onRequestGet({ env: { RESEARCH_DB: {
    prepare() { throw new Error('sensitive D1 query detail'); },
  } } });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.deepEqual(body, {
    status: 'unavailable',
    message: 'Research coverage could not be loaded.',
  });
  assert.equal(JSON.stringify(body).includes('sensitive D1 query detail'), false);
});
