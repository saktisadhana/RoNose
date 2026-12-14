"""Turn the lab workbook (one sheet per storage day, 21-column blocks) into one 6-channel feature
vector per sampling run, the same vector src/dayZeroReference.mjs builds in the browser:
last 10 s minus first 10 s of the first 60 sampling seconds (10 s frames at 0 and 50 s, or per-second rows).

    python3 scripts/extract_xlsx_vectors.py workbook.xlsx scripts/bundled_supervised_vectors.json
"""
import json
import sys

import numpy as np
import openpyxl

CHANNELS = ['mq3', 'mq2', 'mq4', 'mq5', 'mq8', 'mq9']
COLUMNS = ['time', 'device', 'source', 'status', *CHANNELS, 'unit', 'phase', 'session', 'condition', 'trial',
           'elapsed', 'sampleId', 'breadType', 'storageDays', 'runId', 'span']
WIDTH = len(COLUMNS)


def sheet_rows(ws):
    rows = list(ws.iter_rows(values_only=True))
    header = next(i for i, r in enumerate(rows) if r and isinstance(r[0], str) and r[0].lower() == 'time')
    for start in range(0, len(rows[header]), WIDTH + 1):
        if rows[header][start] is None:
            continue
        for r in rows[header + 1:]:
            block = r[start:start + WIDTH]
            if len(block) == WIDTH and block[0] is not None:
                yield dict(zip(COLUMNS, block))


def vector(rows):
    rows = sorted((r for r in rows if r['elapsed'] < 60), key=lambda r: r['elapsed'])
    if any(r['span'] is not None for r in rows):
        first = [r for r in rows if r['elapsed'] == 0]
        last = [r for r in rows if r['elapsed'] == 50]
        if len(first) != 1 or len(last) != 1 or first[0]['span'] != 10 or last[0]['span'] != 10:
            return None
        return [float(last[0][c] - first[0][c]) for c in CHANNELS]
    if sorted(r['elapsed'] for r in rows) != list(range(60)):
        return None
    return [float(np.median([r[c] for r in rows[50:]]) - np.median([r[c] for r in rows[:10]])) for c in CHANNELS]


def main(source, target):
    runs = {}
    for ws in openpyxl.load_workbook(source, read_only=True, data_only=True):
        for row in sheet_rows(ws):
            if row['phase'] == 'SAMPLING' and row['device'] == 'ronose-usb' and row['unit'] == 'mV':
                runs.setdefault(row['runId'], []).append(row)
    out = []
    for run_id, rows in runs.items():
        v = vector(rows)
        if v is None:
            continue
        head = min(rows, key=lambda r: r['elapsed'])
        out.append({'runId': run_id, 'sampleId': head['sampleId'], 'condition': head['condition'], 'storageDays': head['storageDays'],
                    'time': head['time'], 'firmwareStatus': max(rows, key=lambda r: r['elapsed'])['status'], 'vector': v})
    out.sort(key=lambda item: item['time'])
    json.dump(out, open(target, 'w'), indent=0)
    print(f'{len(out)} runs, {len({item["sampleId"] for item in out})} loaves -> {target}')


if __name__ == '__main__':
    main(*sys.argv[1:3])
