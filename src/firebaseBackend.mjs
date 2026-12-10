import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { Timestamp, addDoc, collection, connectFirestoreEmulator, count, deleteDoc, doc, documentId, getAggregateFromServer, getDocFromServer, getDocsFromServer, getFirestore, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, sum, updateDoc, where, writeBatch } from 'firebase/firestore';
import { readingWindow } from './dataFormat.mjs';
import { maxSeriesNumber, planReservation } from './acquisition.mjs';
import { createFramer } from './frames.mjs';
import { runSummary } from './dayZeroReference.mjs';
import { cleanSettings } from './settings.mjs';
import { cleanNote, cleanQueue } from './workbench.mjs';

export const projectId = 'ronose-iot';
const appId = '1:986166561113:web:91270cfea2b892661fe448';
const demoProject = 'demo-ronose';
// Caps for one monitoring window. Frames are 10 s apart; older per-second rows can still fall inside.
const maxRows = { '0.05': 200, '1': 1000, '6': 2500, '24': 3000 };
// A run's summary is written once it can no longer gain frames (sampling ≤ 600 s + purge ≤ 300 s).
const settledAfter = 20 * 60_000;
const settled = run => Boolean(run?.time) && Date.now() - Date.parse(run.time) > settledAfter;

const runFrames = 5000;

