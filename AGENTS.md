# RooNose project guide

Read [PRODUCT.md](PRODUCT.md) for proposal scope, [DESIGN.md](DESIGN.md) for the dashboard's design, and [README.md](README.md) for the Vite/React project and API. The running app supersedes the original Figma first pass. Keep `Project Context/` unchanged unless the user asks to edit it.

For monitoring work, start with `roonose-telemetry-ux`. Use Impeccable for layout, critique, audit, and responsive checks. Use Anti-Slop for final review, especially Indonesian UI copy, small-screen layout, accessibility, and claims about measurements. Use `tufte-data-viz` for chart readability and alternatives; its styling defaults are optional. Taste Skill and the three Taste classics are opt-in for a creative exploration, showcase, or explicitly requested Figma/Stitch work. Their marketing-page rules, stock assets, and animation quotas do not apply to the monitoring dashboard. User-approved design outranks all generic skill prescriptions.

The pinned skills and tool commands are documented in [Design skills setup](docs/design-skills.md). Hooks and external services are not required. A browser and state sweep are still required before claiming a UI passes.

For Firebase work, load the applicable Google-maintained skills in `.hermes/skills/` or `.claude/skills/`: `firebase-basics`, `firebase-auth-basics`, `firebase-firestore`, and `firebase-hosting-basics`. Use `firestore-rules-creation` and `firebase-security-rules-auditor` for rule changes. Verify the target is `ronose-iot` before cloud writes; run emulator checks before deploying rules.

## Versions

Bump versions in the same change that ships the work, so anyone can tell what is live:

- **Site:** every deploy changes `version` (semver) and `release` (short Indonesian name of the changes, e.g. `"Model 3 Kelas, Hapus Sesi & Cek Baseline"`) in `package.json`. The footer card and `/version.json` show both. Commit before deploying so the build stamp has no `+lokal`.
- **ML service:** any change under `ml-service/` bumps `SERVICE_VERSION` in `ml-service/app.py` and redeploys the Hugging Face Space. Training math lives twice (JS in `src/`, Python in `ml-service/ml.py`): after changing either, run `node scripts/make_ml_fixture.mjs`, then `npm test` and `pytest` in `ml-service/`. Local stack without quota: `npm run emulators`, `npm run ml:local`, `npm run dev:local`. The site does not call this service: it trains and predicts in the browser (`src/useDayZeroModel.js`). The site wiring is in commit `b07cad6` if a host is ever found.
- **Firmware:** any change to `firmware/roonose_usb/roonose_usb.ino` bumps `FW_BUILD` there and `currentFwBuild` in `src/webSerial.mjs` to the same value (`v5-<what changed>-<n>`), then rebuilds `public/firmware/roonose-usb-v5.bin` and its `manifest.json`. `test/web-serial.test.mjs` fails if the three disagree. Bump the site version too, because the site serves the new binary.
