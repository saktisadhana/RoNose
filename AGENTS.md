# RooNose project guide

Read [PRODUCT.md](PRODUCT.md) for proposal scope, [DESIGN.md](DESIGN.md) for the dashboard's design, and [README.md](README.md) for the Vite/React project and API. The running app supersedes the original Figma first pass. Keep `Project Context/` unchanged unless the user asks to edit it.

For monitoring work, start with `roonose-telemetry-ux`. Use Impeccable for layout, critique, audit, and responsive checks. Use Anti-Slop for final review, especially Indonesian UI copy, small-screen layout, accessibility, and claims about measurements. Use `tufte-data-viz` for chart readability and alternatives; its styling defaults are optional. Taste Skill and the three Taste classics are opt-in for a creative exploration, showcase, or explicitly requested Figma/Stitch work. Their marketing-page rules, stock assets, and animation quotas do not apply to the monitoring dashboard. User-approved design outranks all generic skill prescriptions.

The pinned skills and tool commands are documented in [Design skills setup](docs/design-skills.md). Hooks and external services are not required. A browser and state sweep are still required before claiming a UI passes.

For Firebase work, load the applicable Google-maintained skills in `.hermes/skills/` or `.claude/skills/`: `firebase-basics`, `firebase-auth-basics`, `firebase-firestore`, and `firebase-hosting-basics`. Use `firestore-rules-creation` and `firebase-security-rules-auditor` for rule changes. Verify the target is `ronose-iot` before cloud writes; run emulator checks before deploying rules.
