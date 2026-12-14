import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { currentFwBuild, decodeUsbLine, openUsbSession } from '../src/webSerial.mjs';

const sample = 'CSV,7,Roti hari ke-2,3,60,PURGE,210,325,415,505,620,615,WASPADA';

test('USB protocol maps firmware pin order and keeps idle previews separate from records', () => {
  assert.deepEqual(decodeUsbLine(sample), {
    type: 'reading', unit: 'mV', status: 'Waspada',
    values: { mq2: 210, mq3: 325, mq4: 415, mq5: 505, mq8: 620, mq9: 615 },
    serial: { session: 7, condition: 'Roti hari ke-2', trial: 3, elapsed: 60, phase: 'PURGE' },
  });
  assert.equal(decodeUsbLine('RONOSE_USB_V1,SIAP').phase, 'SIAP');
  assert.deepEqual(decodeUsbLine('RONOSE_USB_V2,SIAP'), { type:'state', phase:'SIAP', version:2 });
  assert.deepEqual(decodeUsbLine('LIVE,210,325,415,505,620,615'), { type:'live', values:{ mq2:210, mq3:325, mq4:415, mq5:505, mq8:620, mq9:615 } });
  assert.equal(decodeUsbLine(sample.replace(',615,', ',9999,')), null);
  assert.equal(decodeUsbLine(sample.replace(',3,60,PURGE,', ',3,60,SIAP,')), null);
  assert.deepEqual(decodeUsbLine('CSV,sesi,kondisi,ulangan,detik_ke,fase,mq2,mq3,mq4,mq5,mq8,mq9,status'), { type: 'legacy' });
  assert.equal(decodeUsbLine('>> Sesi 1 selesai'), null);
});

test('USB session reads split lines, sends start only when ready, and releases the port', async () => {
  const commands = [];
  const events = [];
  let control;
  let closed = false;
  const port = {
    open: async options => assert.equal(options.baudRate, 115200),
    readable: new ReadableStream({ start(c) { control = c; } }),
    writable: new WritableStream({ write(data) { commands.push(new TextDecoder().decode(data)); } }),
    async close() { closed = true; },
  };
  let ready;
  const onReady = new Promise(resolve => { ready = resolve; });
  let record;
  const onRecord = new Promise(resolve => { record = resolve; });
  const session = await openUsbSession(port, event => {
    events.push(event.type);
    if (event.type === 'state' && event.phase === 'SIAP') ready();
    if (event.type === 'reading') record(event);
  });
  await assert.rejects(session.start(3, 3), /siap/i);
  const push = s => control.enqueue(new TextEncoder().encode(s));
  push('RONOSE_'); push('USB_V1,SIAP\r\n');
  await onReady;
  await assert.rejects(session.start(6, 3), /kondisi/i);
  await session.start(3, 3);
  push(sample.slice(0, 17)); push(sample.slice(17)+'\r\n');
  assert.equal((await onRecord).values.mq3, 325);
  await assert.rejects(session.start(3, 3), /siap/i);
  await session.close();
  assert.deepEqual(commands, ['START 3 3\n']);
  assert.deepEqual(events, ['state','reading']);
  assert.ok(closed);
});

