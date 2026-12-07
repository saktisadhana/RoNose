import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeUsbLine, openUsbSession } from '../src/webSerial.mjs';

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
