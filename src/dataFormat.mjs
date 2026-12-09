export const csvColumns = ['time','device','source','status','mq3','mq2','mq4','mq5','mq8','mq9','unit','phase','session','condition','trial','elapsed','sampleId','breadType','storageDays','runId','span'];

export function csvTable(fields, rows, sep = ',') {
  const special = new RegExp(`["${sep}\\r\\n]`);
  const cell = value => {
    const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value ?? '');
    return special.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [fields.join(sep), ...rows.map(row => fields.map(field => cell(row[field])).join(sep))].join('\r\n') + '\r\n';
}

export const exportCsv = (rows, sep = ',') => csvTable(csvColumns, rows, sep);

export function downloadText(text, filename, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const downloadReadings = (rows, filename, sep = ',') => downloadText(exportCsv(rows, sep), filename);

export function readingWindow(source, hours, rows, baseline = null, capped = false) {
  const end = rows.at(-1)?.time ?? null;
  const start = end ? new Date(Date.parse(end) - Number(hours) * 3_600_000).toISOString() : null;
  const visible = start ? rows.filter(row => row.time >= start) : [];
  const units = new Set(visible.map(row => row.unit));
  return { source, hours: Number(hours), start, end, unit: units.size === 1 ? visible.at(-1).unit : null,
    baseline, rows: visible, truncated: capped && rows[0]?.time >= start };
}