test('manual calibration requires a ready V2 board and holds the start lock until acknowledgment', async () => {
  const commands = [];
  let input, notify;
  const port = {
    async open() {}, async close() {},
    readable: new ReadableStream({ start(c) { input = c; } }),
    writable: new WritableStream({ write(data) { commands.push(new TextDecoder().decode(data)); } }),
  };
  const session = await openUsbSession(port, () => notify());
  const state = (line, tail = '') => new Promise(resolve => {
    notify = resolve;
    input.enqueue(new TextEncoder().encode(`${line}\n${tail}`));
  });
  try {
    await state('RONOSE_USB_V1,SIAP');
    await assert.rejects(session.calibrate(), /firmware/i);
    await state('RONOSE_USB_V2,SIAP');
    await session.calibrate();
    await assert.rejects(session.start(3, 1), /siap/i);
    await state('RONOSE_USB_V2,SIAP', 'LIVE,210,325,415,505,620,615\n');
    await assert.rejects(session.start(3, 1), /siap/i);
    await state('RONOSE_USB_V2,KALIBRASI');
    await assert.rejects(session.start(3, 1), /siap/i);
    await state('RONOSE_USB_V2,SIAP');
    await session.start(3, 1);
    await state('RONOSE_USB_V2,SAMPLING');
    await state('RONOSE_USB_V2,SIAP');
    await assert.rejects(session.start(8, 1), /kondisi/i);
    await state('RONOSE_USB_V3,SIAP');
    await assert.rejects(session.start(9, 1), /kondisi/i);
    await session.calibrate();
    await state('RONOSE_USB_V3,KALIBRASI');
    await state('RONOSE_USB_V3,SIAP');
    await session.start(8, 1);
    assert.deepEqual(commands, ['CALIBRATE\n', 'START 3 1\n', 'CALIBRATE\n', 'START 8 1\n']);
  } finally { await session.close(); }
});

test('USB decoder accepts observation day seven but rejects day eight', () => {
  assert.equal(decodeUsbLine(sample.replace('hari ke-2', 'hari ke-7'))?.serial.condition, 'Roti hari ke-7');
  assert.equal(decodeUsbLine(sample.replace('hari ke-2', 'hari ke-8')), null);
});

test('V4 reports the relay output and Wi-Fi state separately from readings', () => {
  assert.deepEqual(decodeUsbLine('RONOSE_USB_V4,SAMPLING,ON,CONNECTED'), {
    type: 'state', version: 4, phase: 'SAMPLING', pump: true, wifi: 'CONNECTED',
  });
  assert.equal(decodeUsbLine('RONOSE_USB_V4,PURGE,OFF,OFFLINE').pump, false);
  assert.equal(decodeUsbLine('RONOSE_USB_V4,SIAP,OFF,anything'), null);
});

test('a Blynk banner is recognized before handshake but its CSV is not recorded by Web Serial', async () => {
  let input;
  const events = [];
  const port = {
    async open() {}, async close() {},
    readable: new ReadableStream({ start(c) { input = c; } }),
    writable: new WritableStream(),
  };
  const session = await openUsbSession(port, event => events.push(event.type));
  input.enqueue(new TextEncoder().encode(`=== RoNose (Blynk) ===\n${sample}\nRONOSE_USB_V3,SIAP\n`));
  input.close();
  await new Promise(resolve => setImmediate(resolve));
  await session.close();
  assert.deepEqual(events, ['legacy', 'state']);
});

test('opt-in Blynk mode saves legacy CSV without handshake and cannot send acquisition commands', async () => {
  let input;
  const events = [];
  const port = {
    async open() {}, async close() {},
    readable: new ReadableStream({ start(c) { input = c; } }),
    writable: new WritableStream({ write() { assert.fail('Blynk mode must not send commands'); } }),
  };
  const handle = await openUsbSession(port, event => events.push(event), undefined, { mode: 'blynk' });
  try {
    input.enqueue(new TextEncoder().encode(`${sample}\n${sample}\nRONOSE_USB_V3,SIAP\n${sample.replace(',60,', ',61,')}\n`));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events.map(event => event.type), ['reading', 'nativeDetected']);
    assert.equal(events[0].values.mq3, 325);
    await assert.rejects(handle.start(3, 3), /Blynk/);
  } finally { await handle.close(); }
});

