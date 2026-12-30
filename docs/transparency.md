# Transparency

SvanBot V15 is designed to be plain and inspectable: no hidden telemetry, no third-party code, and no surprises about what runs on your computer or leaves it.

## Network endpoints

Only the addresses you configure are contacted:

| Component | Default endpoint | Purpose |
|---|---|---|
| `svan` | `wss://openpoker.ai/ws` (`SVAN_URL`) | Live poker table connection |
| `svan` | `https://api.openpoker.ai/api` (`SVAN_API`) | Season balances and seat checks |
| `svan-web` | `http://127.0.0.1:8015` (loopback only unless `SVAN_WEB_OPEN` is set) | Local dashboard UI |
| `svan-web` | `https://api.openpoker.ai/api` (`SVAN_API`) | Public leaderboard standings (no key sent) |

- **Telemetry:** none (zero analytics, zero crash reporting, zero third-party SDKs, zero phone-home).
- **Secrets:** OpenPoker bot keys stay in `secrets/keys` (`0600`) and are never logged, repeated in validation notes, or returned by the web API.

## Files on disk

Every install writes a human-readable `svanbot-paths.txt` inside your personal data folder listing the exact full paths of everything below.

| Location | Contents | On uninstall |
|---|---|---|
| `$PREFIX` (default `~/.local/share/svanbot` / `%LOCALAPPDATA%\SvanBot`) | Installed `svan`, `svan-web`, `page/`, `install-manifest.txt` | **Removed** |
| `$BIN_DIR` (default `~/.local/bin` / `%LOCALAPPDATA%\SvanBot\bin`) | Launcher wrappers (`svan`, `svan-web`, `svan-uninstall`) | **Removed** |
| `$CONFIG_DIR/svan.env` | Auto-tuned `SVAN_*` defaults | **Removed** |
| User systemd units (Linux, if enabled) | `~/.config/systemd/user/svan-{bot,web}.service` | **Removed** |
| `$DATA_DIR` (`SVAN_DATA`) | `secrets/keys`, `web-key`, `setup.env`, `hands-*.jsonl`, `decisions-*.jsonl`, `players-*.book`, `svanbot-paths.txt` | **Preserved** |

## What the bot sees and logs

- **Cards:** Only its own hole cards, the public board, and observed table actions — never opponents' hidden cards.
- **Decisions:** Every turn is logged locally in `decisions-<bot>.jsonl` with candidate EVs, sample counts, and timing.
- **Diagnostics:** Run `svan --doctor` for a local, non-network check of version, settings, data paths, endpoints, active kill-switch flags, telemetry (`none`), and engine self-test (never prints keys).

## Operator kill-switches (no restart needed)

All file-based flags live inside `$DATA_DIR` and are off by default:

- `web/paused` — bots finish the current hand, then sit out.
- `no-trials` — updater pauses starting a pending trial.
- `no-updates` — updater refuses auto-install and manual `install` orders (rollbacks via `back` remain allowed).
- `safe-mode` — bots skip engine search and check/fold safely, logging `safe-mode active`.
- `no-reads` — bots turn off per-opponent `Lean` reads.
- `no-refinement` — bots run only the baseline first thinking round.

## How play changes are judged

Play-strength changes are only merged when paired `svan.sim.compare` beats the baseline with the full 95% confidence interval above zero on fresh tables and `svan.sim.rivals` shows no field worse.
