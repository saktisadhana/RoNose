import assert from 'node:assert/strict';
import test from 'node:test';
import { clearKept, dropRun, mergeKept, readKept, withReadCache, writeKept } from '../src/firebaseBackend.mjs';

// A fake acquisition that counts each Firestore-bound call.
function fake() {
  const calls = {};
  const hit = name => { calls[name] = (calls[name] ?? 0) + 1; };
  const api = {
    async listRuns() { hit('listRuns'); return [{ id: 'a' }]; },
    async listNotes() { hit('listNotes'); return { a: { label: 'Segar' } }; },
    async listSamples() { hit('listSamples'); return []; },
    async listFeatures() { hit('listFeatures'); return {}; },
    async countRun() { hit('countRun'); return { sampling: 60, purge: 0 }; },
    async runStatus() { hit('runStatus'); return 'Segar'; },
    async reserveRun() {}, async deleteRun() {}, async saveFeature() {}, async initSeries() {}, async changeSeries() {},
    async saveNote() {}, async saveLabel(runId, label) { return { label, invalid: false, note: '' }; },
  };
  return { api: withReadCache(api), calls };
}

test('lists are read once, then served from memory until a write or a forced reload', async () => {
  const { api, calls } = fake();
  await Promise.all([api.listRuns(), api.listRuns()]);
  await api.listRuns();
  assert.equal(calls.listRuns, 1);
  await api.listRuns({ fresh: true });
  assert.equal(calls.listRuns, 2);
  await api.reserveRun('r', {});
  await api.listRuns();
  assert.equal(calls.listRuns, 3);
});

test('saving a label patches the notes list instead of reading it again', async () => {
  const { api, calls } = fake();
  await api.listNotes();
  await api.saveLabel('b', 'Berjamur');
  assert.equal((await api.listNotes()).b.label, 'Berjamur');
  assert.equal((await api.listNotes()).a.label, 'Segar');
  await api.saveNote('a', { label: 'Waspada', note: 'x', invalid: true });
  const notes = await api.listNotes();
  assert.equal(notes.a.label, 'Waspada');
  assert.equal(notes.a.invalid, true);
  assert.equal(calls.listNotes, 1);
});

test('a list loaded before a write finished is not kept', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reads = 0;
  const api = withReadCache({
    async listRuns() { reads++; const result = reads === 1 ? ['old'] : ['new']; await (reads === 1 ? gate : null); return result; },
    async listNotes() { return {}; }, async listSamples() { return []; }, async listFeatures() { return {}; },
    async countRun() {}, async runStatus() {},
    async reserveRun() {}, async deleteRun() {}, async saveFeature() {}, async initSeries() {}, async changeSeries() {},
    async saveNote() {}, async saveLabel() { return {}; },
  });
  const slow = api.listRuns();
  await api.reserveRun('r', {});
  release();
  assert.deepEqual(await slow, ['old']);
  assert.deepEqual(await api.listRuns(), ['new']);
});

test('counts of finished runs and found device statuses are read once', async () => {
  const { api, calls } = fake();
  await api.countRun('a', true); await api.countRun('a', true);
  await api.countRun('b'); await api.countRun('b');
  assert.equal(calls.countRun, 3);
  await api.runStatus({ id: 'a' }); await api.runStatus({ id: 'a' });
  assert.equal(calls.runStatus, 1);
  await api.deleteRun('a');
  await api.countRun('a', true);
  assert.equal(calls.countRun, 4);
});

const entry = (id, time, runId = 'r1') => [id, { time, runId }];
const memory = () => { const data = new Map(); return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) }; };

test('kept rows plus newer ones are merged without duplicates, oldest dropped past the limit', () => {
  const kept = [entry('a', '2026-01-01T00:00:01.000Z'), entry('b', '2026-01-01T00:00:02.000Z')];
  const merged = mergeKept(kept, [entry('c', '2026-01-01T00:00:03.000Z'), entry('b', '2026-01-01T00:00:02.000Z')], 3);
  assert.deepEqual(merged.entries.map(([id]) => id), ['a', 'b', 'c']);
  assert.equal(merged.capped, true);
  assert.deepEqual(mergeKept(kept, [], 5).entries.map(([id]) => id), ['a', 'b']);
  assert.equal(mergeKept(kept, [], 5).capped, false);
});

test('a full page of newer rows stands alone because it may hide a gap', () => {
  const kept = [entry('old', '2026-01-01T00:00:00.000Z')];
  const page = [entry('x', '2026-01-01T01:00:00.000Z'), entry('y', '2026-01-01T01:00:01.000Z')];
  assert.deepEqual(mergeKept(kept, page, 2).entries.map(([id]) => id), ['x', 'y']);
});

test('kept rows expire, belong to one range, and survive a full or broken store', () => {
  const store = memory();
  writeKept(store, 'u', '1', [entry('a', '2026-01-01T00:00:00.000Z')], 1_000);
  assert.equal(readKept(store, 'u', '1', 1_000 + 29 * 60_000).length, 1);
  assert.equal(readKept(store, 'u', '1', 1_000 + 31 * 60_000).length, 0);
  assert.equal(readKept(store, 'u', '6', 2_000).length, 0);
  assert.equal(readKept(store, 'u', '0.05', 2_000).length, 1);
  assert.equal(readKept(store, 'other', '1', 2_000).length, 0);
  assert.deepEqual(readKept(undefined, 'u', '1'), []);
  assert.doesNotThrow(() => writeKept({ setItem() { throw Error('quota'); }, removeItem() { throw Error('x'); } }, 'u', '1', []));
});

test('dropping a deleted run removes only its rows from the stored copy', () => {
  const store = memory();
  writeKept(store, 'u', '1', [entry('a', '2026-01-01T00:00:00.000Z', 'keep'), entry('b', '2026-01-01T00:00:01.000Z', 'gone')], Date.now());
  dropRun(store, 'u', 'gone');
  assert.deepEqual(readKept(store, 'u', '1').map(([id]) => id), ['a']);
});

test('sign-out or an account change clears the kept rows of other accounts', () => {
  const data = new Map();
  const store = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  Object.defineProperty(store, 'length', { get: () => data.size });
  const real = new Proxy(store, { ownKeys: () => [...data.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
  writeKept(real, 'a', '1', [entry('x', '2026-01-01T00:00:00.000Z')]);
  writeKept(real, 'b', '1', [entry('y', '2026-01-01T00:00:00.000Z')]);
  clearKept(real, 'b');
  assert.equal(readKept(real, 'a', '1').length, 0);
  assert.equal(readKept(real, 'b', '1').length, 1);
  clearKept(real, null);
  assert.equal(readKept(real, 'b', '1').length, 0);
});