test('Wi-Fi setup needs ready V4 USB and unlocks capture only after the board answers', async () => {
  let input, notify;
  const writes = [];
  const port = {
    async open() {}, async close() {},
    readable: new ReadableStream({ start(c) { input = c; } }),
    writable: new WritableStream({ write(data) { writes.push(new TextDecoder().decode(data)); } }),
  };
  const send = line => input.enqueue(new TextEncoder().encode(`${line}\n`));
  const session = await openUsbSession(port, event => notify?.(event));
  const state = line => new Promise(resolve => { notify = resolve; send(line); });
  try {
    assert.equal(typeof session.configureWifi, 'function');
    await state('RONOSE_USB_V3,SIAP');
    await assert.rejects(session.configureWifi('Lab', 'mock-pass'), /firmware/i);
    await state('RONOSE_USB_V4,SIAP,OFF,UNSET');
    await assert.rejects(session.configureWifi('é'.repeat(17), 'mock-pass'), /SSID/);
    await assert.rejects(session.configureWifi('Lab', 'short'), /sandi/i);
    const saving = session.configureWifi('Lab, A', 'mock-pass');
    await assert.rejects(session.start(8, 1), /siap/i);
    assert.deepEqual(writes, [`WIFI_SET ${Buffer.from('Lab, A').toString('hex')} ${Buffer.from('mock-pass').toString('hex')}\n`]);
    send('WIFI_RESULT,FAILED');
    assert.equal(await saving, 'FAILED');
    const retry = session.configureWifi('Lab, A', 'mock-pass');
    send('WIFI_RESULT,SAVED');
    assert.equal(await retry, 'SAVED');
    await session.start(8, 1);
    await state('RONOSE_USB_V4,SAMPLING,ON,CONNECTED');
    await assert.rejects(session.configureWifi('Lab', 'mock-pass'), /siap/i);
  } finally { await session.close(); }
});

test('V5 lines decode config, baseline, completion, and long runs only for V5 sessions', () => {
  assert.deepEqual(decodeUsbLine('RONOSE_USB_V5,SIAP,OFF,UNSET'), { type: 'state', phase: 'SIAP', version: 5, pump: false, wifi: 'UNSET' });
  assert.deepEqual(decodeUsbLine('CONFIG,90,30,300,105'), { type: 'config', config: { sampling: 90, purgeMin: 30, purgeMax: 300, recoverPct: 105 } });
  assert.equal(decodeUsbLine('CONFIG,5,30,300,105'), null);
  assert.deepEqual(decodeUsbLine('DONE,4,90,42,1'), { type: 'done', session: 4, sampling: 90, purge: 42, recovered: true });
  assert.equal(decodeUsbLine('BASELINE,1,2,3,4,5,6').type, 'baseline');
  assert.deepEqual(decodeUsbLine('BUILD,v5-freshmax-1'), { type: 'build', build: 'v5-freshmax-1' });
  assert.equal(decodeUsbLine('BUILD,bad space'), null);
  assert.deepEqual(decodeUsbLine('WARMUP,41'), { type: 'warmup', seconds: 41 });
  assert.deepEqual(decodeUsbLine('CONFIG_REJECTED'), { type: 'configResult', ok: false });
  const long = 'CSV,7,Roti hari ke-2,3,500,SAMPLING,210,325,415,505,620,615,WASPADA';
  assert.equal(decodeUsbLine(long), null);
  assert.equal(decodeUsbLine(long, 5).serial.elapsed, 500);
  assert.equal(decodeUsbLine(long.replace('SAMPLING', 'SIAP'), 5), null);
});

