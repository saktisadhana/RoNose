"""Audit a RoNose day-0 ZIP and fit the browser reference using the same JavaScript as inference."""

import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import io
import json
from pathlib import Path
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / 'src/dayZeroModel.json'
CHANNELS = ('mq3', 'mq2', 'mq4', 'mq5', 'mq8', 'mq9')
FIELDS = ('time', 'device', 'source', 'status', *CHANNELS, 'unit', 'phase', 'condition', 'elapsed',
          'sampleId', 'breadType', 'storageDays', 'runId')
FIT = '''
import { readFileSync } from 'node:fs';
import { fitReferenceModel, compareWithReference } from './src/dayZeroReference.mjs';
const runs = JSON.parse(readFileSync(0, 'utf8'));
const fit = fitReferenceModel(runs);
const replay = runs.map(rows => compareWithReference(rows.at(-1), rows, fit.model));
console.log(JSON.stringify({ ...fit, replay }));
'''


def load_archive(path):
    groups = defaultdict(dict)
    raw_count = 0
    with zipfile.ZipFile(path) as archive:
        for entry in sorted(archive.infolist(), key=lambda entry: entry.filename):
            if entry.is_dir() or not entry.filename.lower().endswith('.csv'):
                continue
            with archive.open(entry) as raw, io.TextIOWrapper(raw, encoding='utf-8-sig', newline='') as file:
                reader = csv.DictReader(file)
                if not set(FIELDS).issubset(reader.fieldnames or []):
                    raise ValueError(f'{entry.filename}: missing required columns')
                for row in reader:
                    raw_count += 1
                    if None in row or any(row[field] is None for field in FIELDS):
                        raise ValueError(f'{entry.filename}:{reader.line_num}: malformed CSV row')
                    if not row['runId'] or row['condition'] != 'Roti hari ke-0' or row['phase'] not in ('SAMPLING', 'PURGE'):
                        raise ValueError(f'{entry.filename}:{reader.line_num}: expected a named day-0 run and phase')
                    elapsed = int(row['elapsed'])
                    if elapsed < 0:
                        raise ValueError(f'{entry.filename}:{reader.line_num}: negative elapsed')
                    previous = groups[row['runId']].setdefault(elapsed, row)
                    if previous != row:
                        raise ValueError(f'Conflicting rows in run {row["runId"]} at elapsed {elapsed}')
    runs = [list(dict(sorted(group.items())).values()) for group in groups.values()]
    return sorted(runs, key=lambda rows: (rows[0]['sampleId'], rows[0]['runId'])), raw_count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    action = parser.add_mutually_exclusive_group()
    action.add_argument('--write-model', action='store_true', help='Update src/dayZeroModel.json')
    action.add_argument('--check', action='store_true', help='Check the bundled model reproduces from this ZIP')
    args = parser.parse_args()
    try:
        runs, raw = load_archive(args.archive)
        sampling = [[row for row in rows if row['phase'] == 'SAMPLING'] for rows in runs]
        # Do not send status, time, storage age, or condition to the fitter as input features.
        js_rows = [[{**{key: row[key] for key in ('device', 'source', 'breadType', 'sampleId', 'runId', 'unit', 'phase')},
                     'elapsed': int(row['elapsed']), **{key: int(row[key]) for key in CHANNELS}}
                    for row in rows] for rows in sampling]
        result = subprocess.run(['node', '--input-type=module', '-e', FIT], cwd=ROOT,
                                input=json.dumps(js_rows), text=True, encoding='utf-8', capture_output=True)
        if result.returncode:
            raise ValueError(result.stderr.strip())
        fit = json.loads(result.stdout)
        model_json = json.dumps(fit['model'], ensure_ascii=False, separators=(',', ':')) + '\n'
        if args.check and MODEL.read_text(encoding='utf-8') != model_json:
            raise ValueError('Reference model does not match the bundle.')
        if args.write_model:
            MODEL.write_text(model_json, encoding='utf-8', newline='\n')
        unique = sum(map(len, runs))
        report = {
            'archiveSha256': hashlib.sha256(args.archive.read_bytes()).hexdigest(),
            'rawRows': raw, 'uniqueRows': unique, 'duplicateRows': raw - unique,
            'samplingRows': sum(map(len, sampling)), 'excludedPurgeRows': unique - sum(map(len, sampling)),
            'recordedStorageDays': dict(Counter(rows[0]['storageDays'] for rows in runs)),
            'firmwareStatusesDuringSampling': dict(Counter(row['status'] for rows in sampling for row in rows)),
            'cutoff': fit['model']['cutoff'], 'runs': [
                {'sample': rows[0]['sampleId'], 'samplingRows': len(rows),
                 'heldOutCalibrationScore': round(score, 4), 'inSampleReplay': replay['kind']}
                for rows, score, replay in zip(sampling, fit['heldOutScores'], fit['replay'], strict=True)
            ],
        }
        print(json.dumps(report, indent=2))
    except (OSError, ValueError, zipfile.BadZipFile, csv.Error) as error:
        parser.exit(1, f'{error}\n')


if __name__ == '__main__':
    main()
