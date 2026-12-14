[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$PlanPath,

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

$defaultPlanPath = Join-Path $PSScriptRoot 'NO328_COMBAT_FRONTAGE_REPAIR_POINTER_PLAN.json'
$effectivePlanPath = if ([string]::IsNullOrWhiteSpace($PlanPath)) {
    $defaultPlanPath
} else {
    [System.IO.Path]::GetFullPath($PlanPath)
}
$localHarness = Join-Path $PSScriptRoot 'Invoke-NO328CombatFrontageRepairPointerHarness.ps1'

if ([string]::IsNullOrWhiteSpace($EvidenceDirectory) -and -not $ValidateOnly) {
    $workspace = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $EvidenceDirectory = Join-Path $workspace `
        "ProductionEvidence/V1_NO328_COMBAT_FRONTAGE_AND_READABILITY_REPAIR/WindowsPointerAcceptance_$stamp"
}

$arguments = @{
    PlanPath = $effectivePlanPath
    TargetProcessId = $TargetProcessId
    ValidateOnly = $ValidateOnly
}
if (-not [string]::IsNullOrWhiteSpace($EvidenceDirectory)) {
    $arguments.EvidenceDirectory = [System.IO.Path]::GetFullPath($EvidenceDirectory)
}
if (-not [string]::IsNullOrWhiteSpace($ProcessName)) {
    $arguments.ProcessName = $ProcessName
}

& $localHarness @arguments
if (-not $?) { exit 1 }

