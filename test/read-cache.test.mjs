import assert from 'node:assert/strict';
import test from 'node:test';
import { withReadCache } from '../src/firebaseBackend.mjs';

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
