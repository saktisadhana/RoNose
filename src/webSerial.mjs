import { legacyUsbMaxCondition, usbConditions } from './sampleMeta.mjs';

export const currentFwBuild = 'v5-purgepump-1';
const channelKeys = ['mq2', 'mq3', 'mq4', 'mq5', 'mq8', 'mq9'];
const statuses = new Map([['SEGAR','Segar'], ['WASPADA','Waspada'], ['BERJAMUR','Berjamur']]);
const phases = ['PEMANASAN', 'KALIBRASI', 'SIAP', 'SAMPLING', 'PURGE', 'GALAT_ADC', 'TAHAN'];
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

// V1–V4 sample for 60 s and purge for 60 s. V5 frames follow the run's own sampling length,
// so only V5 sessions may report elapsed seconds beyond 119.
export function decodeUsbLine(line, version = 0) {
  const fields = line.trim().split(',');
  const [prefix, phaseName, relay, wifi] = fields;
  const stateVersion = Number(/^RONOSE_USB_V([1-5])$/.exec(prefix)?.[1]);
  if (stateVersion && phases.includes(phaseName)) {
    if (stateVersion < 4 && fields.length === 2) return { type: 'state', phase: phaseName, version: stateVersion };
    if (stateVersion >= 4 && fields.length === 4 && ['ON', 'OFF'].includes(relay) && wifiStates.includes(wifi)) {
      return { type: 'state', phase: phaseName, version: stateVersion, pump: relay === 'ON', wifi };
    }
  }
  if (prefix === 'WIFI_RESULT' && fields.length === 2 && wifiResults.includes(phaseName)) return { type: 'wifiResult', result: phaseName };
  if (/^=== RoNose \(Blynk\) ===$/i.test(prefix) || line.startsWith('CSV,sesi,kondisi,ulangan,detik_ke,fase,')) return { type: 'legacy' };
  if (fields[0] === 'LIVE' || fields[0] === 'BASELINE') {
    const values = readValues(fields.slice(1));
    return values && { type: fields[0].toLowerCase(), values };
  }
  if (fields[0] === 'BUILD' && fields.length === 2 && /^[A-Za-z0-9._-]{1,40}$/.test(fields[1])) {
    return { type: 'build', build: fields[1] };
  }
  // Printed by firmware that can wait in TAHAN before purge; older builds never send it.
  if (fields[0] === 'HOLD' && fields.length === 2 && ['0', '1'].includes(fields[1])) return { type: 'hold', on: fields[1] === '1' };
  if (fields[0] === 'CONFIG' && fields.length === 5) {
    const [sampling, purgeMin, purgeMax, recoverPct] = [integer(fields[1], 10, 600), integer(fields[2], 10, 300), integer(fields[3], 10, 300), integer(fields[4], 100, 150)];
    return sampling && purgeMin && purgeMax && recoverPct ? { type: 'config', config: { sampling, purgeMin, purgeMax, recoverPct } } : null;
  }
  if (fields[0] === 'DONE' && fields.length === 5) {
    const [session, sampling, purge] = [integer(fields[1], 1, 2_147_483_647), integer(fields[2], 0, 86399), integer(fields[3], 0, 86399)];
    return session && sampling !== null && purge !== null && ['0', '1'].includes(fields[4])
      ? { type: 'done', session, sampling, purge, recovered: fields[4] === '1' } : null;
  }
  if (fields[0] === 'WARMUP' && fields.length === 2) {
    const seconds = integer(fields[1], 0, 600);
    return seconds === null ? null : { type: 'warmup', seconds };
  }
  if (line.trim() === 'CONFIG_OK' || line.trim() === 'CONFIG_REJECTED') return { type: 'configResult', ok: line.trim() === 'CONFIG_OK' };
  if (fields[0] !== 'CSV' || fields.length !== 13) return null;
  const [, run, condition, repeat, second, phase] = fields;
  const session = integer(run, 1, 2_147_483_647);
  const trial = integer(repeat, 1, 999);
  const elapsed = integer(second, 0, version >= 5 ? 86399 : 119);
  const values = readValues(fields.slice(6, 12));
  const status = statuses.get(fields[12]);
  if (!session || !trial || elapsed === null || !usbConditions.includes(condition) || !values || !status ||
      !['SAMPLING', 'PURGE'].includes(phase) || (version < 5 && phase !== (elapsed < 60 ? 'SAMPLING' : 'PURGE'))) return null;
  return { type: 'reading', unit: 'mV', status, values, serial: { session, condition, trial, elapsed, phase } };
}

