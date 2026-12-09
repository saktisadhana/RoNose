import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { get as httpGet } from 'node:http';

let server, base, dir;
const values = { mq3: 512, mq2: 0, mq4: null, mq5: 219, mq8: 178, mq9: 201 };
const post = body => fetch(`${base}/api/readings`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body) });
const get = path => fetch(`${base}${path}`);

before(async () => {
  dir = await mkdtemp(join(process.env.HERMES_TEST_TMP || tmpdir(), 'ronose-'));
  server = spawn(process.execPath, ['server.mjs'], { env:{ ...process.env, PORT:'0', RONOSE_DB:join(dir,'test.sqlite') }, stdio:['ignore','pipe','pipe'] });
  const url = await new Promise((resolve, reject) => {
    const output = [];
    server.stderr.on('data', chunk => output.push(chunk));
    server.on('error', reject);
    server.on('exit', code => reject(new Error(`Server exited (${code}): ${Buffer.concat(output)}`)));
    server.stdout.on('data', chunk => { const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/); if (match) resolve(match[0]); });
  });
  base = url;
});
after(async () => {
  if (server?.exitCode === null) { const closed = once(server,'exit'); server.kill(); await closed; }
  if (dir) await rm(dir, { recursive:true, force:true });
});

test('production serves the built React entry and its hashed JavaScript', async () => {
  const page = await get('/');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /id="root"/);
  const script = html.match(/<script[^>]+src="(\/assets\/[^"\s]+\.js)"/);
  assert.ok(script, 'Expected a Vite production asset, not the old static app');
  const asset = await get(script[1]);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /javascript/);
});

test('dashboard API exposes a stored, explicitly simulated data source', async () => {
  const demo = await (await get('/api/readings?source=demo&hours=6')).json();
  assert.equal(demo.source,'demo');
  assert.ok(demo.rows.length > 10);
  assert.ok(demo.rows.every(row => row.time.endsWith('Z')));
  assert.ok(demo.rows.some(row => row.mq3 === null));
  assert.deepEqual((await (await get('/api/readings?source=device')).json()).rows, []);
});

test('timestamped device readings back the dashboard and CSV without mixing in demo data', async () => {
  const old = { device:'esp32-01', time:'2026-12-05T04:00:00+07:00', status:'Segar', values };
  const recent = { ...old, time:'2026-12-06T09:15:00+07:00', status:'Waspada' };
  assert.equal((await post(old)).status, 201);
  assert.equal((await post(recent)).status, 201);
  assert.equal((await post(recent)).status, 409);
  const result = await (await get('/api/readings?source=device&hours=1')).json();
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].time,'2026-12-06T02:15:00.000Z');
  assert.equal(result.rows[0].mq2,0);
  assert.equal(result.rows[0].mq4,null);
  assert.equal(result.rows[0].status,'Waspada');
  const csv = await get('/api/export.csv?source=device&hours=1');
  assert.equal(csv.status,200);
  assert.match(csv.headers.get('content-disposition'), /attachment.*\.csv/);
  assert.match(await csv.text(), /2026-12-06T02:15:00\.000Z,esp32-01,device,Waspada,512,0,,219,178,201/);
});