export async function startFirebase(emulator) {
  let config;
  if (emulator) {
    config = { projectId: demoProject, apiKey: 'local-emulator', appId: 'demo-ronose-web', authDomain: 'localhost' };
  } else {
    const response = await fetch('/__/firebase/init.json', { cache: 'no-store' });
    if (!response.ok) throw Error('Firebase Hosting configuration unavailable');
    config = await response.json();
    if (config.projectId !== projectId || config.appId !== appId) throw Error('Unexpected Firebase project or web app');
    // Run Google sign-in on the address the site was opened from. A popup handled on firebaseapp.com can
    // lose its way back in browsers that separate storage between the two domains.
    if (location.hostname === `${projectId}.web.app`) config.authDomain = location.hostname;
  }
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (emulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  return { auth, db, emulator };
}

function confirmedReading(snapshot) {
  const { time, storedAt, ...reading } = snapshot.data();
  return { ...reading, time: time.toDate().toISOString(), source: 'device' };
}

const stamp = value => value?.toDate?.().toISOString() ?? null;

// Rows of the live window already read in this tab, as [documentId, reading] in time order. Kept in sessionStorage
// (not localStorage, which the outbox needs) for 30 minutes; after a delete or a gap the next load starts clean.
const keptKey = uid => `ronose.rows.${uid}`;
const keptTtl = 30 * 60_000;
export function readKept(store, uid, hours, now = Date.now()) {
  try {
    const saved = JSON.parse(store.getItem(keptKey(uid)));
    // A wider range covers a narrower one; the reverse would leave the older part of the window empty.
    return Number(saved?.hours) >= Number(hours) && now - saved.savedAt <= keptTtl && Array.isArray(saved.entries) ? saved.entries : [];
  } catch { return []; }
}
export function writeKept(store, uid, hours, entries, now = Date.now()) {
  try { store.setItem(keptKey(uid), JSON.stringify({ hours, savedAt: now, entries })); }
  catch { try { store.removeItem(keptKey(uid)); } catch { /* Nothing was kept. */ } }
}
// On sign-out or an account change nothing of the previous account's readings stays in the tab.
export function clearKept(store, keepUid = null) {
  try {
    for (const key of Object.keys(store)) if (key.startsWith('ronose.rows.') && key !== (keepUid && keptKey(keepUid))) store.removeItem(key);
  } catch { /* Nothing was kept. */ }
}
// Open live windows, so a deleted run's frames leave the chart and the stored copy together.
const watching = new Set();
export function dropRun(store, uid, runId) {
  try {
    const saved = JSON.parse(store.getItem(keptKey(uid)));
    if (Array.isArray(saved?.entries)) store.setItem(keptKey(uid), JSON.stringify({ ...saved, entries: saved.entries.filter(([, row]) => row.runId !== runId) }));
  } catch { /* Nothing was kept. */ }
  for (const state of watching) if (state.uid === uid) state.drop(runId);
}
// `fresh` is what Firestore returned for "newer than the kept rows". A full page may hide a gap, so then it stands alone.
export function mergeKept(kept, fresh, count) {
  const rows = new Map(fresh.length >= count ? [] : kept);
  for (const [id, row] of fresh) rows.set(id, row);
  const entries = [...rows].sort((a, b) => (a[1].time < b[1].time ? -1 : a[1].time > b[1].time ? 1 : 0)).slice(-count);
  return { entries, capped: entries.length >= count };
}

export function firestoreAcquisition(db, uid) {
  const owner = doc(db, 'users', uid);
  const seriesRef = doc(owner, 'sampleSeries', 'default');
  const samples = collection(owner, 'samples');
  const runs = collection(owner, 'runs');
  const readings = collection(owner, 'readings');
  const notes = collection(owner, 'notes');
  const photos = collection(owner, 'photos');
  const queueRef = doc(owner, 'queue', 'current');
  const modelRef = doc(owner, 'models', 'dayZero');
  const supervisedRef = doc(owner, 'models', 'supervised');
  const runQuery = (id, ...extra) => query(readings, where('runId', '==', id), ...extra, limit(runFrames));

  // Highest number already used with this prefix, in samples or in older readings that carry the ID.
  async function usedNumber(prefix) {
    if (!/^[A-Z]{1,8}$/.test(prefix)) return 0;
    const end = `${prefix}\uf8ff`;
    const [own, history] = await Promise.all([
      getDocsFromServer(query(samples, where(documentId(), '>=', prefix), where(documentId(), '<', end), limit(500))),
      getDocsFromServer(query(readings, where('sampleId', '>=', prefix), where('sampleId', '<', end), limit(5000))),
    ]);
    const pattern = new RegExp(`^${prefix}(\\d{1,9})$`);
    const ids = [...own.docs.map(entry => entry.id), ...history.docs.map(entry => entry.data().sampleId)];
    return ids.reduce((top, id) => Math.max(top, Number(pattern.exec(id ?? '')?.[1] ?? 0)), 0);
  }

  const api = {
    async getSeries() { return (await getDocFromServer(seriesRef)).data() ?? null; },
    async initSeries(prefix, next) {
      if (!/^[A-Z]{1,8}$/.test(prefix) || !Number.isInteger(next) || next < 1 || next > maxSeriesNumber) {
        throw Error('Gunakan awalan 1–8 huruf kapital dan nomor awal 1–999999999.');
      }
      const prior = await getDocsFromServer(query(readings, where('sampleId', '>=', prefix), where('sampleId', '<', `${prefix}`), limit(1)));
      if (!prior.empty) throw Error('Awalan sudah digunakan pada riwayat. Pilih awalan lain.');
      return runTransaction(db, async tx => {
        if ((await tx.get(seriesRef)).exists()) throw Error('Seri sudah diatur. Muat ulang pengaturan.');
        tx.set(seriesRef, { prefix, next });
        return { prefix, next };
      });
    },
    usedNumber,
    // Switch the series to another prefix (H to K, and back). Numbers only move forward per prefix:
    // the start ID must be unused, and samples are create-only, so an ID is never issued twice.
    async changeSeries(prefix, next) {
      if (!/^[A-Z]{1,8}$/.test(prefix) || !Number.isInteger(next) || next < 1 || next > maxSeriesNumber) {
        throw Error('Gunakan awalan 1–8 huruf kapital dan nomor awal 1–999999999.');
      }
      const used = await usedNumber(prefix);
      if (next <= used) throw Error(`${prefix}${used} sudah pernah dipakai. Mulai dari ${prefix}${used + 1} atau lebih.`);
      return runTransaction(db, async tx => {
        const current = (await tx.get(seriesRef)).data();
        if (!current) throw Error('Seri belum diatur. Muat ulang pengaturan.');
        if (current.prefix === prefix) throw Error(`Awalan ${prefix} sedang dipakai. Pilih awalan lain.`);
        if ((await tx.get(doc(samples, `${prefix}${next}`))).exists()) throw Error(`ID ${prefix}${next} sudah dipakai. Naikkan nomor awalnya.`);
        tx.set(seriesRef, { prefix, next });
        return { prefix, next };
      });
    },
    async reserveRun(runId, draft) {
      let attemptedNext;
      const reserve = () => runTransaction(db, async tx => {
        attemptedNext = undefined;
        const runRef = doc(runs, runId);
        const existing = (await tx.get(runRef)).data();
        if (existing) return existing;
        const control = draft.condition === 'Udara bersih (kontrol)';
        const series = !control && !draft.sampleId ? (await tx.get(seriesRef)).data() : undefined;
        const sample = !control && draft.sampleId ? (await tx.get(doc(samples, draft.sampleId))).data() : undefined;
        const { run, newSample, next } = planReservation(draft, { series, sample });
        if (newSample) {
          attemptedNext = series.next;
          const sampleRef = doc(samples, run.sampleId);
          if ((await tx.get(sampleRef)).exists()) throw Error('ID sampel sudah digunakan.');
          tx.set(sampleRef, { ...newSample, createdAt: serverTimestamp() });
          tx.update(seriesRef, { next });
        }
        tx.set(runRef, { ...run, createdAt: serverTimestamp() });
        return run;
      });
      for (let attempt = 1; ; attempt++) {
        try { return await withDeadline(reserve(), 10_000, 'Firestore belum mengonfirmasi sesi. Periksa koneksi lalu coba lagi.'); }
        catch (error) {
          if (attempt >= 5 || error.code !== 'permission-denied' || attemptedNext === undefined) throw error;
          // A competing commit can fail rule evaluation before the SDK detects transaction contention.
          const current = (await getDocFromServer(seriesRef)).data();
          if (!current || current.next <= attemptedNext) throw error;
        }
      }
    },
    async listSamples() {
      const result = await getDocsFromServer(query(samples, orderBy('createdAt', 'desc'), limit(500)));
      return result.docs.map(entry => ({ id: entry.id, breadType: entry.data().breadType, time: stamp(entry.data().createdAt) }));
    },
    async listRuns() {
      const result = await getDocsFromServer(query(runs, orderBy('createdAt', 'desc'), limit(500)));
      return result.docs.map(entry => {
        const { createdAt, ...run } = entry.data();
        return { mode: 'dataset', samplingSeconds: 60, ...run, id: entry.id, time: createdAt.toDate().toISOString() };
      });
    },
    // Seconds recorded, not documents: in a run stored as 10 s frames each frame counts as its span.
    async countRun(id, run) {
      const spec = run?.frameSeconds > 1 ? { seconds: sum('span') } : { seconds: count() };
      const [sampling, total] = await Promise.all([
        getAggregateFromServer(runQuery(id, where('phase', '==', 'SAMPLING')), spec),
        getAggregateFromServer(runQuery(id), spec),
      ]);
      const s = sampling.data().seconds ?? 0;
      return { sampling: s, purge: (total.data().seconds ?? 0) - s };
    },
    async runReadings(id) {
      const result = await getDocsFromServer(runQuery(id));
      return result.docs.filter(entry => !entry.metadata.hasPendingWrites).map(confirmedReading)
        .sort((a, b) => a.phase === b.phase ? a.elapsed - b.elapsed : a.phase === 'SAMPLING' ? -1 : 1);
    },
    async sampleReadings(id) {
      const result = await getDocsFromServer(query(readings, where('sampleId', '==', id), limit(5000)));
      return { rows: result.docs.filter(entry => !entry.metadata.hasPendingWrites && entry.get('runId')).map(confirmedReading)
        .sort((a, b) => a.time.localeCompare(b.time)), capped: result.size === 5000 };
    },
    // Frames first, run last: an interrupted delete leaves the session listed so it can be retried.
    async deleteRun(id) {
      for (;;) {
        const result = await getDocsFromServer(query(readings, where('runId', '==', id), limit(450)));
        if (!result.size) break;
        const batch = writeBatch(db);
        result.docs.forEach(entry => batch.delete(entry.ref));
        await withDeadline(batch.commit(), 20_000, 'Sesi belum terhapus. Periksa koneksi lalu coba lagi.');
      }
      const batch = writeBatch(db);
      batch.delete(doc(notes, id));
      batch.delete(doc(runs, id));
      await withDeadline(batch.commit(), 10_000, 'Sesi belum terhapus. Periksa koneksi lalu coba lagi.');
      dropRun(globalThis.sessionStorage, uid, id);
    },
    async listNotes() {
      const result = await getDocsFromServer(query(notes, limit(500)));
      return Object.fromEntries(result.docs.map(entry => [entry.id, cleanNote(entry.data())]));
    },
    async saveNote(runId, note) {
      await withDeadline(setDoc(doc(notes, runId), { ...cleanNote(note), updatedAt: serverTimestamp() }), 8000);
    },
    // Changes only the label, keeping a note or invalid mark saved elsewhere in the meantime.
    async saveLabel(runId, label) {
      const current = cleanNote((await getDocFromServer(doc(notes, runId))).data());
      const next = { ...current, label };
      await withDeadline(setDoc(doc(notes, runId), { ...next, updatedAt: serverTimestamp() }), 8000);
      return next;
    },
    // Device classification at the last sampling second of a dataset run (one document read).
    async runStatus(run) {
      if (run.mode === 'eksplorasi' || !run.samplingSeconds) return null;
      const last = run.frameSeconds > 1 ? Math.floor((run.samplingSeconds - 1) / run.frameSeconds) * run.frameSeconds : run.samplingSeconds - 1;
      return (await getDocFromServer(doc(readings, `${run.id}_${last}`))).get('status') ?? null;
    },
    // Count and device status for the session list: read once from the readings, then kept on the run.
    async runInfo(run) {
      const saved = run.summary;
      if (saved && Number.isInteger(saved.sampling)) return { count: { sampling: saved.sampling, purge: saved.purge }, deviceStatus: saved.status ?? null };
      const [count, deviceStatus] = await Promise.all([api.countRun(run.id, run), api.runStatus(run).catch(() => null)]);
      if (settled(run)) await api.saveRunSummary(run.id, { sampling: count.sampling, purge: count.purge, status: deviceStatus }).catch(() => {});
      return { count, deviceStatus };
    },
    // Feature vector and last sampling status for training, kept on the run so later trainings read no frames.
    async runFeatures(run) {
      if (run.summary && 'vector' in run.summary) return { vector: run.summary.vector, status: run.summary.status ?? null };
      const result = runSummary(await api.runReadings(run.id));
      if (settled(run)) await api.saveRunSummary(run.id, { vector: result.vector, status: result.status }).catch(() => {});
      return result;
    },
    async saveRunSummary(id, summary) {
      await withDeadline(updateDoc(doc(runs, id), Object.fromEntries(Object.entries(summary).map(([key, value]) => [`summary.${key}`, value]))), 8000);
    },
    watchQueue(receive, fail) {
      return onSnapshot(queueRef, snap => receive(cleanQueue(snap.data()?.items)), fail);
    },
    async saveQueue(items) {
      await withDeadline(setDoc(queueRef, { items: cleanQueue(items), updatedAt: serverTimestamp() }), 8000);
    },
    async listPhotos(sampleId) {
      const result = await getDocsFromServer(query(photos, where('sampleId', '==', sampleId), limit(60)));
      return result.docs.map(entry => ({ id: entry.id, ...entry.data(), createdAt: stamp(entry.data().createdAt) }))
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
    },
    async addPhoto({ sampleId, condition, data }) {
      await withDeadline(addDoc(photos, { sampleId, condition, data, createdAt: serverTimestamp() }), 20_000, 'Foto belum terkirim. Periksa koneksi lalu coba lagi.');
    },
    // Day-0 reference retrained from this account's labelled sessions; null means the bundled model applies.
    async getModel() {
      const snap = await getDocFromServer(modelRef);
      if (!snap.exists()) return null;
      const { trainedAt, ...model } = snap.data();
      return { ...model, trainedAt: stamp(trainedAt) };
    },
    async saveModel(model) {
      await withDeadline(setDoc(modelRef, { ...model, trainedAt: serverTimestamp() }), 10_000);
    },
    async clearModel() { await withDeadline(deleteDoc(modelRef), 10_000); },
    async getSupervisedModel() {
      const snap = await getDocFromServer(supervisedRef);
      if (!snap.exists()) return null;
      const { trainedAt, ...model } = snap.data();
      return { ...model, trainedAt: stamp(trainedAt) };
    },
    async saveSupervisedModel(model) {
      await withDeadline(setDoc(supervisedRef, { ...model, trainedAt: serverTimestamp() }), 10_000);
    },
    async clearSupervisedModel() { await withDeadline(deleteDoc(supervisedRef), 10_000); },
  };
  return withReadCache(api);
}

// Lists are shared between the Sessions view and training, so opening both costs one read of each list, not two.
// Any write through this object clears them; `{ fresh: true }` forces a read (the reload buttons).
export function withReadCache(api, ttl = 20_000) {
  let generation = 0;
  const lists = ['listSamples', 'listRuns', 'listNotes'];
  for (const name of lists) {
    const load = api[name].bind(api);
    let value, at = 0, pending = null;
    api[name] = ({ fresh = false } = {}) => {
      if (!fresh && value && Date.now() - at < ttl) return Promise.resolve(value);
      if (pending && !fresh) return pending;
      const started = generation;
      const request = load().then(result => {
        if (started === generation) { value = result; at = Date.now(); }
        return result;
      }).finally(() => { if (pending === request) pending = null; });
      pending = request;
      return request;
    };
    api[name].clear = () => { value = undefined; pending = null; };
    api[name].patch = change => { if (value) value = change(value); };
  }
  for (const name of ['reserveRun', 'deleteRun', 'initSeries', 'changeSeries']) {
    const write = api[name].bind(api);
    api[name] = async (...args) => {
      try { return await write(...args); }
      finally { generation++; lists.forEach(list => api[list].clear()); }
    };
  }
  // A saved label or note changes one entry, so the notes list is patched instead of read again.
  const saveNote = api.saveNote.bind(api), saveLabel = api.saveLabel.bind(api);
  api.saveNote = async (runId, note) => {
    await saveNote(runId, note);
    generation++;
    api.listNotes.patch(all => ({ ...all, [runId]: cleanNote(note) }));
  };
  api.saveLabel = async (runId, label) => {
    const next = await saveLabel(runId, label);
    generation++;
    api.listNotes.patch(all => ({ ...all, [runId]: next }));
    return next;
  };
  // A run summary only adds fields, so the cached run list is patched the same way.
  const saveRunSummary = api.saveRunSummary.bind(api);
  api.saveRunSummary = async (id, summary) => {
    await saveRunSummary(id, summary);
    api.listRuns.patch(all => all.map(run => run.id === id ? { ...run, summary: { ...run.summary, ...summary } } : run));
  };
  return api;
}

async function withDeadline(promise, ms, message = 'Penyimpanan belum dikonfirmasi') {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(message)), ms); })]);
  } finally { clearTimeout(timer); }
}

