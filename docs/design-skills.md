# RooNose design skills

The stack is project-local. Open `FP` as the workspace, not the `Project Context/` input folder. Hermes uses `.agents/skills/`; Claude Code uses `.claude/skills/`. `design-skills.lock.json` records the exact sources, revisions or package versions, and installed tree hashes. The 12 upstream selections from `reveal_jarkom` are kept at its pinned revisions; refresh intentionally rather than running an installer over these directories.

| Skill | Use here |
| --- | --- |
| Impeccable `4.13.1` | Shape, critique, responsive audit, polish, and manual source/rendered checks. Use the Operate playbook for monitoring. |
| Taste Skill `2.5.1` | Opt-in look exploration or a showcase page, not the monitoring dashboard. |
| Taste Skill Classics | `gpt-taste`, `high-end-visual-design`, `stitch-design-taste`; explicitly request one for those experiments. |
| Anti-Slop | `antislop`, `antislop-ui`, `antislop-human`, `antislop-layoutmobile`, `antislop-pixel`, `antislop-copywriting`, `antislop-code`; filter the applicable deliverable. Read `DESIGN.md` before style recommendations. |
| [Unslop Anything](https://github.com/erkamyaman/unslop-anything) `3.4.1` | Opt-in second opinion on dashboard usability. Use `review` for browser-based diagnosis or `scan` for a source-only pass. Keep the lab-instrument direction in `DESIGN.md`; do not apply a preset by default. |
| [Tufte Data Viz](https://github.com/caylent/tufte-data-viz) | Honest axes, compare-to-baseline context, chart labels, and accessible alternatives. Its colors and typography are suggestions, not RooNose tokens. |
| `roonose-telemetry-ux` | Sample classification, calibration, freshness/connectivity, trend usability, and demo-vs-real state checks. |

On Hermes, open a new conversation in `FP` to refresh the project index, then use `/skill roonose-telemetry-ux` or `/skill impeccable`. If this checkout moves, run `hermes skills trust` from the new project root after reviewing the local skills. On Claude Code, use the corresponding `/roonose-telemetry-ux` or `/impeccable` in a session opened from this folder. The Hermes Impeccable and Taste entries point to the full bundles under `.claude/skills/`; they don't duplicate the bundled scripts and assets.

## Manual checks

When there is UI code, run Impeccable on the relevant source folder, not the entire worktree (which includes upstream examples). Use a local URL for rendered checks where possible. A detector finding is not a substitute for inspecting the page and testing its states.

```sh
npx --yes impeccable@4.13.1 detect <frontend-source-folder>
npx --yes impeccable@4.13.1 detect http://localhost:5173
node .agents/skills/unslop-anything/scripts/detect.js src index.html --json
```

Replace the folder and URL with the actual implementation. Impeccable exit codes: `0` clean, `2` findings, `1` execution/scan failure. For an opt-in showcase copy check, use `node .claude/skills/design-taste-frontend/scripts/copy-lint.mjs <page.html>`. No automatic Impeccable hook is configured, and the Taste Skill Stop hook is omitted. No accounts or MCP integrations are needed for this setup.
