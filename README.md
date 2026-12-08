# RoNose dashboard

RoNose is a Vite + React dashboard for the ESP32 e-nose proposal. It reads timestamped records from Cloud Firestore on Firebase Hosting, or SQLite when run locally, and exports the selected source and time range to CSV. The six MQ channels and classification labels come from the proposal; the UI does not calculate a food-safety verdict.

## Hosted dashboard

Open [ronose-iot.web.app](https://ronose-iot.web.app/) and sign in. The Firebase Web App `RoNose Web` is linked to Hosting in `ronose-iot`, and the default Firestore database is in Jakarta (`asia-southeast2`). The hosted client loads its configuration from `/__/firebase/init.json` and checks the project and app IDs before connecting.

- **In the lab:** Use desktop Chrome or Edge on the computer connected to the ESP32. Choose **Perangkat → Sambungkan USB** and start a session after calibration. Keep the tab open and online until all readings are confirmed.
- **From another device:** Sign in to the same Firebase account to see its history as readings arrive. Different accounts have separate histories; signing up with another provider can create a different account. The hosted app cannot open someone else's USB port.
- **Email, Google, or phone:** Email supports registration and password reset. Phone Auth uses Firebase reCAPTCHA and allows SMS to Indonesia only. Real SMS requires Blaze with an active billing account. Use the emulator for OTP tests without sending SMS.

Firestore rules scope readings, samples, runs and the ID counter to the signed-in owner. The prototype does not verify the hardware identity of a writer; review access and abuse controls before sharing the app widely. Monitoring history and CSV include the selected range, capped at 5,000 rows or less for short ranges. Simulations stay in the browser, and existing SQLite data is not uploaded automatically.

### Lembar Akuisisi (cloud mode)

1. Open **Sesi** and set an ID series once for the account (for example, `H` and `201`). Use a different prefix if it already appears in old records. The preview is not a reservation.
2. With RoNose USB ready, choose **Sampel baru (ID otomatis)**, enter the sample details, and press **Mulai sesi**. Firestore assigns the ID before the browser sends `START`. Select **Sampel yang ada** or use **Ulangi sampel** to keep the same ID on another day. A clean-air control has no sample ID.
3. In **Daftar sesi**, select a time to check the six raw channels in mV, confirmed frame count and missing seconds. A reservation with no confirmed readings is listed as **Tidak dimulai**. A matching repeat already marked complete is flagged for review, not rejected. Use **Muat ulang sesi** to check changes from another browser.
4. Download **Ekspor sesi** for the selected run or **Ekspor semua sesi sampel** for readings linked to that sample's runs. The sample export reports its row count and warns if the query reaches 5,000 rows. The `runId` column joins readings to their run; old and unassigned readings remain available in Monitoring with a blank `runId`.

SQLite mode still uses typed IDs. The read-only Blynk USB mode still does not assign sample IDs. No historical rows are rewritten.

### Firebase development and deploy

From the project root, start the emulators and the opt-in Vite mode in separate Git Bash terminals:

```sh
npx -y firebase-tools@15.38.1 emulators:start --project demo-ronose --only auth,firestore
VITE_FIREBASE_EMULATOR=1 npm run dev -- --port 4210 --strictPort
```

With the emulators running, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm test` includes the rules tests. Run the browser flow with installed desktop Chrome using `uv run --no-project --with playwright python scripts/check_firebase_browser.py`. It generates synthetic credentials and sends no SMS. `scripts/check_v5_browser.py` covers V5 session length and exploration the same way. Set `RONOSE_CHROMIUM` to a Chromium binary to run the browser checks without desktop Chrome. For production deploys with an authorized Firebase CLI account:

```sh
npm run build
npx -y firebase-tools@15.38.1 deploy --project ronose-iot --only firestore:rules,hosting
```

## Run locally

```sh
npm ci
npm run dev
```

Use Node.js 24 or later. Open `http://127.0.0.1:5173`. Vite serves both the React UI and the local API in development. `npm start` builds the UI and serves it with Express on `http://127.0.0.1:4180`. `npm test` builds the site and runs the Node checks.

**Simulasi** uses seeded ADC data. Locally, **Perangkat** checks for new device records every two seconds. It opens on a three-minute window to fit the two-minute sampling/purge run. Hourly ranges are available for longer history. The chart supports six-channel comparison and single-channel inspection. WIB is used on screen and UTC in storage and CSV. The selected range ends at the latest stored timestamp, not the wall clock.

## Connect `sketch_dec6c.ino`

1. Keep the dashboard running. Connect the flashed ESP32-C3 by USB to the same computer. Enable **USB CDC On Boot** when flashing, and close Arduino **Serial Monitor** before starting the bridge.
2. List the ports, then start the bridge with the board's actual port (replace `COM5`):

   ```sh
   uv run --no-project --with pyserial==3.5 python -m serial.tools.list_ports -v
   uv run --no-project --with pyserial==3.5 scripts/serial_bridge.py --port COM5
   ```

   If the website is running through `npm start`, append `--url http://127.0.0.1:4180`.
3. Select **Perangkat** on the site. When warm-up and calibration are complete, press **Mulai** in Blynk. The unchanged sketch writes CSV only during sampling and purge, not during idle or warm-up. The bridge reads USB at 115200 baud and does not require Blynk credentials.

The bridge stores readings in **mV**, with the computer's UTC receive time (the sketch sends no absolute timestamp). The CSV export includes classification, phase, session, condition, repeat, and elapsed seconds. The sketch does not include calibration in each CSV row, so the USB trace does not offer baseline subtraction. The last record is not a connectivity indicator. Keep the bridge and dashboard running during the session. Failed submissions are reported and not backfilled. After unplugging, reconnect and restart the bridge.

## Read Blynk data directly from USB

Keep the Blynk firmware installed. On desktop Chrome or Edge, open the dashboard, choose **Perangkat → Mode USB → CSV Blynk lewat USB**, then connect the ESP32. Start the session in Blynk as usual. The dashboard saves the sampling and purge rows printed at 115200 baud under `ronose-blynk-usb` (Firestore on Hosting, SQLite locally). It does not use a Blynk API token or send commands to the device. Sample ID and storage age are not present in the legacy CSV. Close Arduino Serial Monitor and the Python bridge before connecting the browser.

## Compile and upload a local sketch

On the lab computer, run `python scripts/firmware_uploader.py` with Python/Tk and Arduino IDE or Arduino CLI installed. Install the ESP32 board core and the sketch's Arduino libraries first. Paste a single-file sketch or open a `.ino` file. Click **Kompilasi**, enter the ESP32's serial port, then explicitly confirm **Upload ke ESP32**. The app uses the ESP32-C3 target with USB CDC enabled and only reports upload success after Arduino CLI's verification succeeds. Multi-file sketches such as the repo's USB V4 should still be opened as a project in Arduino IDE. The sketch is not sent to Firebase. Close the dashboard's USB connection before uploading.

## Direct USB without Blynk

Use the separate [RoNose USB V4 sketch](firmware/roonose_usb/roonose_usb.ino) with `device_wifi.h` in the same folder. Upload it to the ESP32-C3 with **Board: ESP32C3 Dev Module**, **USB CDC On Boot: Enabled**, and **Adafruit ADS1X15** installed. Flashing replaces the program on the board. V4 does not depend on Blynk, a token, or a Wi-Fi connection for USB acquisition. Leave the chamber empty for initial warm-up and automatic baseline calibration.

Close the Python bridge and Arduino Serial Monitor so the browser can open the port. Open `http://127.0.0.1:5173` in desktop **Chrome or Edge**, choose **Perangkat → Sambungkan USB**, and select the board. Fill **ID sampel**, **Jenis roti**, **Kondisi pengamatan**, **Lama penyimpanan (hari)**, and **Ulangan ke-** while the instrument warms up. Storage duration is independent of the observation day. For the clean-air control, bread type and storage duration can stay blank.

If the port opens but the dashboard waits for firmware, check the selected port and USB CDC setting. The Blynk sketch can open a serial port but does not announce a RoNose USB phase or accept web commands. The dashboard can identify Blynk if it receives the Blynk banner or legacy CSV header.

Once the board reports **Siap**, you can click **Kalibrasi baseline** with the chamber empty (RoNose USB V2 or later), or start recording with **Mulai sesi**. Day 5 through day 7 require firmware V3. Idle readings in mV are not stored. Keep the tab and local server open through 60 seconds of sampling and 60 seconds of purge; the control card shows the board's phase and how many rows the server saved.

- **Pump:** V4 drives the PCB's active-high GPIO10 relay during sampling only. It switches off for purge and has a separate 60-second cutoff. The dashboard reports the relay pin, not whether the pump is turning or producing airflow. Verify the first session on the bench before using this with a sample.
- **Network:** While the tool is ready, choose **Atur Wi-Fi alat** and enter the SSID and password for a 2.4 GHz network. The browser sends credentials through the selected USB port. The ESP32 tests the connection before saving in local NVS, retaining the previous settings on failure. V4 does not upload directly over ESP32 Wi-Fi; continue using the USB-connected browser for cloud acquisition.

After a complete run, the form advances the numeric suffix (for example, `H201` to `H202`) and resets the repeat number to `1`. It never starts a run automatically or advances after an incomplete capture. **Siapkan ulangan** restores the previous sample's ID and details and prepares its next repeat. Review the editable ID and condition before starting. The suggested ID is local to the tab, not reserved across operators.

Rows from a session started in the tab get its sample fields in SQLite and CSV (`sampleId`, `breadType`, `storageDays`). Older rows remain unchanged. If the tab rejoins a run after it has started, it does not guess the sample ID.

Web Serial needs permission from a user gesture and cannot open a USB device attached to a different computer. If the embedded preview cannot show the port chooser, open the same address in Chrome or Edge. The old Blynk sketch is still supported through the local Python bridge above, not through Firebase.

### ESP32 compile on Windows

If ESP32 core 4.0.0 fails on a Windows profile path containing spaces, inspect `arduino-cli compile --verbose`. When the failing line launches `configure_link_libs.cmd` directly, use this build-only override from Git Bash (with `arduino-cli` on `PATH`):

```sh
prelink='cmd /d /c call "{runtime.platform.path}/tools/configure_link_libs.cmd" "{build.path}" "{compiler.sdk.path}"'
arduino-cli compile --fqbn esp32:esp32:esp32c3:CDCOnBoot=cdc \
  --build-property "recipe.hooks.linking.prelink.1.pattern=$prelink" \
  --build-property "recipe.hooks.linking.prelink.1.pattern.windows=$prelink" \
  firmware/roonose_usb
```

## Code map

- `src/App.jsx`: dashboard sections and the currently selected source, range, and sensor.
- `src/SignalPanel.jsx` and `src/ReadingLog.jsx`: Recharts plot, baseline subtraction, sample cursor, and the timestamped table.
- `src/ComparisonTimeline.jsx`: synchronized plots of all six channels with a common ADC scale and exact values at the shared cursor. Select a lane to open its detailed plot at the same time.
- `src/useReadings.js`: reads and loading/error state for the local or hosted backend. `src/readings.mjs`: sensor names, display formatting, and chart gaps.
- `src/CloudApp.jsx`: Firebase sign-in screen and session. `src/firebaseBackend.mjs`: project bootstrap and per-account Firestore reads and writes. `firestore.rules`: access and write validation.
- `src/material-theme.css`: generated Material 3 worksheet colors and shared type, shape, and target-size tokens. `src/console.css`: instrument styles, responsive layout, and reduced motion. Radix provides the selection controls; Phosphor provides the action and status icons.
- `api.mjs`, `db/schema.sql`, and `db/demo.mjs`: local API, SQLite schema, and simulated data. `server.mjs` serves the production build.

## Software path

`POST /api/readings` validates and stores readings in `data/ronose.sqlite`. `GET /api/readings?source=device&hours=6` reads them, and `GET /api/export.csv?source=device&hours=6` exports all six channels. POST takes JSON with an ISO 8601 timestamp including a time zone. The default unit is `ADC`; the bridge sends `unit: "mV"` with `serial` metadata:

```json
{
  "time": "2026-12-06T10:40:00+07:00",
  "device": "esp32-01",
  "status": null,
  "values": { "mq3": 492, "mq2": 438, "mq4": 304, "mq5": 344, "mq8": 261, "mq9": 355 }
}
```

`null` means a missing measurement; `0` is a reading. A classification may be omitted or submitted as `Segar`, `Waspada`, or `Berjamur`; the app does not infer it or claim food safety. Demo rows are deterministic, visibly labeled, and never merged with device rows. Multiple device IDs stay distinct in the table/export; the chart does not combine them into a single trace. A duplicate device/timestamp is rejected rather than overwritten.

The local API stays loopback-only and does not pull readings from Blynk Cloud or connect to Firebase. Set `PORT` or `RONOSE_DB` for an isolated launch. The firmware-stream integration test uses Python 3 on `PATH` (or `RONOSE_TEST_PYTHON`) and does not require `pyserial` or hardware.

The running React app is the reference for this design. See `DESIGN.md` for visual and data-display rules.
