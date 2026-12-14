# NO328 Tactical Choice and Readability pointer check

This is an independent, reversible acceptance entry for
`V1_NO328_TACTICAL_CHOICE_AND_READABILITY_CHECK`. It reuses the existing
read-only observation bridge and real Windows pointer harness; it does not
change B0 gameplay, launch the Player, call `Button.onClick`, or send gameplay
POST requests.

## Static validation

```powershell
& .\tools\breakthrough-tactical-readability-acceptance\Invoke-NO328TacticalChoiceAndReadabilityCheck.ps1 -ValidateOnly
```

## Runtime invocation

Start a fresh 1280x720 `StrategyDefenseBreakthrough` Windows Player first,
then run:

```powershell
& .\tools\breakthrough-tactical-readability-acceptance\Invoke-NO328TacticalChoiceAndReadabilityCheck.ps1
```

The wrapper creates a timestamped directory under
`ProductionEvidence/V1_NO328_TACTICAL_CHOICE_AND_READABILITY_CHECK/`; existing
evidence is never overwritten. An explicit empty output directory may be
passed with `-EvidenceDirectory`.

All three paths begin in `PREPARATION` and wait for their authoritative
natural `RESULT`. Path A is the single `SCREEN_ONLY_DEPLOYMENT_CHECK`: every
ground deployment in that path uses a fixed 1280x720 visual-calibration point.
It includes legal-zone highlighting, a fixed invalid-ground attempt, recovery,
and all six fixed deployments. No snapshot or event observation occurs between
the first and last ground deployment; events and a post-input snapshot are read
only afterward.

The run also saves a first-core-engagement snapshot and a final result snapshot
for each of A/B/C, preserving squad positions and remaining HP for later
readability/crowding analysis.
