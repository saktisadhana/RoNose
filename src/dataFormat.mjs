const columns = ['time','device','source','status','mq3','mq2','mq4','mq5','mq8','mq9','unit','phase','session','condition','trial','elapsed','sampleId','breadType','storageDays'];

export function exportCsv(rows) {
  const cell = value => {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [columns.join(','), ...rows.map(row => columns.map(field => cell(row[field])).join(','))].join('\r\n') + '\r\n';
}

export function readingWindow(source, hours, rows, baseline = null, capped = false) {
  const end = rows.at(-1)?.time ?? null;
  const start = end ? new Date(Date.parse(end) - Number(hours) * 3_600_000).toISOString() : null;
  const visible = start ? rows.filter(row => row.time >= start) : [];
  const units = new Set(visible.map(row => row.unit));
  return { source, hours: Number(hours), start, end, unit: units.size === 1 ? visible.at(-1).unit : null,
    baseline, rows: visible, truncated: capped && rows[0]?.time >= start };
}
