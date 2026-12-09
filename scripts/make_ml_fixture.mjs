// Builds ml-service/tests/fixtures/parity.json from the JS training code (the reference).
// ml-service/tests/test_parity.py replays it through the Python port; test/ml-fixture.test.mjs fails
// when the committed file no longer matches what the JS produces. Regenerate with:
//   node scripts/make_ml_fixture.mjs
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compareWithReference, fitReferenceModel } from '../src/dayZeroReference.mjs';
import { sensors } from '../src/readings.mjs';
import { predictSupervised, supervisedCandidates, trainSupervised } from '../src/supervisedModel.mjs';

const keys = sensors.map(({ key }) => key);

// A 60 s run whose seconds 0-9 sit at 1000 mV and seconds 50-59 at 1000 + rise, so its features equal `rise`.
const rowsFor = (sampleId, runId, rise, status = 'Segar') => Array.from({ length: 60 }, (_, elapsed) => ({
  device: 'ronose-usb', source: 'device', breadType: 'Roti tawar', sampleId, runId, unit: 'mV',
  phase: 'SAMPLING', status, elapsed,
  ...Object.fromEntries(keys.map((key, i) => [key, elapsed >= 50 ? 1000 + rise[i] : 1000])),
}));

let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
// Last channel has the same mean for every class and little spread, so it exercises the std floor.
const around = base => base.map((value, i) => Math.round(value + (random() - 0.5) * (i === 5 ? 20 : 80)));

const bases = {
  Segar: [10, -20, 30, 40, -10, 5],
  Waspada: [120, 60, 150, 200, 80, 5],
  Berjamur: [400, 300, 520, 610, 350, 5],
};

export async function buildFixture() {
  seed = 7;
  const loaves = [
    ['Segar', 'S1', 'Segar'], ['Segar', 'S2', 'Segar'], ['Segar', 'S3', 'Waspada'], ['Segar', 'S4', 'Segar'],
    ['Waspada', 'W1', 'Waspada'], ['Waspada', 'W2', 'Segar'], ['Waspada', 'W3', 'Waspada'],
    ['Berjamur', 'M1', 'Berjamur'], ['Berjamur', 'M2', 'Berjamur'], ['Berjamur', 'M3', 'Waspada'], ['Berjamur', 'M4', 'Berjamur'],
  ].map(([label, sampleId, status], i) => ({ label, sampleId, status, runId: `run-${sampleId}`, time: `t${String(i).padStart(2, '0')}`, rise: around(bases[label]) }));

  const runs = loaves.map(({ sampleId, runId, time }) => ({
    id: runId, sampleId, condition: 'Roti hari ke-0', time, breadType: 'Roti tawar', mode: 'dataset', samplingSeconds: 60,
  }));
  const notes = Object.fromEntries(loaves.map(({ runId, label }) => [runId, { label }]));
  const rowsByRun = Object.fromEntries(loaves.map(({ sampleId, runId, rise, status }) => [runId, rowsFor(sampleId, runId, rise, status)]));
  const trained = await trainSupervised(supervisedCandidates(runs, notes), notes, async id => rowsByRun[id]);

  const probes = ['Segar', 'Waspada', 'Berjamur', 'Segar'].map(label => around(bases[label]));
  probes.push([200, 150, 250, 300, 150, 5]); // between classes
  const supervised = {
    examples: loaves.map(({ runId, sampleId, label, rise, status }) => ({ runId, sampleId, label, features: rise, firmwareStatus: status })),
    expected: trained.model,
    probes: probes.map(features => {
      const rows = rowsFor('P', 'p', features);
      return { features, label: predictSupervised(rows[59], rows, trained.model).label };
    }),
  };

  const dayLoaves = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6'].map(sampleId => ({
    sampleId, runId: `day-${sampleId}`, rise: around([-5, -40, 320, 300, 690, 180]),
  }));
  const { model, heldOutScores } = fitReferenceModel(dayLoaves.map(({ sampleId, runId, rise }) => rowsFor(sampleId, runId, rise)));
  const dayZero = {
    examples: dayLoaves.map(({ sampleId, runId, rise }) => ({ runId, sampleId, features: rise })),
    expected: { ...model, heldOutScores },
    probes: [around([-5, -40, 320, 300, 690, 180]), around(bases.Berjamur), [0, 0, 0, 0, 0, 0]].map(features => {
      const rows = rowsFor('P', 'p', features);
      const { kind, score } = compareWithReference(rows[59], rows, model);
      return { features, kind, score };
    }),
  };
  return { supervised, dayZero };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = new URL('../ml-service/tests/fixtures/parity.json', import.meta.url);
  writeFileSync(file, `${JSON.stringify(await buildFixture(), null, 1)}\n`);
  console.log(`Wrote ${file.pathname}`);
}
