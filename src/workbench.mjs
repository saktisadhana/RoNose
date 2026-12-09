import { usbConditions } from './sampleMeta.mjs';
import { peakDelta, purgeSeconds, runState } from './acquisition.mjs';
import { sensors } from './readings.mjs';
import { csvTable } from './dataFormat.mjs';

export const labels = ['Segar', 'Waspada', 'Berjamur'];
// What each observer label means. Shown wherever a label is chosen.
export const labelOptions = [
  ['Segar', 'segar', 'Tidak ada bintik atau bau asing'],
  ['Waspada', 'waspada', 'Permukaan berubah, belum ada jamur jelas'],
  ['Berjamur', 'berjamur', 'Ada bintik jamur terlihat'],
];
const text = (value, max) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, max) : '';

export function cleanNote(raw = {}) {
  return { label: labels.includes(raw.label) ? raw.label : null, invalid: raw.invalid === true, note: text(raw.note, 500) };
}

export function cleanQueue(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 60).flatMap(item => {
    if (!item || !usbConditions.includes(item.condition) || !/^[A-Za-z0-9_-]{4,40}$/.test(item.id ?? '')) return [];
    const trial = Number.isInteger(item.trial) && item.trial >= 1 && item.trial <= 999 ? item.trial : 1;
    const control = item.condition === usbConditions[0];
    const sampleId = !control && typeof item.sampleId === 'string' && /^[A-Z]{1,8}[0-9]{1,9}$/.test(item.sampleId) ? item.sampleId : null;
    const storageDays = !control && Number.isFinite(item.storageDays) && item.storageDays >= 0 && item.storageDays <= 10000 ? item.storageDays : null;
    return [{ id: item.id, sampleId, breadType: control ? null : text(item.breadType, 60) || null, storageDays, condition: item.condition, trial, done: item.done === true }];
  });
}

export const queueId = () => crypto.randomUUID().slice(0, 8);

// "H201 H202, H203" → one item per ID for the given condition.
export function parseIds(raw, condition, breadType, storageDays) {
  return [...new Set(raw.toUpperCase().split(/[\s,;]+/).filter(id => /^[A-Z]{1,8}[0-9]{1,9}$/.test(id)))]
    .map(sampleId => ({ id: queueId(), sampleId, breadType, storageDays, condition, trial: 1, done: false }));
}

// Runs are newest first.
export function sinceControl(runs) {
  let count = 0;
  for (const run of runs) {
    if (run.condition === usbConditions[0]) return { count, last: run.time };
    count++;
  }
  return { count, last: null };
}

const sessionColumns = ['runId', 'waktu', 'mode', 'sampleId', 'jenisRoti', 'kondisi', 'lamaSimpanHari', 'ulangan',
  'samplingDetik', 'samplingTerekam', 'purgeDetik', 'kelengkapan', 'labelPengamat', 'valid', 'catatan',
  ...sensors.map(({ key }) => `puncakDelta_${key}`)];

export function sessionRows(runs, notes, readingsByRun = {}) {
  return runs.map(run => {
    const note = notes[run.id] ?? cleanNote();
    const rows = readingsByRun[run.id];
    const sampling = run.count?.sampling ?? null;
    return {
      runId: run.id, waktu: run.time, mode: run.mode, sampleId: run.sampleId ?? 'Kontrol', jenisRoti: run.breadType ?? '',
      kondisi: run.condition, lamaSimpanHari: run.storageDays ?? '', ulangan: run.trial, samplingDetik: run.samplingSeconds,
      samplingTerekam: sampling ?? '', purgeDetik: rows ? purgeSeconds(rows) : run.count?.purge ?? '',
      kelengkapan: sampling === null ? '' : runState(sampling, run), labelPengamat: note.label ?? '',
      valid: note.invalid ? 'tidak' : 'ya', catatan: note.note,
      ...Object.fromEntries(sensors.map(({ key }) => [`puncakDelta_${key}`, rows ? peakDelta(rows, key) ?? '' : ''])),
    };
  });
}

export const sessionCsv = (rows, sep) => csvTable(sessionColumns, rows, sep);
export const photoCsv = (photos, sep) => csvTable(['fotoId', 'sampleId', 'kondisi', 'waktu'],
  photos.map(photo => ({ fotoId: photo.id, sampleId: photo.sampleId, kondisi: photo.condition, waktu: photo.createdAt })), sep);

export const columnGuide = `RoNose · arti kolom (zona waktu WIB, UTC+7; waktu disimpan ISO 8601 UTC)

sesi.csv: satu baris per sesi.
- runId: ID sesi. Sama dengan kolom runId di bacaan.csv.
- mode: dataset (durasi tetap) atau eksplorasi (berhenti manual; tidak pernah disertakan di paket).
- samplingDetik: durasi sampling yang diminta. samplingTerekam: bacaan sampling yang dikonfirmasi.
- purgeDetik: bacaan purge yang terekam. Panjangnya berbeda bila purge berhenti saat sensor pulih.
- kelengkapan: complete bila semua detik sampling terekam.
- labelPengamat: penilaian manusia (Segar/Waspada/Berjamur), kosong bila belum dinilai.
- valid: tidak bila sesi ditandai tidak valid oleh operator.
- puncakDelta_mqX: kenaikan tertinggi kanal selama sampling dibanding bacaan sampling pertama (mV).

bacaan.csv: satu baris per 10 detik (median tiap kanal); sesi lama tetap satu baris per detik.
- mq2..mq9: tegangan keluaran sensor dalam mV dari ADS1115. Bukan konsentrasi gas.
- status: klasifikasi alat (rasio terhadap baseline), indikasi prototipe, bukan penilaian keamanan pangan.
- phase: SAMPLING atau PURGE. elapsed: detik awal baris sejak fase sampling dimulai. span: jumlah detik dalam baris (kosong = 1).

foto.csv: daftar foto sampel. Gambar tetap di Firestore akun dan tidak diunduh di paket ini.
`;

// Downscale in the browser so a photo fits a Firestore document (≈150 KB JPEG).
export async function compressPhoto(source, maxSide = 960, quality = 0.72) {
  const bitmap = source instanceof Blob ? await createImageBitmap(source) : source;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  let q = quality;
  let data = canvas.toDataURL('image/jpeg', q);
  while (data.length > 380_000 && q > 0.35) data = canvas.toDataURL('image/jpeg', q -= 0.1);
  if (data.length > 380_000) throw Error('Foto terlalu besar setelah dikompres.');
  return data;
}
