const levels = [414,390,280,312,238,331];
const sample = [492,438,304,344,261,355];
const trace = [417,424,418,433,427,441,439,452,448,456,453,461,448,469,477,468,483,478,495,488,504,499,514,495,492];

const channels = ['mq3','mq2','mq4','mq5','mq8','mq9'];

export function demoRows() {
  const end = Date.parse('2026-12-06T03:40:00Z');
  return Array.from({ length:97 }, (_, i) => {
    const time = new Date(end-(96-i)*900_000).toISOString();
    const status = i < 79 ? 'Segar' : 'Waspada';
    const readings = i === 96 ? sample : levels.map((base,j) => j === 0 && i >= 72 ? trace[i-72] : base+((i*7+j*11)%17)+Math.max(0,i-69)*(j%3+1));
    if (i === 84) readings[0] = null;
    return { time, device:'DEMO-01', source:'demo', status: i === 84 ? null : status, unit:'ADC',
      ...Object.fromEntries(channels.map((key, j) => [key, readings[j]])) };
  });
}

export const demoBaseline = Object.fromEntries(channels.map((key, index) => [key, levels[index]]));

export function seedDemo(db,insert) {
  if (db.prepare("SELECT 1 FROM readings WHERE source='demo' LIMIT 1").get()) return;
  db.exec('BEGIN');
  try {
    db.prepare("INSERT INTO baselines VALUES ('demo','DEMO-01',?,?,?,?,?,?)").run(...levels);
    for (const row of demoRows()) insert.run(row.time, row.device, row.source, row.status, ...channels.map(key => row[key]));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
