// Fits the shipped 3-class guesser from scripts/bundled_supervised_vectors.json (made by
// extract_xlsx_vectors.py) with the same trainer the browser uses, and writes src/supervisedBundled.json.
// Labels: loaves K* are Segar, loaf J4 is Berjamur. No Waspada examples exist in the workbook.
import { readFileSync, writeFileSync } from 'node:fs';
import { classOrder, fitLogistic, predictVector } from '../src/supervisedModel.mjs';

const runs = JSON.parse(readFileSync(new URL('./bundled_supervised_vectors.json', import.meta.url)));
const labelOf = run => (run.sampleId.startsWith('J') ? 'Berjamur' : 'Segar');

// One run per loaf, the earliest, like the in-app trainer, so a loaf measured many times cannot outweigh the rest.
const earliest = new Map();
for (const run of runs) if (!earliest.has(run.sampleId)) earliest.set(run.sampleId, run);
const usable = [...earliest.values()].map(run => ({ ...run, label: labelOf(run) }));
const classes = classOrder.filter(name => usable.some(item => item.label === name));
const fitted = fitLogistic(usable, classes);

// Fresh loaves held out one at a time (the lone mold loaf stays in training: it cannot be held out and still taught).
const fresh = usable.filter(item => item.label === 'Segar');
const freshFalseAlarm = fresh.filter(item => predictVector(item.vector,
  fitLogistic(usable.filter(other => other.sampleId !== item.sampleId), classes)).label !== 'Segar').length;
const moldRuns = runs.filter(run => labelOf(run) === 'Berjamur');
const moldCaught = moldRuns.filter(run => predictVector(run.vector, fitted).label === 'Berjamur').length;

const model = {
  version: 'supervised-bundled-v1',
  bundled: true,
  ...fitted,
  sampleCount: usable.length,
  runCount: usable.length,
  source: 'csv_final_iot_ronose.xlsx · hari 0–5 = Segar, sampel jamur J4 = Berjamur',
  coverage: Object.fromEntries(classes.map(name => [name, { samples: usable.filter(item => item.label === name).length }])),
  check: { freshLoaves: fresh.length, freshFalseAlarm, moldRuns: moldRuns.length, moldCaught },
};
writeFileSync(new URL('../src/supervisedBundled.json', import.meta.url), `${JSON.stringify(model)}\n`);
console.log(JSON.stringify({ classes, ...model.coverage, ...model.check }));