// Unconfirmed readings wait here (and in localStorage) and are resent with the same document ID.
function outbox(uid, write) {
  const key = `ronose.outbox.${uid}`;
  let items = [];
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(stored)) items = stored;
  } catch { /* The outbox can still run in memory. */ }
  const listeners = new Set();
  let timer;
  let flushing = false;
  let sent = 0;
  const snapshot = () => ({ waiting: items.length, sent });
  const persist = () => {
    try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* storage full: keep in memory */ }
    for (const listener of listeners) listener(snapshot());
  };
  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      while (items.length && listeners.size && navigator.onLine) {
        const item = items[0];
        let confirmed = false;
        try { await write(item); confirmed = true; sent++; }
        catch (error) { if (error.code !== 'permission-denied') break; }
        items.shift();
        persist();
        item.settle?.(confirmed);
      }
    } finally { flushing = false; }
  }
  return {
    hasWaiting: () => items.length > 0,
    add(item, settle) {
      items.push({ ...item, settle });
      persist();
      void flush(); // Reconnection may have happened before the write reached the outbox.
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot());
      if (listeners.size === 1) {
        timer = setInterval(flush, 5000);
        addEventListener('online', flush);
        void flush();
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          clearInterval(timer);
          removeEventListener('online', flush);
        }
      };
    },
  };
}

