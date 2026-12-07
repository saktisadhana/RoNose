import { legacyUsbMaxCondition, usbConditions } from './sampleMeta.mjs';

const channelKeys = ['mq2', 'mq3', 'mq4', 'mq5', 'mq8', 'mq9'];
const statuses = new Map([['SEGAR','Segar'], ['WASPADA','Waspada'], ['BERJAMUR','Berjamur']]);
const phases = ['PEMANASAN', 'KALIBRASI', 'SIAP', 'SAMPLING', 'PURGE', 'GALAT_ADC'];
const wifiStates = ['UNSET', 'CONNECTING', 'CONNECTED', 'OFFLINE'];
const wifiResults = ['SAVED', 'FAILED', 'REJECTED', 'SAVE_ERROR'];
const maxLine = 512;

function integer(raw, min, max) {
  if (!/^\d+$/.test(raw)) return null;
  const number = Number(raw);
  return number >= min && number <= max ? number : null;
}

function readValues(parts) {
  if (parts.length !== 6) return null;
  const values = parts.map(raw => integer(raw, 0, 6144));
  return values.includes(null) ? null : Object.fromEntries(channelKeys.map((key, i) => [key, values[i]]));
}

export function decodeUsbLine(line) {
  const fields = line.trim().split(',');
  const [prefix, phaseName, relay, wifi] = fields;
  const version = Number(/^RONOSE_USB_V([1-4])$/.exec(prefix)?.[1]);
  if (version && phases.includes(phaseName)) {
    if (version < 4 && fields.length === 2) return { type: 'state', phase: phaseName, version };
    if (version === 4 && fields.length === 4 && ['ON', 'OFF'].includes(relay) && wifiStates.includes(wifi)) {
      return { type: 'state', phase: phaseName, version, pump: relay === 'ON', wifi };
    }
  }
  if (prefix === 'WIFI_RESULT' && fields.length === 2 && wifiResults.includes(phaseName)) return { type: 'wifiResult', result: phaseName };
  if (/^=== RoNose \(Blynk\) ===$/i.test(prefix) || line.startsWith('CSV,sesi,kondisi,ulangan,detik_ke,fase,')) return { type: 'legacy' };
  if (fields[0] === 'LIVE') {
    const values = readValues(fields.slice(1));
    return values && { type: 'live', values };
  }
  if (fields[0] !== 'CSV' || fields.length !== 13) return null;
  const [, run, condition, repeat, second, phase] = fields;
  const session = integer(run, 1, 2_147_483_647);
  const trial = integer(repeat, 1, 999);
  const elapsed = integer(second, 0, 119);
  const values = readValues(fields.slice(6, 12));
  const status = statuses.get(fields[12]);
  if (!session || !trial || elapsed === null || !usbConditions.includes(condition) || !values || !status ||
      (elapsed < 60 ? phase !== 'SAMPLING' : phase !== 'PURGE')) return null;
  return { type: 'reading', unit: 'mV', status, values, serial: { session, condition, trial, elapsed, phase } };
}

export async function openUsbSession(port, onEvent, onClosed = () => {}) {
  await port.open({ baudRate: 115200, bufferSize: 4096 });
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let phase, version, wifi, awaiting, stopping = false, finished = false;
  let wifiRequest;
  let pending = '', overlong = false;
  async function write(line) {
    const writer = port.writable.getWriter();
    try { await writer.write(encoder.encode(`${line}\n`)); }
    finally { writer.releaseLock(); }
  }
  async function command(line, acknowledgment) {
    awaiting = { phase: acknowledgment, deadline: Date.now() + 4_000 };
    try { await write(line); }
    catch (error) { awaiting = null; throw error; }
  }
  function requireReady() {
    if (phase !== 'SIAP' || wifi === 'CONNECTING' || awaiting || wifiRequest || stopping || finished) throw Error('Perangkat belum siap.');
  }
  const pump = (async () => {
    try {
      while (!stopping) {
        const { done, value } = await reader.read();
        if (done || stopping) break;
        const parts = decoder.decode(value, { stream: true }).split('\n');
        for (const [index, part] of parts.entries()) {
          if (stopping) break;
          if (pending.length + part.length > maxLine) overlong = true;
          if (!overlong) pending += part;
          if (index === parts.length - 1) break;
          const event = overlong ? null : decodeUsbLine(pending);
          pending = '';
          overlong = false;
          if (event?.type === 'state') {
            if (awaiting) {
              if (event.phase === 'SIAP' && Date.now() < awaiting.deadline && version === event.version) continue;
              if (event.phase !== awaiting.phase) event.unconfirmed = true;
              awaiting = null;
            }
            phase = event.phase;
            version = event.version;
            wifi = event.wifi;
          }
          if (event?.type === 'wifiResult') {
            if (version === 4) wifiRequest?.resolve(event.result);
          } else if (event?.type === 'legacy') {
            if (!phase) await onEvent(event);
          } else if (event && phase) await onEvent(event);
        }
      }
    } catch {
      // Stream errors (including unplug) leave the port reusable.
    } finally {
      wifiRequest?.reject(Error('USB terputus sebelum alat mengonfirmasi pengaturan Wi-Fi.'));
      reader.releaseLock();
      try { await port.close(); } catch { /* The USB cable may already be unplugged. */ }
      finished = true;
      onClosed(stopping);
    }
  })();

  return {
    async start(condition, trial) {
      requireReady();
      if (!Number.isInteger(condition) || !usbConditions[condition] || !Number.isInteger(trial) || trial < 1 || trial > 999) throw Error('Periksa kondisi dan ulangan.');
      if (version < 3 && condition > legacyUsbMaxCondition) throw Error('Kondisi ini memerlukan firmware RoNose USB V3.');
      await command(`START ${condition} ${trial}`, 'SAMPLING');
    },
    async calibrate() {
      if (version < 2 || !version) throw Error('Perbarui firmware untuk kalibrasi manual.');
      requireReady();
      await command('CALIBRATE', 'KALIBRASI');
    },
    async configureWifi(ssid, password) {
      if (version !== 4) throw Error('Pengaturan Wi-Fi memerlukan firmware RoNose USB V4.');
      requireReady();
      const network = encoder.encode(ssid);
      if (network.length < 1 || network.length > 32 || /[\u0000-\u001f\u007f]/.test(ssid)) throw Error('SSID harus berisi 1–32 byte tanpa karakter kontrol.');
      if (password !== '' && !/^[ -~]{8,63}$/.test(password)) throw Error('Kata sandi Wi-Fi harus 8–63 karakter ASCII, atau kosong untuk jaringan terbuka.');
      const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      let timer;
      const response = new Promise((resolve, reject) => {
        wifiRequest = { resolve, reject };
        timer = setTimeout(() => reject(Error('Alat belum mengonfirmasi pengaturan Wi-Fi. Periksa status sebelum mencoba lagi.')), 20_000);
      });
      try {
        const [, result] = await Promise.all([write(`WIFI_SET ${hex(network)} ${hex(encoder.encode(password)) || '-'}`), response]);
        return result;
      } finally {
        clearTimeout(timer);
        wifiRequest = null;
      }
    },
    async close() {
      if (!finished && !stopping) {
        stopping = true;
        await reader.cancel().catch(() => {});
      }
      await pump;
    },
  };
}
