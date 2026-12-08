# RoNose design brief

## Overview

Operator bench for the IoT lab team. The chart is the main instrument: inspect a particular recorded sample and see its distance from the clean-air reference. A Material 3 tonal worksheet carries the context and log; a single ink-blue measurement bay groups the plot and its input bank. No Figma dependency. ENERGY 2 / RHYTHM 3 / MOTION 2.

## Colors

- `src/material-theme.css` defines light and dark Material 3 Tonal Spot roles derived from the existing seafoam `#87E4CD`. The worksheet follows the OS color scheme; surface tones replace unnecessary borders and shadows. `Ekspor CSV` is the single filled page action.
- The instrument bay stays `#111E28` in both themes so the seafoam trace reads first. A dashed neutral line identifies the clean-air reference. Amber, coral, and green mark sample classification, never a value threshold.

## Typography

Manrope for body, labels, and controls. The user-approved Bitcount display face is for page headings, card titles, and the one hero value per card (firmware label, agreement count); never for sentences or table cells. IBM Plex Mono is reserved for timestamp scales, readings, counts, and device IDs. Nothing below 12 px; body line-height at least 1.4. Cards use 28 px padding and 24 px gaps (20 px on phones); sections sit 40 px apart.

## Layout

1. **Sample state first.** Show the last reported classification and when it was recorded. Label its source; don't imply that the readings are current without a confirmed cadence or heartbeat.
2. **Show all six responses first.** Draw six directly labeled lanes on one time axis and one numeric scale. In ΔADC mode use only channels with a stored baseline. Separate trace segments at known gaps; never interpolate missing readings or imply that equal counts mean equal gas concentration. The sample slider synchronizes the vertical cursor and exact readouts across all lanes.
3. **Drill into one channel without losing the timestamp.** Open a lane or switch to `Per kanal` for numeric axes, minimum/maximum, and the baseline and raw ADC readout. The detailed view keeps the ruled sensor input bank. The file/export log remains distinct from the plot.

## Components

- Use a word and a non-color cue for **Segar**, **Waspada**, and **Berjamur**. Record freshness and connectivity separately from classification. For a stale or disconnected device, mark the last status as historical; never quietly show a stale `Segar` as current.
- Implement loading, no sample, missing baseline, and error states. Calibration, freshness, and offline/reconnecting require device evidence and have no fabricated state. Do not represent missing values as zero or unclassified measurements as fresh bread.
- Keep **Kontrol akuisisi** separate from **Status sampel** in the device view. Fill sample ID, observation condition, storage duration, bread type, and repeat before starting. Lock the draft during sampling and purge. Confirm phase from the device and count rows acknowledged by the active backend, not from elapsed time. During purge, retain the last sampling classification with a label that identifies it as such.
- **Status sampel** shows a *Perbandingan* table for the session on screen: Alat (firmware rule), Pengamat (editable), Model ML (3-class guess or why there is none). A disagreement gets one sentence saying the observer label is what trains the model. The day-0 similarity check is a context line, not a verdict.
- **Model** (cloud only, `#model`) is the single place that explains ML: a four-step pipeline (Beri label → Sesi layak → 3 roti per label → Model aktif) with per-label bars, then one card per model stating the question it answers. Model agreement is shown as `cocok n/N` sessions with the loaf held out and the firmware count beside it, never as "akurasi"; below 20 loaves a warning says the number is not yet an accuracy. Each labelled row in Sesi says whether and why ML uses it; the Sesi header chip and a floating pill report pending, training, and the result.
- Label and Valid save on change with an 8 s *Batalkan* snackbar; several sessions can be labelled at once. On phones the Sesi table becomes one card per session, label first.
- The hosted sign-in screen uses one tonal panel to keep account choices separate from the instrument. It keeps the worksheet typography and reserves the filled action for the selected form. No illustration or decorative animation. ENERGY 1 / RHYTHM 1 / MOTION 1 on this screen only.
- Keep keyboard focus visible, support touch, and avoid hover-only details. Honor reduced motion; live updates should not flash, steal focus, or shift the page.
- On narrow screens, an explicit pointer selection may take the viewer back to an off-screen chart. Keyboard selection keeps focus on the sensor. The focused sample slider exposes the timestamp, raw ADC, and available delta in a separate text description and live readout.

## Motion

- One 420 ms left-to-right sweep reveals stored geometry when the source, channel, window, or representation changes. The comparison reveal starts at the same time coordinate in every lane, even for a trace with gaps. Scrubbing moves only the time cursor and readouts. The sweep is not live acquisition.
- A short classification ink transition and control feedback acknowledge the user's action. No scroll choreography.
- User-approved interface motion lives in `src/motion.css`. The authored moment: opening a workspace settles its heading and cards into place (rise, blur-to-sharp, 640 ms expo-out, 70 ms stagger). Supporting feedback: the chosen-pill indicator glides, pressed controls dip to 97%, notices drop in, dialogs pop, phase progress fills, and the phase-chip dot breathes only while the board reports a live link. On Model the pipeline steps rise in sequence, the track and per-label bars fill, and the current step pulses; a changed ML note or disagreement sentence glows once where it landed. Sensor values never animate or count up. Everything is gated by `prefers-reduced-motion` and the Pengaturan "Animasi latar" switch (`<html data-motion>`). The user-approved Threads backdrop (React Bits, MIT + Commons Clause) is decorative, loads after idle, and stays outside the instrument bay. It is not loaded with reduced motion enabled or when `settings.motion === 'off'`. The static plot and the same inspection controls remain available.

## Do's and Don'ts

- **Do** prioritize readable labels, stable numeric alignment, honest axes, and one clear next step for a state that needs attention.
- **Don't** add marketing sections, stock photography, decorative gauges, novelty motion, or placeholder KPIs to the monitoring view.
- **Don't** add food safety verdicts, invented thresholds, gas concentration units, model accuracy claims from small samples, or safety assurances. Display only what the telemetry and project evidence support.
- **Before calling a UI done**, check actual screenshots at 390, 768, and 1440 px plus a short phone viewport. Exercise state transitions and verify chart labels, text alternative, focus, contrast, and whether recorded gaps stay visible.
