# Dashboard verification

## V5 laptop handoff and production release

- Verified release `1796713206110000` (Hosting version `07ec01ab67ac8388`) and active ruleset `6e1b63f7-78da-4c4a-8bb9-a619c26d234c` in `ronose-iot`. Both domains serve `index-4zlmHf9q.js`; all 54 files match the release hashes. The Firebase bootstrap matches the registered web app. The manifest and firmware images return `Cache-Control: no-cache`. The Firebase CLI had no active login, so deployment used the authenticated Google Cloud REST path. The public sign-in screen loaded; authenticated production verification is pending user sign-in. Later local changes were not included in this release.
- Build and Node suite: **38 passed**, no skips with the emulator; isolated Firestore rules: **4 passed**. Main JS: **378.38 kB** versus **414.13 kB** before splitting. Threads, SessionView, SettingsPage, ToolsPage, DatasetDialog and OperatorMode have separate chunks. Only Firestore still exceeds the 500 kB warning threshold.
- Chrome: `check_v5_browser.py` (4 checks) and `check_firebase_browser.py` (5 checks) passed, as did the legacy V4 and Blynk checks. The V5 checks cover the queue, session filter, dataset dialog and Operator focus return. Browser sweeps included light/dark, reduced motion, widths 320/375/390/768/1440 and a 390×600 viewport.
- `check_tools_browser.py`: unsupported browser state, lazy loader, rejected corrupt image, and verified images reaching a mocked port's connect step. Arduino CLI compiled the bundled source for ESP32-C3 (1,058,023 bytes, 80% of program space); `build_firmware_manifest.mjs --check` verified all four image offsets, sizes and SHA-256 values. The board was not flashed.
- `check_warmup_outbox_browser.py`: V5 reported 41 seconds (and zero), cleared on phase change, timeout or disconnect; network loss during a write did not stall capture; 11 queued IDs were confirmed exactly once after reconnect.
- `check_sample_photos_browser.py`: three MQ-5 run dots matched the mV table (20, 40, 60) and day medians; fake camera overlay, JPEG readback, permission fallback and track cleanup passed. Physical camera and real SMS were not tested. Impeccable returned no findings; the Anti-Slop scan flagged two placeholders backed by wrapping labels and four color dots, including indicators paired with text.

## USB V5: session length and exploration

