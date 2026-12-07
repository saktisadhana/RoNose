import express from 'express';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { seedDemo } from './db/demo.mjs';
import { exportCsv } from './src/dataFormat.mjs';
import { usbConditions, validSample } from './src/sampleMeta.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const channels = ['mq3', 'mq2', 'mq4', 'mq5', 'mq8', 'mq9'];
const statuses = ['Segar', 'Waspada', 'Berjamur'];
const sources = ['demo', 'device'];
const ranges = [1, 6, 24];
const deviceSessionRangeHours = 3 / 60;

function openDatabase() {
  const path = resolve(process.env.RONOSE_DB || resolve(root, 'data/ronose.sqlite'));
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 4000');
  db.exec(readFileSync(resolve(root, 'db/schema.sql'), 'utf8'));
  const insert = db.prepare(`INSERT INTO readings (time, device, source, status, ${channels.join(',')}) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`);
  seedDemo(db, insert);
  const findLatest = db.prepare('SELECT time FROM readings WHERE source=? ORDER BY time DESC LIMIT 1');
  const findReadings = db.prepare(`SELECT r.*, coalesce(d.unit,'ADC') AS unit, d.phase, d.session, d.condition, d.trial, d.elapsed,
      s.sampleId, s.breadType, s.storageDays
    FROM readings r LEFT JOIN device_reading_details d ON r.source='device' AND r.time=d.time AND r.device=d.device
    LEFT JOIN reading_samples s ON d.time=s.time AND d.device=s.device
    WHERE r.source=? AND r.time>=? ORDER BY r.time, r.device`);
  const insertDetails = db.prepare('INSERT INTO device_reading_details (time, device, unit, phase, session, condition, trial, elapsed) VALUES (?,?,?,?,?,?,?,?)');
  const insertSample = db.prepare('INSERT INTO reading_samples (time,device,sampleId,breadType,storageDays) VALUES (?,?,?,?,?)');
  const findBaseline = db.prepare('SELECT mq3,mq2,mq4,mq5,mq8,mq9 FROM baselines WHERE source=? AND device=?');

  return {
    add({ time, device, status, values, unit, serial, sample }) {
      db.exec('BEGIN');
      try {
        const { changes } = insert.run(time, device, 'device', status, ...channels.map(key => values[key]));
        if (changes && unit === 'mV') insertDetails.run(time, device, unit, serial?.phase ?? null, serial?.session ?? null, serial?.condition ?? null, serial?.trial ?? null, serial?.elapsed ?? null);
        if (changes && sample) insertSample.run(time, device, sample.id, sample.breadType, sample.storageDays);
        db.exec('COMMIT');
        return changes;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    read(source, hours) {
      const end = findLatest.get(source)?.time ?? null;
      const start = end ? new Date(Date.parse(end) - hours * 3_600_000).toISOString() : null;
      const rows = start ? findReadings.all(source, start) : [];
      const latest = rows.at(-1);
      const units = new Set(rows.map(row => row.unit));
      const unit = units.size === 1 ? latest.unit : null;
      const baseline = unit === 'ADC' && rows.every(row => row.device === latest.device)
        ? findBaseline.get(source, latest.device) ?? null
        : null;
      return { source, hours, start, end, unit, baseline, rows };
    },
    close: () => db.close(),
  };
}

function parseReading(body) {
  const { time, device, values, status = null, unit = 'ADC', serial, sample } = body ?? {};
  const zoned = typeof time === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(time);
  if (!zoned || !Number.isFinite(Date.parse(time))) return null;
  const day = new Date(`${time.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== time.slice(0, 10)) return null;
  if (typeof device !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(device)) return null;
  if (status !== null && !statuses.includes(status)) return null;
  if (unit !== 'ADC' && unit !== 'mV') return null;
  if (!values || !channels.every(key => values[key] === null || (Number.isSafeInteger(values[key]) && values[key] >= 0 && (unit === 'ADC' || values[key] <= 6144)))) return null;
  if (serial !== undefined) {
    if (unit !== 'mV' || !serial || !['SAMPLING','PURGE'].includes(serial.phase) || !usbConditions.includes(serial.condition)) return null;
    const bounded = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    if (!bounded(serial.session, 1, 2_147_483_647) || !bounded(serial.trial, 1, 2_147_483_647) || !bounded(serial.elapsed, 0, 119)) return null;
  }
  if (sample !== undefined && (!serial || !validSample(sample, serial.condition))) return null;
  return { time: new Date(time).toISOString(), device, status, values, unit, serial, sample };
}

export function createApp({ serveBuild = false } = {}) {
  const store = openDatabase();
  const app = express();
  app.disable('x-powered-by');
  app.enable('strict routing');
  app.locals.closeDatabase = store.close;
  app.use((req, res, next) => {
    if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.get('host') ?? '')) {
      return res.status(403).json({ error: 'Akses hanya dari alamat lokal.' });
    }
    res.set('X-Content-Type-Options', 'nosniff');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });

  app.get(['/api/readings', '/api/export.csv'], (req, res) => {
    const source = req.query.source ?? 'demo';
    const hours = Number(req.query.hours ?? 6);
    if (!sources.includes(source) || !(ranges.includes(hours) || (source === 'device' && hours === deviceSessionRangeHours))) {
      return res.status(400).json({ error: 'Sumber atau rentang waktu tidak didukung.' });
    }
    const data = store.read(source, hours);
    if (req.path.toLowerCase() === '/api/readings') return res.json(data);
    const range = hours === deviceSessionRangeHours ? '3menit' : `${hours}jam`;
    return res.attachment(`ronose-${source}-${range}.csv`).send(exportCsv(data.rows));
  });

  app.post('/api/readings', express.json({ limit: '8kb' }), (req, res) => {
    if (!req.is('application/json')) return res.status(415).json({ error: 'Gunakan application/json.' });
    const reading = parseReading(req.body);
    if (!reading) return res.status(400).json({ error: 'Periksa waktu ISO 8601, ID alat, status, satuan, nilai enam kanal, dan metadata sesi.' });
    if (!store.add(reading)) return res.status(409).json({ error: 'Data pada waktu itu sudah tersimpan.' });
    return res.status(201).json({ time: reading.time, device: reading.device });
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan.' }));
  if (serveBuild) app.use(express.static(resolve(root, 'dist')));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 413) return res.status(413).json({ error: 'Payload terlalu besar.' });
    if (error.status === 400) return res.status(400).json({ error: 'JSON tidak valid.' });
    console.error(error.message);
    return res.status(500).json({ error: 'Penyimpanan tidak dapat diakses.' });
  });
  return app;
}