test('API rejects non-local hostnames', async () => {
  const status = await new Promise((resolve, reject) => {
    httpGet(`${base}/api/readings`, { headers: { Host: 'outside.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(status, 403);
});

test('rejects bad timestamps, missing channels and unsupported ranges', async () => {
  assert.equal((await post({ device:'esp32-01', time:'not-a-time', values })).status,400);
  assert.equal((await post({ device:'esp32-01', time:'2026-12-06T09:15:00Z', values:{ mq3:0 } })).status,400);
  assert.equal((await get('/api/readings?hours=-1')).status,400);
});

test('firmware serial stream reaches SQLite and CSV as mV with its session metadata', async () => {
  const bridge = spawn(process.env.RONOSE_TEST_PYTHON || 'python', ['scripts/serial_bridge.py', '--stdin', '--url', base], { stdio: ['pipe','pipe','pipe'] });
  const errors = [];
  bridge.stderr.on('data', chunk => errors.push(chunk));
  const done = once(bridge, 'close');
  bridge.stdin.end('Siap. Tekan tombol Mulai di Blynk.\nCSV,sesi,kondisi,ulangan,detik_ke,fase,mq2,mq3,mq4,mq5,mq8,mq9,status\nCSV,7,Roti hari ke-2,3,60,PURGE,210,325,415,505,620,615,WASPADA\n');
  assert.equal((await done)[0], 0, Buffer.concat(errors).toString());
  const readings = await (await get('/api/readings?source=device&hours=1')).json();
  const last = readings.rows.at(-1);
  assert.equal(readings.unit, 'mV');
  assert.equal(readings.baseline, null);
  assert.equal(last.device, 'ronose-usb');
  assert.deepEqual([last.mq2,last.mq3,last.mq4,last.mq5,last.mq8,last.mq9],[210,325,415,505,620,615]);
  assert.deepEqual([last.unit,last.phase,last.session,last.condition,last.trial,last.elapsed], ['mV','PURGE',7,'Roti hari ke-2',3,60]);
  assert.equal(last.status, 'Waspada');
  const csv = await (await get('/api/export.csv?source=device&hours=1')).text();
  assert.match(csv, /unit,phase,session,condition,trial,elapsed/);
  assert.match(csv, /325,210,415,505,620,615,mV,PURGE,7,Roti hari ke-2,3,60/);
  const short = await get('/api/readings?source=device&hours=0.05');
  assert.equal(short.status, 200);
  const sessionView = await short.json();
  assert.equal(Date.parse(sessionView.end) - Date.parse(sessionView.start), 180_000);
  assert.equal(sessionView.rows.length, 1);
  assert.equal((await post({ device:'ronose-usb', time:new Date().toISOString(), values, unit:'ppm' })).status,400);
  assert.equal((await post({ device:'ronose-usb', time:new Date().toISOString(), values, serial:{phase:'SIAP'} })).status,400);
});

test('sample identity and independent storage duration round-trip without changing old rows', async () => {
  const baseRow = { device:'ronose-usb', time:new Date(Date.now() + 1000).toISOString(), values, unit:'mV',
    serial:{ phase:'SAMPLING', session:8, condition:'Roti hari ke-2', trial:3, elapsed:0 } };
  const sample = { id:'H201', breadType:'Roti tawar, "tebal"', storageDays:1.5 };
  for (const invalid of [{ ...sample, id:'=H201' }, { ...sample, storageDays:null }, { ...sample, storageDays:-1 }, { ...sample, breadType:'=1+1' }]) {
    assert.equal((await post({ ...baseRow, sample:invalid })).status, 400);
  }
  assert.equal((await post({ ...baseRow, serial:undefined, sample })).status, 400);
  assert.equal((await post({ ...baseRow, sample })).status, 201);
  const control = { ...baseRow, time:new Date(Date.now() + 2000).toISOString(), serial:{ ...baseRow.serial, condition:'Udara bersih (kontrol)' }, sample:{ id:'K01', breadType:null, storageDays:null } };
  assert.equal((await post(control)).status, 201);
  const result = await (await get('/api/readings?source=device&hours=1')).json();
  assert.equal(result.rows.at(-3).sampleId, null);
  assert.deepEqual(result.rows.slice(-2).map(row => [row.sampleId, row.breadType, row.condition, row.storageDays]), [
    ['H201', 'Roti tawar, "tebal"', 'Roti hari ke-2', 1.5], ['K01', null, 'Udara bersih (kontrol)', null],
  ]);
  const csv = await (await get('/api/export.csv?source=device&hours=1')).text();
  assert.match(csv, /elapsed,sampleId,breadType,storageDays/);
  assert.match(csv, /,H201,"Roti tawar, ""tebal""",1\.5,,\r\n/);
});

test('day-seven readings pass through the bridge, SQLite, and export', async () => {
  const bridge = spawn(process.env.RONOSE_TEST_PYTHON || 'python', ['scripts/serial_bridge.py', '--stdin', '--url', base], { stdio: ['pipe','pipe','pipe'] });
  const errors = [];
  bridge.stderr.on('data', chunk => errors.push(chunk));
  const done = once(bridge, 'close');
  bridge.stdin.end('CSV,9,Roti hari ke-7,1,0,SAMPLING,210,325,415,505,620,615,WASPADA\n');
  assert.equal((await done)[0], 0, Buffer.concat(errors).toString());
  const result = await (await get('/api/readings?source=device&hours=1')).json();
  assert.equal(result.rows.find(row => row.session === 9)?.condition, 'Roti hari ke-7');
  assert.match(await (await get('/api/export.csv?source=device&hours=1')).text(), /SAMPLING,9,Roti hari ke-7,1,0,/);
});
