---
name: roonose-telemetry-ux
description: Use when designing or testing RooNose telemetry UI.
---

# RooNose telemetry UX

Design and test the phone-first view around one question: what does this sample report now, and what measurements explain it? Read `PRODUCT.md` and `DESIGN.md`; resolve unstated data contracts from implementation or the user, not from design tooling.

## Define the view contract

1. Separate reported sample classification from device connectivity, calibration, and data age. Keep the last measured time and last reported classification distinct from the time the UI was rendered. Confirm the freshness rule against the actual cadence; don't choose one in a visual pass.
2. Inventory the six sensor channels, documented units, baseline semantics, and actual timestamp format. Label raw readings as raw. Don't infer concentrations or turn a signal into medical or food-safety advice.
3. Lead with the sample status and data availability; follow with its trend and channel details. For multi-channel trends, compare readings on a common scale only if units and normalization justify it; otherwise use separately labeled plots. Don't connect points across known gaps. Preserve stable series identities and offer keyboard/touch access plus a text alternative.
4. Prefer resettable, deterministic fixtures until genuine telemetry exists. Label demo data and keep it separate from real samples. Use observed device behavior rather than making up promised features or metrics.

## Firmware integration

Read the sketch's emitted format and units before ingesting it; a sensor's ADC is not necessarily the display unit. For USB, prove the wire format through the parser, HTTP write, SQLite, and browser poll on an isolated database. Report that separately from a physical serial-port test.

Keep the form draft separate from the active run. Attach its ID only after a matching first sampling frame, count only writes the server acknowledges, and test that mismatched frames cannot inherit the draft ID. A firmware command is not a phase change until the board confirms it.

Distinguish an open port from a valid firmware handshake. A Blynk banner or legacy CSV header is a troubleshooting hint, not permission to persist data or enable controls. For V4, show the relay pin as reported, not an airflow measurement, and send Wi-Fi credentials only over the selected USB port. Verify simulated UI states separately from a bench test.

On Windows, inspect verbose Arduino output when a path with spaces is split. If ESP32 core 4.0.0 launches `configure_link_libs.cmd` directly, wrap the prelink recipe in `cmd /d /c call` via a build-property override. Do not edit the installed core or treat a successful compile as a flash.

## Firebase verification

Use the repo's Firebase skills and follow the emulator commands in `README.md`. Run `scripts/check_firebase_browser.py` for separate browser sessions on the same account, a complete USB fixture, and CSV readback. The rules fixtures are append-only, so use fresh account IDs when repeating tests against a running emulator. If another Vite instance already owns the checkout, start the isolated Firebase server with `--bypass-lock` and a different port.

For reserved IDs coupled to `getAfter()` rules, test overlapping allocations from two clients. A competing commit can appear as `permission-denied` before the SDK retries the transaction. Retry the same intent only if a server read shows the counter advanced; never retry unrelated permission errors blindly or send `START` before the reservation is confirmed.

Before a cloud deploy, verify that Hosting, the registered Web App, and Firestore all belong to `ronose-iot`. After deploying, read back the live release and compare the served build and `/__/firebase/init.json` against the expected app. Verify production sign-in and Firestore separately from provider flags; an OAuth popup is not a completed Google sign-in, and emulator phone verification does not send real SMS.

If another local build replaces `dist` after a Firebase release, verify the expected content-hashed entry and compare served files against the active Hosting version's file hashes, not the mutable working directory. The Hosting upload hashes cover gzip bytes; reproduce the upload's deterministic gzip parameters when hashing decompressed public responses.

Test an offline outbox by cutting the browser connection during an in-flight serial write. Verify capture continues, queued frames stay separate from confirmations, and Firestore receives the same document IDs exactly once on reconnect.

## Verification

- Exercise no data, loading, calibration, all three reported statuses, stale data, offline/reconnect, and error when supported. Include zero versus missing and valid data after a reconnect. Report states the implementation cannot represent yet.
- Read live timestamps and values back against the source or fixture. Confirm that a stale `Segar` never looks current; status remains clear without color; focus and scroll are stable as data arrives.
- Inspect a short phone, 390 px, 768 px, and 1440 px captures. Check units, tick labels, table/reflow, controls by keyboard and touch, and reduced motion. A linter passing is not evidence that a state rendered correctly.
- Read the computed fill and bounds of the rendered SVG ticks at both short and cross-midnight ranges. Recharts can set an inline fill instead of honoring a CSS selector; pass the tick styling through its axis options. Exercise a real touch tap on the plot as well as keyboard input on the sample slider, because a tap does not guarantee hover state.
- When revealing a trace, sample the actual animation at multiple times, confirm scrubbing does not restart it, and verify the same measurements remain available without motion.
- For a synchronized overview, test that every plot uses the same time coordinate and numeric span, a channel without a baseline cannot masquerade as a delta, and opening a detail preserves the selected timestamp. Animate a clip rectangle spanning the full plotting area rather than each path's own bounds, so sparse traces reveal on the same clock.
