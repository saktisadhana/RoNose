---
name: impeccable
description: Use when reviewing or refining RooNose web UI.
---

# Impeccable for RooNose

This project keeps the full upstream playbooks in `.claude/skills/impeccable/`. Read [their command table](../../../.claude/skills/impeccable/SKILL.md) and the relevant file under `reference/`. Keep the checkout root as the command working directory. This entry is intentionally small so Hermes can discover it without scanning bundled browser assets.

1. Read `PRODUCT.md` and `DESIGN.md`. For monitoring use the upstream `operate.md` playbook; the draft RooNose direction wins over optional creative presets. Do not run `init` merely because the product brief is a draft.
2. For a scoped review, use `reference/critique.md` (UX), `reference/audit.md` (technical checks), or `reference/adapt.md` (responsive). Read `reference/craft-floor.md` before edits, preserving approved design and all existing behavior outside scope.
3. When web source exists, run `npx --yes impeccable@4.13.1 detect <source-dir>`; separately scan the local running URL for rendered checks when available. Report tool failures separately from findings. Inspect actual monitoring states and screenshots; a clean detector result does not establish accessibility or correct data.

Use local checks. This setup does not require an Impeccable login, live editing, or automatic hooks.
