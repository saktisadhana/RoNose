# RoNose Lembar Akuisisi — MVP Plan

> **For Hermes:** Cut-down version of `2026-12-07_225847-roonose-data-gathering.md`. Implement as test-first slices after approval. Preserve the existing dashboard, USB V1–V4 operation, Blynk capture and local SQLite mode. Do not edit `Project Context/` or deploy during plan mode.

**Goal:** In cloud mode, a new bread sample gets a unique ID on **Mulai sesi** without typing, the same sample can be measured again on a later day under the same ID, and every run's readings can be reviewed and exported with an honest count of what was confirmed.

**Out of scope for MVP:** everything not listed under the five steps below (see *Deferred*).

## Decisions that differ from the full plan

| Full plan | MVP | Why |
| --- | --- | --- |
| Lift capture into provider/hook | Keep `UsbControls` mounted; switch views with the `hidden` attribute | `App.jsx` already does this for the source toggle (`hidden={source !== 'device'}`). Port survives without new state plumbing. |
| 4 views (Antrean, Sampel, Sesi, Data mentah) | 2 views: **Monitoring** and **Sesi** (run table + selected-run raw table) | Sesi + raw detail is what review and export need. |
| Server-enforced repeat/attempt numbering | Operator keeps the **Ulangan ke-** field, prefilled by **Ulangi sampel** | Firestore web transactions cannot run queries. Sesi table flags duplicate sample + condition + trial instead. |
| Run status writes (`reserved → capturing → complete`) | Runs are create-only; status derived from confirmed reading count | No update rules, no state drift. 0 = *Tidak dimulai*, 1–119 = *Tidak lengkap*, 120 = *Lengkap*. |
| `firestore.indexes.json` for runId + elapsed | Deterministic reading ID `${runId}_${elapsed}`, query `where('runId','==',id)` only, sort client-side | Single-field equality uses the automatic index. Create-only rule makes duplicates fail by itself. |
| SQLite parity, Blynk arming, paste rows, XLSX, notes/exclusion | Deferred | Local and Blynk modes keep their current behavior (typed ID / unassigned rows). |

## Data model (cloud only, under `users/{uid}`)

- `sampleSeries/default`: `{ prefix: 'H', next: 201 }`. Created once by the operator (prefix + start number form). Before creating, query `readings` for any `sampleId` in `[prefix, prefix + '')` with `limit(1)`; if found, ask for another prefix.
- `samples/{sampleId}`: `{ breadType, createdAt }`. Create-only. `breadType` lives here because it is a property of the physical piece.
- `runs/{runId}`: `{ sampleId | null, condition, trial, storageDays | null, breadType | null, createdAt }`. Create-only. `storageDays` and `condition` are per run because they change between days. Control run: `sampleId: null`.
- `readings/{id}`: unchanged shape plus optional `runId`. Linked rows use `id = runId + '_' + elapsed`. Legacy rows (auto-ID, no `runId`) stay valid and readable.

`runId = crypto.randomUUID()`, generated once per **Mulai sesi** click and kept until START succeeds or fails, so a retried reservation finds its own run instead of creating a second one.

### Reservation transaction (no serial I/O inside the callback)

1. `get(runs/runId)`: if it exists, return it (same intent, retried).
2. New sample: `get(sampleSeries/default)`, `sampleId = prefix + next`, write `samples/{sampleId}`, update series `next + 1`.
   Existing sample: `get(samples/{sampleId})`, fail if missing.
   Control: no sample.
3. Create `runs/{runId}` with the frozen metadata.

Only after the transaction resolves: `session.start(condition, trial)`. Rejected or offline transaction ⇒ no command sent, error shown. A committed run that never starts simply shows *Tidak dimulai* in Sesi; its ID is never reused.

### Rules sketch (verify every line in the emulator)

```
match /users/{uid}/sampleSeries/{seriesId} {
  allow get: if owns(uid);
  allow create: if owns(uid) && validSeries(request.resource.data);
  allow update: if owns(uid) && request.resource.data.prefix == resource.data.prefix
    && request.resource.data.next == resource.data.next + 1
    && existsAfter(/databases/$(database)/documents/users/$(uid)/samples/$(resource.data.prefix + string(resource.data.next)));
  allow delete: if false;
}
match /users/{uid}/samples/{sampleId} {
  allow get: if owns(uid);
  allow list: if owns(uid) && request.query.limit <= 500;
  allow create: if owns(uid) && validSampleDoc(sampleId, request.resource.data);
  allow update, delete: if false;
}
match /users/{uid}/runs/{runId} {
  allow get: if owns(uid);
  allow list: if owns(uid) && request.query.limit <= 500;
  allow create: if owns(uid) && validRun(request.resource.data)
    && (request.resource.data.sampleId == null
        || existsAfter(/databases/$(database)/documents/users/$(uid)/samples/$(request.resource.data.sampleId)));
  allow update, delete: if false;
}
// readings: hasOnly(fields.concat(['runId'])); when 'runId' in d:
//   id == d.runId + '_' + string(d.elapsed)
//   && get(run).data.sampleId == d.sampleId && .condition == d.condition && .trial == d.trial
```

