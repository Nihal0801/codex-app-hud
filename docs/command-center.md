# Codex Command Center

The existing composer bar opens the Command Center with **Inspect** or **⌃⇧I**. Click the token count for Usage. Settings includes layouts, quota warnings, and copyable development profiles. Expand makes the in-app inspector vertically resizable.

## Data and capability audit

- This install was checked against ChatGPT desktop 26.1120.50957. The existing local rollout and read-only SQLite sources provide command completion details, file changes, token snapshots, some tool and subagent events, and context compactions. Recorded plans and retries are shown when matching structured events exist.
- The app-server protocol has richer live notifications, but the HUD has no verified supported subscription to the running desktop server. Live stdout and stderr chunks, pending approvals, per-model-request durations, agent stop controls, and dependency edges remain unavailable through the installed sources. The terminal is read-only.
- Usage uses cumulative snapshots as baselines and counts positive deltas. Cached input and reasoning remain subsets. History scans at most 40 recent log tails with up to 256 KiB per log. Partial logs exclude their starting cumulative sample. History values represent observed windows, not billing totals.
- Health samples the helper and available macOS data when its tab is open. It reports main ChatGPT process samples and helper CPU since launch. System memory pressure, GPU activity, thermal and network histories are not collected.
- Plugin metrics reflect logged calls and skill events. Overlapping names do not establish instruction conflicts. The HUD does not estimate plugin-specific model overhead or API-equivalent cost.
- The UI keeps bookmarks and preferences in local storage. Logs are read from Codex and kept in bounded memory. Copy and export summaries are redacted or omit command text. Existing user notes remain local.
- The existing debugging listener is checked for loopback binding before use. Only known Codex application renderer targets and matching loopback WebSocket endpoints are allowed. Session windows, signed application files, approval and sandbox settings stay under Codex's control.

## Maintenance

From this checkout, run `bash scripts/manage-command-center.sh status` to see the two HUD jobs.

The launcher starts the HUD with ChatGPT at macOS login. After a normal manual ChatGPT reopen, the helper checks that the HUD port is free and restores the startup flag through a graceful relaunch. Recovery waits for the app to finish starting and leaves it running if it cannot quit cleanly.

- **Pause startup** with `bash scripts/manage-command-center.sh disable`. Quit ChatGPT and reopen it normally to close any already-open debugging listener.
- **Resume** with `bash scripts/manage-command-center.sh enable`. The existing login launcher controls app relaunch.
- **Restore the pre-upgrade HUD** with `bash scripts/manage-command-center.sh rollback`. The replaced source is preserved as another checkpoint.
- **Uninstall startup jobs** with `bash scripts/manage-command-center.sh uninstall`. Quit ChatGPT and reopen it normally. This saves the launch-agent definitions and leaves HUD backups and notes in place.
