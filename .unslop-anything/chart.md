# Chart

Stack: Vite 8, React 19, Recharts 3, Radix Toggle Group, Express, and SQLite
Platforms: Web, phone to desktop, system light and dark
Visits: on

## Top tasks
1. Read the latest recorded sample classification and its source on the dashboard.
2. Compare six MQ traces against their clean-air references, then inspect one channel at the same sample time or export the selected window.

## Users and context
IoT lab teammates checking a bread sample on a phone or inspecting measurements at a desk.

## Brand
- Color: Seafoam `#87E4CD`, used for the trace and as the Material 3 Tonal Spot seed.
- Type: Manrope for the interface, IBM Plex Mono for timestamps, device IDs, and ADC values.
- Keep: Ink-blue instrument bay, dashed reference, and timestamped ADC/ΔADC readout. Show simulated and device data separately.
- Style: Material You tokens on web, approved 2026-12-06. Keep the existing React controls and navigation; no Android chrome or wallpaper colors.

## Accepted
- `clickable-div` in `ComparisonTimeline.jsx` only: a pointer on a trace is a shortcut to the same sample selection available through the named native range input. The SVG itself is not a second keyboard control.

## Off limits
- API, stored measurements, classifications, firmware, and source documents are not changed by a style pass.