Every list query must carry `limit()` (existing rule pattern), including `getCountFromServer`.

## Steps

### 1. Reservation logic, pure and tested
- New `src/acquisition.mjs`: `planReservation(draft, { series, sample, run })` returns the writes to make (or the existing run) and `runState(confirmedCount)` returns `'none' | 'partial' | 'complete'`.
- New `test/acquisition.test.mjs`, red first: new sample takes `H201` and series moves to 202; existing sample `H201` on day 3 after day 2 keeps `H201`; control has no sample; existing run ⇒ returned unchanged; missing existing sample ⇒ error; `runState` boundaries 0/119/120.
- `node --test test/acquisition.test.mjs` red, then green.

### 2. Firestore storage and rules
- `src/firebaseBackend.mjs`: add `initSeries`, `reserveRun` (wraps `runTransaction` around `planReservation`), `listSamples`, `listRuns`, `runReadings(runId)`, `sampleReadings(sampleId)`, `countRun(runId)`. `save()` uses `setDoc` with the deterministic ID when `runId` is present; keep `addDoc` otherwise.
- After the 4 s timeout or a permission error on a linked row, `getDoc` the same ID: identical payload ⇒ count as confirmed; different payload ⇒ QC error, never overwrite.
- `firestore.rules` as sketched. `test/firestore-rules.test.mjs`, emulator only:
  - two clients of one owner reserving a new sample at the same time get different IDs;
  - duplicate `samples/{id}` create denied;
  - run with a missing sample denied;
  - linked reading with wrong ID or metadata not matching its run denied;
  - second write to the same `${runId}_${elapsed}` denied;
  - legacy reading without `runId` still accepted;
  - cross-account read/write denied everywhere.

### 3. Start flow in `UsbControls.jsx` (cloud mode only)
- Replace the free **ID sampel** input with: **Sampel baru (ID otomatis)** / **Sampel yang ada** (native `<select>` from `listSamples`) / **Udara bersih (kontrol)** via the existing condition select. First use without a series shows the prefix + start number form.
- `start()`: existing guard (`capture.current`) stays the single-flight lock; set it before `await reserveRun`, clear on failure. Add `runId` to `capture.current` and pass it to `saveReading`.
- Existing first-frame binding (`elapsed=0`, `SAMPLING`, same condition/trial) is unchanged. Mismatched frames keep going to unassigned rows.
- Receipt: **Ulangi sampel** prefills same sample + trial+1 (after complete) or same trial (after incomplete). Nothing auto-starts.
- Local SQLite mode and Blynk mode: unchanged.
- Extend `scripts/check_usb_v4_browser.py` (simulated serial + emulators): new sample gets an ID without typing; double click sends exactly one `START`; rejected reservation sends zero commands; switching to **Sesi** mid-run and back keeps the port and the count.

### 4. Sesi view
- `App.jsx`: `ChoiceGroup` **Monitoring | Sesi** (cloud only), initial view from `location.hash === '#sesi'`. Both views stay mounted, toggled with `hidden`; `UsbControls` stays above both.
- New `src/SessionView.jsx` + styles in `src/console.css` (existing tokens, no new theme):
  - Native `<table>`: time (WIB), sample, condition, trial, storage, confirmed `n/120`, state. Newest first, `limit(100)`. Row flagged when another complete run has the same sample + condition + trial.
  - Selected run: raw table with elapsed, phase, six channels (mV), status. Missing elapsed positions listed as ranges (e.g. `elapsed 41–43 tidak ada`), not interpolated. Valid `0` shown as `0`.
  - Empty, loading and error states. Local table scroll, no page sideways scroll at 390 px.
- Check 390/1440 px, keyboard row selection, light/dark.

### 5. CSV export
- `src/dataFormat.mjs`: append `runId` as the last column (existing column order unchanged). Neutralize formula injection for text cells starting with `=`, `+`, `-`, `@`, tab or CR by prefixing `'`; numeric fields untouched.
- Sesi buttons: **Ekspor sesi** (`runReadings`) and **Ekspor semua sesi sampel** (`sampleReadings`, `limit(5000)`). Show row count before download; if the sample query hits the limit, say so instead of silently truncating.
- `test/dashboard.test.mjs` or new test: `breadType: '=HYPERLINK(...)'` exported as text; `0` stays `0`; missing stays empty.

## Verification before claiming done
- `npm test`, then `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm test` with the emulator running.
- `uv run --no-project --with playwright python scripts/check_usb_v4_browser.py` and the existing `scripts/check_blynk_browser.py` (Blynk must still send zero commands).
- `npx --yes impeccable@4.13.1 detect --json src <local-url>` on the Sesi view.
- One real bench session on RoNose USB V4 before calling it physically verified.

## Deferred (add when operators ask)
Server-enforced repeat/attempt numbers, run notes and exclusion, Antrean queue and paste, Sampel view, SQLite reservation parity, Blynk arming window, XLSX, cursor pagination beyond 100 runs, offline buffering, cross-account sharing.
