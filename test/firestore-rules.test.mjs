import { after, before, test } from 'node:test';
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
    { mq2: -2 }, { mq3: 1.5 }, { mq4: 6145 }, { condition: 'Roti hari ke-8' }, { elapsed: 60 },
    { sampleId: '=A1' }, { breadType: '@SUM(1)' }, { breadType: 'A'.repeat(61) }, { storageDays: -1 }, { trial: '1' },
    { time: '2026-12-07' }, { time: Timestamp.fromMillis(Date.now()+3_600_000) }, { storedAt: Timestamp.fromMillis(0) },
    { status: 'Aman' }, { role: 'admin' }, { ownerId: 'bob' }, { unit:'ppm' }
  ];
  for (const [index, fields] of invalid.entries()) await assertFails(setDoc(path(alice, owner, `invalid${index}`), data(fields)));
  const missing = data();
  delete missing.mq5;
  await assertFails(setDoc(path(alice, owner, 'missing'), missing));
  await assertSucceeds(setDoc(path(alice, owner, 'control'), data({ condition:'Udara bersih (kontrol)', breadType:null, storageDays:null })));
});
