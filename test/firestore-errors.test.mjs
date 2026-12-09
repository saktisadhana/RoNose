import assert from 'node:assert/strict';
import test from 'node:test';
import { explainFirestoreError } from '../src/firestoreErrors.mjs';

test('Firestore failures name their cause and keep the code', () => {
  assert.match(explainFirestoreError({ code: 'resource-exhausted' }, 'Seri'), /kuota harian Firestore habis.*resource-exhausted/);
  assert.match(explainFirestoreError({ code: 'unavailable' }, 'Seri'), /koneksi.*unavailable/);
  assert.match(explainFirestoreError({ code: 'permission-denied' }, 'Seri'), /ditolak.*permission-denied/);
  assert.match(explainFirestoreError({ code: 'firestore/unknown-x' }, 'Seri'), /unknown-x/);
});

test('our own validation messages pass through unchanged', () => {
  assert.equal(explainFirestoreError(Error('J1 sudah dipakai.'), 'Seri'), 'J1 sudah dipakai.');
});
