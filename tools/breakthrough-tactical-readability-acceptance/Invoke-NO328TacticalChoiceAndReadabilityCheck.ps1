[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$EvidenceDirectory,

    [Parameter(Mandatory = $false)]
    [string]$ProcessName,

    [Parameter(Mandatory = $false)]
    [int]$TargetProcessId = 0,

    [Parameter(Mandatory = $false)]
    [switch]$ValidateOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$planPath = Join-Path $PSScriptRoot 'NO328_TACTICAL_CHOICE_AND_READABILITY_POINTER_PLAN.json'
$sharedHarness = Join-Path (Split-Path -Parent $PSScriptRoot) `
    'breakthrough-pointer-acceptance/Invoke-BreakthroughPointerAcceptance.ps1'

if ([string]::IsNullOrWhiteSpace($EvidenceDirectory) -and -not $ValidateOnly) {
    $workspace = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $EvidenceDirectory = Join-Path $workspace `
        "ProductionEvidence/V1_NO328_TACTICAL_CHOICE_AND_READABILITY_CHECK/WindowsPointerAcceptance_$stamp"
}

$arguments = @{
    PlanPath = $planPath
    TargetProcessId = $TargetProcessId
    ValidateOnly = $ValidateOnly
}
if (-not [string]::IsNullOrWhiteSpace($EvidenceDirectory)) {
    $arguments.EvidenceDirectory = [System.IO.Path]::GetFullPath($EvidenceDirectory)
}
if (-not [string]::IsNullOrWhiteSpace($ProcessName)) {
    $arguments.ProcessName = $ProcessName
}

& $sharedHarness @arguments
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