export async function openUsbSession(port, onEvent, onClosed = () => {}, { mode = 'roonose' } = {}) {
  await port.open({ baudRate: 115200, bufferSize: 4096 });
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let phase, version, wifi, awaiting, stopping = false, finished = false;
  let wifiRequest, configRequest, config = null, fwBuild = null, holdSupported = false;
  let lastBlynk, nativeDetected = false;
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
    if (mode === 'blynk') throw Error('Mulai sesi dan kalibrasi dari Blynk.');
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
          const line = pending;
          const event = overlong ? null : decodeUsbLine(line, mode === 'blynk' ? 0 : version);
          pending = '';
          overlong = false;
          if (mode === 'blynk') {
            if (nativeDetected) continue;
            if (event?.type === 'state') {
              nativeDetected = true;
              await onEvent({ type: 'nativeDetected' });
            } else if (event?.type === 'legacy' && line.trimStart().startsWith('===')) {
              lastBlynk = null;
            } else if (event?.type === 'reading') {
              const { session, elapsed } = event.serial;
              if (lastBlynk?.session === session && lastBlynk.elapsed >= elapsed) continue;
              lastBlynk = { session, elapsed };
              await onEvent(event);
            }
            continue;
          }
          if (event?.type === 'state') {
            if (awaiting) {
              if (event.phase === 'SIAP' && Date.now() < awaiting.deadline && version === event.version) continue;
              if (event.phase !== awaiting.phase) event.unconfirmed = true;
              awaiting = null;
            }
            const firstV5 = event.version === 5 && version !== 5;
            phase = event.phase;
            version = event.version;
            wifi = event.wifi;
            if (firstV5) write('CONFIG_GET').catch(() => {});
          }
          if (event?.type === 'config') config = event.config;
          if (event?.type === 'build') fwBuild = event.build;
          if (event?.type === 'hold') holdSupported = true;
          if (event?.type === 'configResult' && !event.ok) configRequest?.reject(Error('Alat menolak konfigurasi. Periksa rentang nilai.'));
          if (event?.type === 'config') configRequest?.resolve(event.config);
          if (event?.type === 'wifiResult') {
            if (version >= 4) wifiRequest?.resolve(event.result);
          } else if (event?.type === 'legacy') {
            if (!phase) await onEvent(event);
          } else if (event && phase) await onEvent(event);
        }
      }
    } catch {
      // Stream errors (including unplug) leave the port reusable.
    } finally {
      wifiRequest?.reject(Error('USB terputus sebelum alat mengonfirmasi pengaturan Wi-Fi.'));
      configRequest?.reject(Error('USB terputus sebelum alat mengonfirmasi konfigurasi.'));
      reader.releaseLock();
      try { await port.close(); } catch { /* The USB cable may already be unplugged. */ }
      finished = true;
      onClosed(stopping);
    }
  })();

  function checkRun(condition, trial) {
    requireReady();
    if (!Number.isInteger(condition) || !usbConditions[condition] || !Number.isInteger(trial) || trial < 1 || trial > 999) throw Error('Periksa kondisi dan ulangan.');
    if (version < 3 && condition > legacyUsbMaxCondition) throw Error('Kondisi ini memerlukan firmware RoNose USB V3.');
  }
  function requireV5(feature) {
    if (version !== 5) throw Error(`${feature} memerlukan firmware RoNose USB V5. Perbarui di halaman Alat.`);
  }

  return {
    get version() { return version; },
    get config() { return config; },
    get build() { return fwBuild; },
    get holdSupported() { return holdSupported; },
    async start(condition, trial, samplingSeconds = 60) {
      checkRun(condition, trial);
      if (version < 5) {
        if (samplingSeconds !== 60) throw Error('Durasi sampling selain 60 detik memerlukan firmware V5.');
        await command(`START ${condition} ${trial}`, 'SAMPLING');
      } else {
        if (!Number.isInteger(samplingSeconds) || samplingSeconds < 10 || samplingSeconds > 600) throw Error('Durasi sampling harus 10–600 detik.');
        await command(`START ${condition} ${trial} ${samplingSeconds}`, 'SAMPLING');
      }
    },
    async explore(condition, trial) {
      requireV5('Mode eksplorasi');
      checkRun(condition, trial);
      await command(`EXPLORE ${condition} ${trial}`, 'SAMPLING');
    },
    // The board confirms by reporting PURGE; until then the run is still sampling.
    async stop() {
      requireV5('Hentikan');
      if (phase !== 'SAMPLING' || stopping || finished) throw Error('Tidak ada sesi eksplorasi yang berjalan.');
      await write('STOP');
    },
    // Whether the next dataset run waits in TAHAN after sampling. The board answers with HOLD,0 or HOLD,1.
    async setHold(on) {
      if (!holdSupported) throw Error('Tombol purge manual memerlukan firmware terbaru. Perbarui di halaman Alat.');
      requireReady();
      await write(`HOLD ${on ? 1 : 0}`);
    },
    // The board confirms by reporting PURGE; until then it is still waiting.
    async startPurge() {
      if (phase !== 'TAHAN' || stopping || finished) throw Error('Alat tidak sedang menunggu purge.');
      await write('PURGE');
    },
    async setConfig({ sampling, purgeMin, purgeMax, recoverPct }) {
      requireV5('Konfigurasi alat');
      requireReady();
      const values = [sampling, purgeMin, purgeMax, recoverPct];
      if (!values.every(Number.isInteger) || sampling < 10 || sampling > 600 || purgeMin < 10 || purgeMax > 300 || purgeMin > purgeMax ||
          recoverPct < 100 || recoverPct > 150) throw Error('Periksa rentang: sampling 10–600 s, purge 10–300 s, pulih 100–150%.');
      let timer;
      const response = new Promise((resolve, reject) => {
        configRequest = { resolve, reject };
        timer = setTimeout(() => reject(Error('Alat belum mengonfirmasi konfigurasi.')), 6000);
      });
      try {
        const [, saved] = await Promise.all([write(`CONFIG_SET ${values.join(' ')}`), response]);
        return saved;
      } finally {
        clearTimeout(timer);
        configRequest = null;
      }
    },
    async calibrate() {
      if (version < 2 || !version) throw Error('Perbarui firmware untuk kalibrasi manual.');
      requireReady();
      await command('CALIBRATE', 'KALIBRASI');
    },
    async configureWifi(ssid, password) {
      if (!(version >= 4)) throw Error('Pengaturan Wi-Fi memerlukan firmware RoNose USB V4 atau lebih baru.');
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
