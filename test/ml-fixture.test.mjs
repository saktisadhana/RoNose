import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildFixture } from '../scripts/make_ml_fixture.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

test('the Python parity fixture matches what the JS models produce', async () => {
  const fresh = JSON.parse(JSON.stringify(await buildFixture()));
  assert.deepEqual(read('../ml-service/tests/fixtures/parity.json'), fresh,
    'run `node scripts/make_ml_fixture.mjs`, then the ml-service tests, after changing a model');
});

test('the service ships the same bundled day-0 reference as the site', () => {
  assert.deepEqual(read('../ml-service/bundled_dayzero.json'), read('../src/dayZeroModel.json'));
});