export function firebaseReadings({ auth, db }, uid) {
  const readings = collection(db, 'users', uid, 'readings');
  const settingsRef = doc(db, 'users', uid, 'settings', 'app');
  const inFlight = new Map();

  async function commitReading({ id, payload }) {
    if (auth.currentUser?.uid !== uid) throw Error('Akun sudah berubah');
    const data = { ...payload, time: Timestamp.fromDate(new Date(payload.time)) };
    const ref = doc(readings, id);
    try {
      await setDoc(ref, { ...data, storedAt: serverTimestamp() });
    } catch (error) {
      if (error.code !== 'permission-denied') throw error;
      const saved = await withDeadline(getDocFromServer(ref), 2500);
      if (saved.metadata.hasPendingWrites) throw Error('Penyimpanan belum dikonfirmasi');
      if (!saved.exists()) throw error;
      const stored = saved.data();
      if (!Object.entries(data).every(([key, value]) => key === 'time' ? value.isEqual(stored.time) : stored[key] === value)) {
        throw Object.assign(Error('Data tersimpan berbeda untuk detik yang sama.'), { code: 'permission-denied' });
      }
    }
  }
  function writeReading(item) {
    // Firestore can still confirm an SDK write after the foreground timeout.
    if (!inFlight.has(item.id)) inFlight.set(item.id, commitReading(item).finally(() => inFlight.delete(item.id)));
    return inFlight.get(item.id);
  }
  const pending = outbox(uid, writeReading);
  // Sampling length of runs reserved in this tab, so purge frames start where sampling ends.
  const runTiming = new Map();
  const framer = createFramer({ emit: (frame, settles) => storeFrame(frame, settles), timing: id => runTiming.get(id) });
  addEventListener('pagehide', () => framer.flushAll()); // Best effort: a frame still open when the tab closes.
  const acquisition = firestoreAcquisition(db, uid);
  const reserve = acquisition.reserveRun;
  acquisition.reserveRun = async (runId, draft) => {
    const run = await reserve(runId, draft);
    runTiming.set(runId, run);
    return run;
  };

  return {
    acquisition,
    outbox: pending,
    async getSettings() {
      const snap = await withDeadline(getDocFromServer(settingsRef), 8000);
      return snap.exists() ? cleanSettings(snap.data()) : null;
    },
    async saveSettings(settings) {
      await withDeadline(setDoc(settingsRef, { ...cleanSettings(settings), updatedAt: serverTimestamp() }), 8000);
    },
    // The window ends at the newest reading, so one document is read first to listen only to that range.
    watch(hours, receive, fail) {
      const count = maxRows[hours] ?? 3000;
      const store = globalThis.sessionStorage;
      // Rows read earlier in this tab are reused, so a reload asks only for readings from the newest one on.
      const kept = readKept(store, uid, hours);
      const newest = orderBy('time', 'desc');
      const from = ms => query(readings, where('time', '>=', Timestamp.fromMillis(ms)), newest, limit(count));
      let confirmed = false, closed = false, saveTimer = null;
      let unwatch = () => {};
      const state = { uid, kept, fresh: [], latest: null, drop(runId) {
        const other = ([, row]) => row.runId !== runId;
        this.kept = this.kept.filter(other);
        this.fresh = this.fresh.filter(other);
        emit();
      } };
      const flush = () => {
        clearTimeout(saveTimer);
        saveTimer = null;
        if (state.latest && auth.currentUser?.uid === uid) writeKept(store, uid, hours, state.latest);
        state.latest = null;
      };
      const emit = () => {
        if (!confirmed) return;
        const { entries, capped } = mergeKept(state.kept, state.fresh, count);
        state.latest = entries;
        saveTimer ??= setTimeout(flush, 10_000);
        receive(readingWindow('device', hours, entries.map(([, row]) => row), null, capped));
      };
      watching.add(state);
      addEventListener('pagehide', flush);
      const initialTimeout = setTimeout(fail, 10_000);
      const listen = source => onSnapshot(source, { includeMetadataChanges: true }, snap => {
        if (snap.metadata.fromCache) {
          if (confirmed) fail();
          return;
        }
        confirmed = true;
        clearTimeout(initialTimeout);
        state.fresh = snap.docs.filter(item => !item.metadata.hasPendingWrites).map(item => [item.id, confirmedReading(item)]);
        emit();
      }, () => {
        clearTimeout(initialTimeout);
        fail();
      });
      // Nothing kept: read the newest reading first, so the listener covers only the chosen range.
      if (kept.length) unwatch = listen(from(Date.parse(kept.at(-1)[1].time)));
      else getDocsFromServer(query(readings, newest, limit(1))).then(latest => {
        if (closed) return;
        unwatch = listen(latest.empty ? query(readings, newest, limit(count))
          : from(latest.docs[0].get('time').toMillis() - Number(hours) * 3_600_000));
      }, () => { clearTimeout(initialTimeout); fail(); });
      return () => { closed = true; clearTimeout(initialTimeout); removeEventListener('pagehide', flush); watching.delete(state); flush(); unwatch(); };
    },
    // Every second is buffered and settled when its 10 s frame is confirmed or permanently rejected.
    async save(reading, settle) {
      if (auth.currentUser?.uid !== uid) throw Error('Akun sudah berubah');
      framer.push(reading, settle);
      return 'queued';
    },
  };

  // One document per frame: the median of each channel, the board's last status, and how many seconds it holds.
  function storeFrame({ time, device, unit, status, values, serial, sample, runId, span }, settles) {
    const payload = { time, device, unit, status, ...values, ...serial, span,
      sampleId: sample?.id ?? null, breadType: sample?.breadType ?? null, storageDays: sample?.storageDays ?? null };
    if (runId) payload.runId = runId;
    const item = { id: runId ? `${runId}_${serial.elapsed}` : doc(readings).id, payload };
    void sendFrame(item, saved => { for (const settle of settles) settle?.(saved); });
  }

  async function sendFrame(item, settleAll) {
    if (navigator.onLine && !pending.hasWaiting()) {
      const watch = new AbortController();
      const offline = new Promise((_, reject) => addEventListener('offline', () => reject(Error('Offline')), { signal: watch.signal }));
      try {
        await withDeadline(Promise.race([writeReading(item), offline]), 4000);
        settleAll(true);
        return;
      } catch (error) {
        if (error.code === 'permission-denied') { settleAll(false); return; }
      } finally { watch.abort(); }
    }
    pending.add(item, settleAll);
  }
}