- In cloud mode with RoNose USB V5, the acquisition form offers **Jenis sesi** (Dataset or Eksplorasi). A dataset run takes **Durasi sampling (detik)** (10–600, prefilled from the board's `CONFIG`). An exploration run has no duration and ends only with **Hentikan sampling**. Local SQLite mode and V1–V4 keep the fixed 60 s run.
- Completeness counts confirmed sampling seconds against the run's own length; purge is reported separately because it ends when the sensors recover. Exploration runs get no completeness verdict.
- `scripts/check_v5_browser.py` (emulators + simulated serial) checked: a 5 s duration sends nothing; a double click sends one `START 0 1 12`; 12 sampling + 9 purge seconds are recorded as complete; exploration sends `EXPLORE 0 2` and `STOP` only on request; Sesi shows `12/12 Lengkap` and `7 detik Eksplorasi`. The form did not overflow at 320, 390 and 1440 CSS px.
- `npm test` (31 passed) and the Firestore rules suite in the emulator (4 passed). The existing Firebase, Blynk and USB V4 browser checks still pass, except for the emulator Google popup step, which timed out in headless Chromium. Firmware V5 was not flashed and no physical board was used.

## Lembar Akuisisi MVP

- The Firestore emulator suite passed all 32 checks. It exercised concurrent ID allocation for one account, rejection of invalid or duplicate linked readings, legacy-reading compatibility, and separation across accounts.
- `scripts/check_firebase_browser.py` verified that a rejected reservation sends no serial command and a double click sends one. It recorded a complete run, switched views mid-run without losing the connection, reused the sample on another observation day, and checked a partial run and a reservation with zero confirmed frames. The session CSV contained 2 matching rows with valid zero readings; the sample CSV included both runs (122 rows).
- Chrome checked the worksheet at 320, 390, 768 and 1440 CSS px, in light and dark, with keyboard row selection and table scrolling. The USB V4 and read-only Blynk browser checks also passed. No physical serial port was detected.
- Production Hosting version `d0bb5444dccf9198` served all 11 matching build files and the correct Firebase bootstrap on both domains. The active Firestore ruleset `07c62e83-0701-4c4a-865d-4c9c8754e58b` matched the repo source. A temporary account reserved an ID at start, saved one simulated V4 frame, and reopened it after reload in the worksheet and CSV. The account and its four Firestore collections were cleaned up and verified empty.

## Blynk CSV and local firmware upload

- Firebase Hosting version `6acf1fbdd5e2010c` matched the build on both Hosting domains. Chrome with Firebase emulators verified opt-in CSV capture without a RoNose handshake, rejection of duplicate frames, no command written to the device, and two matching Firestore readings in CSV after reload. The mode selector reflows at 320–1440 CSS px in both themes.
- All 27 Node checks and both Python uploader checks passed. The local uploader window built a real synthetic ESP32-C3 sketch, displayed “Belum diunggah”, and disabled Upload after editing the source. Upload success/failure handling was tested without a physical board. No firmware was flashed during verification.

## USB V4: Wi-Fi setup and pump relay

- Built for ESP32-C3 with USB CDC enabled. A host-side simulation of the sketch exercised relay off during warm-up, calibration, purge and ADC failure; relay on during sampling; timer cutoff with the main loop stalled; and Wi-Fi save, timeout and rollback. This did not exercise a physical relay or access point.
- `npm test` with the Firestore emulator passed all 26 checks. `scripts/check_usb_v4_browser.py` passed on the built app: Blynk warning and locked capture, V3 compatibility, V4 form validation and retry, confirmed status, and no Wi-Fi password in browser requests. Chrome checked 320–1440 px, light/dark and keyboard submit. Impeccable and Unslop Anything returned no findings on the scanned targets.
- Firebase Hosting version `dafcf485ef144a21` served the matching build and sign-in screen at `ronose-iot.web.app`. The alternate `firebaseapp.com` hostname reset the verification connection. Firmware was not flashed; test pumping and Wi-Fi on the bench before acquisition.

## Firebase Hosting and sign-in

- Both `ronose-iot.web.app` and `ronose-iot.firebaseapp.com` served the built entry for Hosting version `5dd715db60467362`; the Hosting config matched the registered `RoNose Web` app. Firestore `(default)` is Standard in Jakarta. The deployed rules source matched `firestore.rules`.
- Production Chrome registered a temporary email account, saved one simulated USB reading to Firestore, signed out and back in, and exported that exact reading in CSV. The temporary account and reading were removed and verified absent. The Google button reached Google's account screen; no real Google account was used and no real SMS was sent.
- `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm test`: 23 passed. `scripts/check_firebase_browser.py` verified invalid credentials, registration, repeat login in a second browser context, password reset, invalid/valid phone codes, and the emulator Google popup. The second browser saw 120 simulated USB rows live and after reload; its CSV matched, demo remained separate, and a different account did not see those rows.
- Reviewed the email and phone form in light and dark at 320, 390, 768, and 1440 CSS px. The browser test checked reflow, visible controls at least 44 px tall, keyboard submit, and focus on the OTP field. Layout uses the existing worksheet type and tonal panel, with one filled action for the active form. Impeccable (source and hosted URL) and Unslop Anything (16 source files) found no issues on scanned targets. Physical USB, real SMS, a completed real Google sign-in, and screen-reader speech were not tested.

## Sample sequencing and observation day 7

- `npm test`: 21 passed. A day-7 frame survived the serial bridge, SQLite, and CSV. The browser decoder rejects day 8, and the transport blocks day 5–7 commands on older firmware.
- Production Chrome with simulated USB V3 saved 120 day-7 readings under `H201`. It then suggested `H202`, set repeat to `1`, and sent no start command. The repeat action restored `H201`; a mismatched run left the draft ID unchanged. Rechecked 320, 390, 768, and 1440 CSS px and both themes; Impeccable and Unslop Anything reported no findings on their scanned targets.
- The ESP32-C3 V3 sketch compiled. It was not flashed or tested on physical hardware. This pass used local SQLite.

## Device acquisition controls

- Production Chrome with simulated Web Serial and an isolated SQLite file: entered sample data during warm-up, calibrated by keyboard, confirmed no idle/calibration writes, started manually, and checked sampling and purge locks. SQLite and CSV each contained 120 readings for the same sample, with observation day and storage duration stored separately. Preparing the next repeat did not send a start command. A mismatched incoming repeat was not given the draft sample ID.
- Reviewed light and dark renders and checked the card at 320, 390, 768, and 1440 CSS px, including a short viewport and reduced motion. No page overflow; measured controls were at least 44 px in each dimension. The action text on its background measured 6.44:1 in light and 7.72:1 in dark.
- `npm test`: 19 passed. Impeccable and Unslop Anything reported no findings on their scanned targets. The ESP32-C3 USB V2 sketch compiled with the Windows prelink override in `README.md`; flashing and acquisition from the physical board were not tested.

## Six-channel comparison

| Anti-Slop gate | Result | Evidence |
| --- | --- | --- |
| Hard gate | PASS | Compared the exact cursor values against the API rows at the first, middle, and last samples. A valid zero is not missing. No delta is drawn for a channel without its own baseline. Chrome at 320, 390, 768, 1024, and 1440 CSS px found no page overflow and measured at least 48 px for the measured controls. The trace contrast against the panel was 11.30:1. |
| Purpose | PASS | Six directly labeled rows share one time axis and one scale. The dashes identify the clean-air reference; the vertical cursor identifies the selected instant. The sensor labels open each detailed trace. No badges, metrics, or lab motifs were added merely as decoration. |
| Liveliness | PASS | The reveal sweeps the same time coordinate across all lanes. Chromium reported scale positions near 0.02, 0.53, and 1.00 at 20, 180, and 410 ms. Reduced motion rendered without a reveal. |
| Craft and resilience | PASS | Keyboard and touch moved the shared cursor; opening MQ-2 and returning to the overview kept the sample index. Raw/delta switched without losing the cursor. Checked the day boundary, CSV download, empty device data, forced error and retry, a partial-baseline fixture, and isolation of separate devices. |

`npm test`: 14 passed. Impeccable found no issues in the source and rendered production scan. Unslop Anything found no unwaived issues in ten source files; the one scoped pointer-plot exception is documented in `.unslop-anything/chart.md` because the native slider provides the same keyboard action. Live hardware and live screen-reader speech were not tested.

## Earlier single-channel pass

## Anti-Slop delivery gate

| Gate | Result | Evidence |
| --- | --- | --- |
| Hard gate | PASS | Chrome checks at 320, 390, 768, 1024, and 1440 px found no page overflow or clipped six-hour tick labels. The cross-midnight endpoints also fit on 320 and 390 px. Enabled controls measured at least 44 px tall. Sampled contrast was 6.67:1 for the warning, 9.34:1 for tick text, and 11.30:1 for the trace against the plot. |
| Purpose | PASS | The dark panel groups the plot and its six inputs. Gridlines mark ADC intervals only inside the axes. A dashed line means the clean-air reference; a dotted line marks an explicit missing sample. The status strip and log stay on the sheet. No decorative status lights or invented metrics. |
| Liveliness | PASS | `DESIGN.md` declares the layout and motion choices. The 420 ms trace reveal was sampled in Chromium at 20, 150, and 410 ms. Scrubbing kept the same animation; reduced motion showed the plot without a reveal. |
| Craft and resilience | PASS | The click-through below ran against the Express production build. The chart and log distinguish missing from zero and simulated from device. The measured delta is raw ADC minus the stored reference, not concentration or a safety verdict. |

## Production click-through

- `Ke konten utama` and `Riwayat` moved to their named destinations. `Ekspor CSV` downloaded five readings for the selected one-hour simulation window and was disabled for empty device data.
- `Simulasi` and `Perangkat` loaded separate sources. Browser-controlled fixtures confirmed historical `Segar` and `Berjamur`, unclassified and multi-device records, a valid zero, and a missing channel without supplying an invented baseline.
- All six channel buttons changed the plotted sensor. The 1-, 6-, and 24-hour controls changed the window; `ADC mentah` and `Δ dari acuan` changed the representation while keeping the sample cursor.
- Slider `Home`, arrows, and `End` selected the first, missing, and last samples. A phone-emulated tap on the plot selected the corresponding reading. The known six-hour demo gap split the SVG path in two.
- The log expanded to 25 rows and collapsed to six. A held request exercised loading. A forced API error exercised `Muat ulang` and recovery through `Coba lagi`.

`npm test`: 12 passed. Impeccable 4.13.1 reported no findings in separate source and rendered-production scans. These are focused checks, not a WCAG conformance claim. Physical devices, live ESP32 telemetry, Firebase, and calibration upload were not verified.
