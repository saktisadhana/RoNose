import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';

const emulator = process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080';
const projectId = 'demo-ronose';
let env;
const owner = `alice-${randomUUID()}`;
const path = (db, uid = owner, id = 'sample') => doc(db, 'users', uid, 'readings', id);
const data = extra => ({ time: Timestamp.now(), storedAt: serverTimestamp(), device: 'ronose-usb', status: 'Waspada',
  unit: 'mV', phase: 'SAMPLING', session: 1, condition: 'Roti hari ke-7', trial: 1, elapsed: 0,
  mq2: 0, mq3: 613, mq4: 100, mq5: 120, mq8: 180, mq9: 210,
  sampleId: 'H701', breadType: 'Roti tawar', storageDays: 6.5, ...extra });

before(async () => {
  if (emulator) env = await initializeTestEnvironment({ projectId, firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
after(async () => { await env?.cleanup(); });

test('reads and writes are limited to the owner and reads are bounded', { skip: !emulator }, async () => {
  const alice = env.authenticatedContext(owner).firestore();
  const bob = env.authenticatedContext('bob').firestore();
  const guest = env.unauthenticatedContext().firestore();
  const readings = db => collection(db, 'users', owner, 'readings');
  const view = db => query(readings(db), orderBy('time', 'desc'), limit(5000));
  await assertSucceeds(setDoc(path(alice), data()));
  await assertSucceeds(getDoc(path(alice)));
  await assertSucceeds(getDocs(view(alice)));
  await assertFails(getDocs(readings(alice)));
  await assertFails(getDocs(view(guest)));
  await assertFails(getDoc(path(bob)));
  await assertFails(setDoc(path(bob, owner, 'spoof'), data()));
  await assertFails(setDoc(path(guest, owner, 'spoof'), data()));
  await assertFails(setDoc(doc(alice, 'users', owner), { admin: true }));
  await assertFails(updateDoc(path(alice), { time: Timestamp.now() }));
  await assertFails(deleteDoc(path(alice)));
});

test('malformed observations and injected fields are rejected', { skip: !emulator }, async () => {
  const alice = env.authenticatedContext(owner).firestore();
  const invalid = [
    { mq2: -2 }, { mq3: 1.5 }, { mq4: 6145 }, { condition: 'Roti hari ke-8' }, { elapsed: 60 }, { elapsed: 119, phase: 'SAMPLING' },
    { sampleId: '=A1' }, { breadType: '@SUM(1)' }, { breadType: 'A'.repeat(61) }, { storageDays: -1 }, { trial: '1' },
    { time: '2026-12-07' }, { time: Timestamp.fromMillis(Date.now()+3_600_000) }, { time: Timestamp.fromMillis(Date.now()-25*3_600_000) }, { storedAt: Timestamp.fromMillis(0) },
    { status: 'Aman' }, { role: 'admin' }, { ownerId: 'bob' }, { unit:'ppm' }
  ];
  for (const [index, fields] of invalid.entries()) await assertFails(setDoc(path(alice, owner, `invalid${index}`), data(fields)));
  const missing = data();
  delete missing.mq5;
  await assertFails(setDoc(path(alice, owner, 'missing'), missing));
  await assertSucceeds(setDoc(path(alice, owner, 'control'), data({ condition:'Udara bersih (kontrol)', breadType:null, storageDays:null })));
});

test('acquisition reservations serialize per account; linked frames are immutable and match their run', { skip: !emulator }, async () => {
  const { firestoreAcquisition } = await import('../src/firebaseBackend.mjs');
  const uid = `collector-${randomUUID()}`;
  const db = env.authenticatedContext(uid).firestore();
  const second = env.authenticatedContext(uid).firestore();
  const outsider = env.authenticatedContext('other').firestore();
  const first = firestoreAcquisition(db, uid);
  const next = firestoreAcquisition(second, uid);
  const series = doc(db, 'users', uid, 'sampleSeries', 'default');
  await assertSucceeds(setDoc(path(db, uid, 'historic'), data({ sampleId: 'A501' })));
  await assert.rejects(first.initSeries('A', 500), /sudah digunakan/);
  await first.initSeries('H', 201);
  await assertFails(updateDoc(series, { next: 202 }));
  await assertFails(setDoc(doc(db, 'users', uid, 'samples', 'H201'), { breadType: 'Roti tawar', createdAt: serverTimestamp() }));
  const draft = { sampleId: '', condition:'Roti hari ke-7', storageDays:6.5, trial:1, breadType:'Roti tawar' };
  const runId = randomUUID(), otherRun = randomUUID();
  const allocated = await Promise.all([first.reserveRun(runId, draft), next.reserveRun(otherRun, draft)]);
  assert.deepEqual(allocated.map(r => r.sampleId).sort(), ['H201', 'H202']);
  assert.equal((await first.reserveRun(runId, draft)).sampleId, allocated[0].sampleId);
  const sampleId = allocated[0].sampleId;
  const followUp = await first.reserveRun(randomUUID(), { ...draft, sampleId, condition:'Roti hari ke-3', trial:2 });
  assert.deepEqual([followUp.sampleId, followUp.condition, followUp.trial], [sampleId, 'Roti hari ke-3', 2]);
  const control = await first.reserveRun(randomUUID(), { ...draft, condition:'Udara bersih (kontrol)' });
  assert.equal(control.sampleId, null);
  await assertFails(setDoc(doc(db, 'users', uid, 'runs', randomUUID()), { ...allocated[0], sampleId:'H999', createdAt:serverTimestamp() }));
  await assertFails(setDoc(path(db, uid, 'wrong-key'), data({ sampleId, runId })));
  await assertFails(setDoc(path(db, uid, `${runId}_0`), data({ sampleId, runId, trial:2 })));
  await assertFails(setDoc(path(db, uid, `${runId}_0`), data({ sampleId, runId, storageDays:8 })));
  const frame = data({ sampleId, runId });
  await assertSucceeds(setDoc(path(db, uid, `${runId}_0`), frame));
  await assertFails(setDoc(path(db, uid, `${runId}_0`), frame));
  assert.deepEqual(await first.countRun(runId), { sampling: 1, purge: 0 });
  assert.equal((await first.runReadings(runId))[0].mq2, 0);
  await assertSucceeds(setDoc(path(db, uid, 'legacy-same-id'), data({ sampleId })));
  assert.equal((await first.sampleReadings(sampleId)).rows.length, 1);
  assert.equal((await first.listRuns()).length, 4);
  assert.equal((await first.listSamples()).length, 2);
  for (const [kind, id] of [['sampleSeries', 'default'], ['samples', sampleId], ['runs', runId], ['readings', `${runId}_0`]]) {
    const target = doc(outsider, 'users', uid, kind, id);
    await assertFails(getDoc(target));
    await assertFails(setDoc(target, {}));
    await assertFails(getDocs(query(collection(outsider, 'users', uid, kind), limit(1))));
  }
  await assertFails(deleteDoc(doc(outsider, 'users', uid, 'runs', runId)));
  await assertFails(deleteDoc(doc(outsider, 'users', uid, 'readings', `${runId}_0`)));
  await assertFails(deleteDoc(path(db, uid, 'legacy-same-id')));
  await first.deleteRun(runId);
  assert.deepEqual(await first.countRun(runId), { sampling: 0, purge: 0 });
  assert.equal((await first.listRuns()).length, 3);
  assert.equal((await first.listSamples()).length, 2);
  await assertFails(setDoc(path(db, uid, `${runId}_1`), data({ sampleId, runId })));
});

test('the series can switch prefix without reusing an ID', { skip: !emulator }, async () => {
  const { firestoreAcquisition } = await import('../src/firebaseBackend.mjs');
  const uid = `prefix-${randomUUID()}`;
  const db = env.authenticatedContext(uid).firestore();
  const acq = firestoreAcquisition(db, uid);
  const series = doc(db, 'users', uid, 'sampleSeries', 'default');
  await acq.initSeries('H', 1);
  const draft = { sampleId: '', condition: 'Roti hari ke-1', storageDays: 1, trial: 1, breadType: 'Roti tawar' };
  assert.equal((await acq.reserveRun(randomUUID(), draft)).sampleId, 'H1');
  await assertSucceeds(setDoc(path(db, uid, 'legacy-k'), data({ sampleId: 'K3' })));
  assert.equal(await acq.usedNumber('K'), 3);
  await assert.rejects(acq.changeSeries('K', 2), /K3 sudah pernah dipakai/);
  await assert.rejects(acq.changeSeries('H', 5), /sedang dipakai/);
  assert.deepEqual(await acq.changeSeries('K', 4), { prefix: 'K', next: 4 });
  assert.equal((await acq.reserveRun(randomUUID(), draft)).sampleId, 'K4');
  await assertFails(updateDoc(series, { next: 9 }));
  await assertFails(setDoc(series, { prefix: 'H', next: 1 }));
  assert.equal(await acq.usedNumber('H'), 1);
  await acq.changeSeries('H', 2);
  assert.equal((await acq.reserveRun(randomUUID(), draft)).sampleId, 'H2');
});

test('timing follows each run; workbench documents are owner-only and validated', { skip: !emulator }, async () => {
  const { firestoreAcquisition } = await import('../src/firebaseBackend.mjs');
  const uid = `bench-${randomUUID()}`;
  const db = env.authenticatedContext(uid).firestore();
  const outsider = env.authenticatedContext('other').firestore();
  const acq = firestoreAcquisition(db, uid);
  const control = { sampleId: '', condition: 'Udara bersih (kontrol)', trial: 1 };
  const frame = (runId, elapsed, phase) => setDoc(path(db, uid, `${runId}_${elapsed}`),
    data({ runId, elapsed, phase, condition: 'Udara bersih (kontrol)', sampleId: null, breadType: null, storageDays: null }));
  const long = randomUUID();
  await acq.reserveRun(long, { ...control, samplingSeconds: 120 });
  await assertSucceeds(frame(long, 100, 'SAMPLING'));
  await assertSucceeds(frame(long, 300, 'PURGE'));
  await assertFails(frame(long, 130, 'SAMPLING'));
  await assertFails(frame(long, 420, 'PURGE'));
  const explore = randomUUID();
  await acq.reserveRun(explore, { ...control, mode: 'eksplorasi' });
  await assertSucceeds(frame(explore, 5000, 'SAMPLING'));
  const audited = randomUUID();
  const baseMv = { mq2: 210, mq3: 325, mq4: 415, mq5: 505, mq8: 620, mq9: 615 };
  await acq.reserveRun(audited, { ...control, baseline: baseMv, fwBuild: 'v5-freshmax-1' });
  await assertFails(setDoc(doc(db, 'users', uid, 'runs', randomUUID()), { ...control, sampleId: null, breadType: null, storageDays: null, baseline: { mq2: 210 }, createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db, 'users', uid, 'runs', randomUUID()), { ...control, sampleId: null, breadType: null, storageDays: null, fwBuild: 'bad space', createdAt: serverTimestamp() }));
  await assert.rejects(acq.reserveRun(randomUUID(), { ...control, samplingSeconds: 5 }), /durasi sampling/);
  await assertFails(setDoc(doc(db, 'users', uid, 'runs', randomUUID()), { ...control, sampleId: null, breadType: null, storageDays: null, samplingSeconds: 900, createdAt: serverTimestamp() }));
  assert.deepEqual((await acq.listRuns()).map(run => run.samplingSeconds).sort(), [120, 60, 60]);

  const settings = doc(db, 'users', uid, 'settings', 'app');
  const good = { theme: 'dark', motion: 'off', csvSeparator: ';', controlEvery: 10, operatorSound: false, defaultRange: '1', breadType: 'Roti tawar', updatedAt: serverTimestamp() };
  await assertSucceeds(setDoc(settings, good));
  await assertFails(setDoc(settings, { ...good, theme: 'neon' }));
  await assertFails(setDoc(settings, { ...good, admin: true }));
  const full = { ...good, breadTypes: ['Roti tawar', 'Roti gandum'], usbMode: 'blynk', defaultSource: 'demo', defaultView: 'detail', notifyPurge: false, notifyDone: true, exportInvalid: true };
  await assertSucceeds(setDoc(settings, full));
  await assertFails(setDoc(settings, { ...full, usbMode: 'serial' }));
  await assertFails(setDoc(settings, { ...full, breadTypes: Array.from({ length: 13 }, (_, i) => `Roti ${i}`) }));
  await assertFails(setDoc(settings, { ...full, notifyDone: 'ya' }));
  await assertFails(setDoc(doc(db, 'users', uid, 'settings', 'other'), good));
  await assertFails(getDoc(doc(outsider, 'users', uid, 'settings', 'app')));

  await assertSucceeds(acq.saveNote(long, { label: 'Waspada', invalid: true, note: 'Tutup bocor' }));
  assert.equal((await acq.listNotes())[long].label, 'Waspada');
  await assertFails(setDoc(doc(db, 'users', uid, 'notes', randomUUID()), { label: null, invalid: false, note: '', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db, 'users', uid, 'notes', long), { label: 'Busuk', invalid: false, note: '', updatedAt: serverTimestamp() }));

  await assertSucceeds(acq.saveQueue([{ id: 'abcd1234', sampleId: 'H1', breadType: 'Roti tawar', storageDays: 1, condition: 'Roti hari ke-1', trial: 1 }]));
  await assertFails(setDoc(doc(db, 'users', uid, 'queue', 'current'), { items: Array(61).fill({}), updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(outsider, 'users', uid, 'queue', 'current'), { items: [], updatedAt: serverTimestamp() }));

  const jpeg = 'data:image/jpeg;base64,' + 'A'.repeat(100);
  await assertSucceeds(acq.addPhoto({ sampleId: 'H1', condition: 'Roti hari ke-1', data: jpeg }));
  assert.equal((await acq.listPhotos('H1')).length, 1);
  const photos = collection(db, 'users', uid, 'photos');
  await assertFails(setDoc(doc(photos, 'html'), { sampleId: 'H1', condition: 'Roti hari ke-1', data: 'data:text/html;base64,AAAA', createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(photos, 'big'), { sampleId: 'H1', condition: 'Roti hari ke-1', data: jpeg + 'A'.repeat(400000), createdAt: serverTimestamp() }));
  await assertFails(getDocs(query(collection(outsider, 'users', uid, 'photos'), limit(1))));

  const model = { version: 'day-zero-v1', sampleCount: 5, center: [1, 2, 3, 4, 5, 6], scale: [50, 50, 50, 50, 50, 50], cutoff: 1.4,
    runs: Array.from({ length: 5 }, (_, i) => ({ runId: `r${i}`, sampleId: `K${i}`, score: 1 })), candidates: ['r0', 'r1'], trigger: 'auto', previous: null };
  assert.equal(await acq.getModel(), null);
  await assertSucceeds(acq.saveModel(model));
  assert.equal((await acq.getModel()).cutoff, 1.4);
  const modelDoc = doc(db, 'users', uid, 'models', 'dayZero');
  await assertFails(setDoc(modelDoc, { ...model, sampleCount: 4, trainedAt: serverTimestamp() }));
  await assertFails(setDoc(modelDoc, { ...model, center: [1, 2], trainedAt: serverTimestamp() }));
  await assertFails(setDoc(modelDoc, { ...model, trigger: 'cron', trainedAt: serverTimestamp() }));
  await assertFails(setDoc(modelDoc, { ...model, admin: true, trainedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(db, 'users', uid, 'models', 'other'), { ...model, trainedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(outsider, 'users', uid, 'models', 'dayZero')));
  await assertFails(deleteDoc(doc(outsider, 'users', uid, 'models', 'dayZero')));
  await assertSucceeds(acq.clearModel());
  assert.equal(await acq.getModel(), null);

  const sup = { version: 'supervised-v1', classes: ['Segar', 'Berjamur'], sampleCount: 3, runCount: 6,
    mean: [0, 0, 0, 0, 0, 0], std: [50, 50, 50, 50, 50, 50], weights: Array(12).fill(0.1), bias: [0, 0],
    eval: { total: 6, modelCorrect: 6, firmwareCorrect: 4 },
    runs: Array.from({ length: 6 }, (_, i) => ({ runId: `sr${i}`, sampleId: `K${(i % 3) + 1}`, label: i < 3 ? 'Segar' : 'Berjamur' })),
    candidates: ['sr0', 'sr1'], trigger: 'auto', previous: null };
  assert.equal(await acq.getSupervisedModel(), null);
  await assertSucceeds(acq.saveSupervisedModel(sup));
  assert.deepEqual((await acq.getSupervisedModel()).classes, ['Segar', 'Berjamur']);
  const supDoc = doc(db, 'users', uid, 'models', 'supervised');
  await assertFails(setDoc(supDoc, { ...sup, weights: [1, 2], trainedAt: serverTimestamp() }));
  await assertFails(setDoc(supDoc, { ...sup, classes: ['Segar'], trainedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(outsider, 'users', uid, 'models', 'supervised')));
  await assertFails(deleteDoc(doc(outsider, 'users', uid, 'models', 'supervised')));
  await assertSucceeds(acq.clearSupervisedModel());
  assert.equal(await acq.getSupervisedModel(), null);
  await assertFails(deleteDoc(doc(db, 'users', uid, 'settings', 'app')));
});

test('10 s frames carry their span, and a run only gains a validated summary', { skip: !emulator }, async () => {
  const { firestoreAcquisition } = await import('../src/firebaseBackend.mjs');
  const uid = `frames-${randomUUID()}`;
  const db = env.authenticatedContext(uid).firestore();
  const outsider = env.authenticatedContext('other').firestore();
  const acq = firestoreAcquisition(db, uid);
  const control = { sampleId: '', condition: 'Udara bersih (kontrol)', trial: 1 };
  const runId = randomUUID();
  const run = await acq.reserveRun(runId, control);
  assert.equal(run.frameSeconds, 10);
  const frame = (elapsed, phase, extra = {}) => setDoc(path(db, uid, `${runId}_${elapsed}`),
    data({ runId, elapsed, phase, condition: 'Udara bersih (kontrol)', sampleId: null, breadType: null, storageDays: null, span: 10, ...extra }));
  for (let elapsed = 0; elapsed < 60; elapsed += 10) await assertSucceeds(frame(elapsed, 'SAMPLING'));
  await assertSucceeds(frame(60, 'PURGE'));
  await assertSucceeds(frame(70, 'PURGE', { span: 4 }));
  await assertFails(frame(80, 'PURGE', { span: 11 }));
  await assertFails(frame(90, 'PURGE', { span: 0 }));
  await assertFails(frame(100, 'PURGE', { span: 2.5 }));
  assert.deepEqual(await acq.countRun(runId, run), { sampling: 60, purge: 14 });
  assert.equal(await acq.runStatus({ ...run, id: runId }), 'Waspada');

  const runRef = doc(db, 'users', uid, 'runs', runId);
  await assertSucceeds(acq.saveRunSummary(runId, { sampling: 60, purge: 14, status: 'Segar' }));
  await assertSucceeds(acq.saveRunSummary(runId, { vector: [1, 2, 3, 4, 5, 6] }));
  const stored = (await acq.listRuns()).find(item => item.id === runId);
  assert.deepEqual(stored.summary, { sampling: 60, purge: 14, status: 'Segar', vector: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(await acq.runInfo(stored), { count: { sampling: 60, purge: 14 }, deviceStatus: 'Segar' });
  assert.deepEqual(await acq.runFeatures(stored), { vector: [1, 2, 3, 4, 5, 6], status: 'Segar' });
  await assertSucceeds(acq.saveRunSummary(runId, { vector: null }));
  await assertFails(updateDoc(runRef, { 'summary.vector': [1, 2] }));
  await assertFails(updateDoc(runRef, { 'summary.status': 'Aman' }));
  await assertFails(updateDoc(runRef, { 'summary.admin': true }));
  await assertFails(updateDoc(runRef, { samplingSeconds: 120 }));
  await assertFails(updateDoc(runRef, { trial: 2, 'summary.sampling': 60 }));
  await assertFails(updateDoc(doc(outsider, 'users', uid, 'runs', runId), { 'summary.sampling': 1 }));
  await assertFails(setDoc(doc(db, 'users', uid, 'runs', randomUUID()), { ...control, sampleId: null, breadType: null, storageDays: null, frameSeconds: 5, createdAt: serverTimestamp() }));
});
