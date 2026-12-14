# Core Visible / Station Liveness acceptance tools

These two dependency-free Node scripts collect and analyze one authoritative
NO328 Windows run without changing gameplay state.

## Read-only observer

Start the Windows Player through the normal launcher, then start the observer
before using the real Player UI:

```powershell
node tools/core-visible-station-liveness-acceptance/observe-run.mjs `
  --output-dir ProductionEvidence/V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX/C `
  --label C_RALLY_CORE
```

The observer makes only these loopback requests:

- `GET /health`
- `GET /snapshot`
- `GET /events?after=<sequence>`

It never sends `POST`. After `snapshot.result` first appears it continues
capturing for at least two seconds, then writes:

- `health.json`
- `snapshots.ndjson`
- `events.json`
- `final_snapshot.json`
- `observer_manifest.json`

Use a new or empty output directory for every run.

## Offline analysis

```powershell
node tools/core-visible-station-liveness-acceptance/analyze-run.mjs `
  --input-dir ProductionEvidence/V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX/C
```

This creates `RUN_ANALYSIS.json` and `RUN_ANALYSIS.txt`. It reports per-squad
station assignments, waiting duration, candidate rejection/reassignment
diagnostics, tower/core hit contributions, first core hit, last defender death,
post-defender progress gaps, and the natural result.

Legacy event JSONL and final snapshots can be analyzed explicitly:

```powershell
node tools/core-visible-station-liveness-acceptance/analyze-run.mjs `
  --input-dir <legacy-evidence-directory> `
  --events-file BREAKTHROUGH_RUNTIME_EVENTS.jsonl `
  --final-snapshot FINAL_SNAPSHOT_C.json `
  --match-id <match-id> `
  --output-dir <new-analysis-directory>
```

When continuous `snapshots.ndjson` is unavailable, the output labels its
diagnostic limitation instead of presenting sampled waiting intervals as full
continuous evidence.
