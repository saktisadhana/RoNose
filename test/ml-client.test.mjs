import assert from 'node:assert/strict';
import test from 'node:test';
import { MlError, mlRequest } from '../src/mlClient.mjs';

const url = 'https://ml.example';
const token = async () => 'tok';
const reply = (status, body = {}) => async () => ({ ok: status < 300, status, json: async () => body });

const kind = promise => promise.then(() => null, error => error instanceof MlError ? error.kind : 'other');

test('sends the token and body, and returns the JSON answer', async () => {
  let seen;
  const fetchImpl = async (target, options) => { seen = { target, options }; return { ok: true, json: async () => ({ hello: 1 }) }; };
  assert.deepEqual(await mlRequest('/v1/predict', { body: { features: [1] }, token, url, fetchImpl }), { hello: 1 });
  assert.equal(seen.target, `${url}/v1/predict`);
  assert.equal(seen.options.headers.Authorization, 'Bearer tok');
  assert.equal(seen.options.body, '{"features":[1]}');
});

test('failures are named so the page can say what to do', async () => {
  const call = fetchImpl => mlRequest('/x', { body: {}, token, url, fetchImpl });
  assert.equal(await kind(mlRequest('/x', { body: {}, token, url: '', fetchImpl: reply(200) })), 'off');
  assert.equal(await kind(call(reply(401))), 'auth');
  assert.equal(await kind(call(reply(403))), 'auth');
  assert.equal(await kind(call(reply(429))), 'busy');
  assert.equal(await kind(call(reply(422))), 'bad');
  assert.equal(await kind(call(reply(503))), 'down');
  assert.equal(await kind(call(async () => { throw new TypeError('Failed to fetch'); })), 'down');
  assert.equal(await kind(mlRequest('/x', { token: async () => { throw Error('keluar'); }, url, fetchImpl: reply(200) })), 'auth');
});

test('a service that never answers times out as down', async () => {
  const hang = (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('abort'))));
  assert.equal(await kind(mlRequest('/x', { body: {}, token, url, timeout: 20, fetchImpl: hang })), 'down');
});