test('V5 session requests config, sends sampling length, and confirms config writes', async () => {
  const commands = [];
  let input, notify = () => {};
  const port = {
    async open() {}, async close() {},
    readable: new ReadableStream({ start(c) { input = c; } }),
    writable: new WritableStream({ write(data) { commands.push(new TextDecoder().decode(data)); } }),
  };
  const seen = [];
  const session = await openUsbSession(port, event => { seen.push(event.type); notify(); });
  const push = line => new Promise(resolve => { notify = resolve; input.enqueue(new TextEncoder().encode(`${line}\n`)); });
  await push('RONOSE_USB_V5,SIAP,OFF,UNSET');
  await push('CONFIG,60,30,300,105');
  await push('BUILD,v5-freshmax-1');
  assert.equal(session.config.sampling, 60);
  assert.equal(session.build, 'v5-freshmax-1');
  await assert.rejects(session.start(3, 1, 5), /10–600/);
  const saved = session.setConfig({ sampling: 90, purgeMin: 30, purgeMax: 200, recoverPct: 110 });
  await new Promise(resolve => setTimeout(resolve, 0));
  await push('CONFIG_OK');
  await push('CONFIG,90,30,200,110');
  assert.equal((await saved).sampling, 90);
  await session.start(3, 1, 90);
  await push('RONOSE_USB_V5,SAMPLING,ON,UNSET');
  await assert.rejects(session.stop(), /eksplorasi|V5/i).catch(() => {});
  await session.close();
  assert.deepEqual(commands, ['CONFIG_GET\n', 'CONFIG_SET 90 30 200 110\n', 'START 3 1 90\n', ...commands.slice(3)]);
});

test('firmware build tag matches across sketch, dashboard and bundled binary', () => {
  const sketch = readFileSync(new URL('../firmware/roonose_usb/roonose_usb.ino', import.meta.url), 'utf8');
  assert.equal(/FW_BUILD = "([^"]+)"/.exec(sketch)?.[1], currentFwBuild, 'bump FW_BUILD and currentFwBuild together');
  const binary = readFileSync(new URL('../public/firmware/roonose-usb-v5.bin', import.meta.url));
  assert.ok(binary.includes(currentFwBuild), 'rebuild public/firmware/roonose-usb-v5.bin after bumping FW_BUILD');
});

test('hold before purge: only firmware that announces HOLD accepts it, and PURGE only works while the board is in TAHAN', async () => {
  assert.deepEqual(decodeUsbLine('HOLD,1', 5), { type: 'hold', on: true });
  assert.deepEqual(decodeUsbLine('HOLD,0', 5), { type: 'hold', on: false });
  assert.equal(decodeUsbLine('HOLD,2', 5), null);
  assert.deepEqual(decodeUsbLine('RONOSE_USB_V5,TAHAN,OFF,UNSET', 5), { type: 'state', phase: 'TAHAN', version: 5, pump: false, wifi: 'UNSET' });
  // The board stores nothing while waiting, so a CSV row can never carry the TAHAN phase.
  assert.equal(decodeUsbLine('CSV,7,Roti hari ke-2,3,60,TAHAN,210,325,415,505,620,615,SEGAR', 5), null);

  const commands = [];
  let input, notify = () => {};
  const port = {
    async open() {}, async close() {},
    readable: new ReadableStream({ start(c) { input = c; } }),
    writable: new WritableStream({ write(data) { commands.push(new TextDecoder().decode(data)); } }),
  };
  const session = await openUsbSession(port, () => notify());
  const push = line => new Promise(resolve => { notify = resolve; input.enqueue(new TextEncoder().encode(`${line}\n`)); });
  await push('RONOSE_USB_V5,SIAP,OFF,UNSET');
  await assert.rejects(session.setHold(true), /firmware terbaru/);
  await push('HOLD,0');
  assert.equal(session.holdSupported, true);
  await session.setHold(true);
  await session.start(3, 1, 60);
  await push('RONOSE_USB_V5,SAMPLING,ON,UNSET');
  await assert.rejects(session.startPurge(), /tidak sedang menunggu/);
  await push('RONOSE_USB_V5,TAHAN,OFF,UNSET');
  await session.startPurge();
  await push('RONOSE_USB_V5,PURGE,OFF,UNSET');
  await assert.rejects(session.startPurge(), /tidak sedang menunggu/);
  await session.close();
  assert.deepEqual(commands.filter(line => line !== 'CONFIG_GET\n'), ['HOLD 1\n', 'START 3 1 60\n', 'PURGE\n']);
});
