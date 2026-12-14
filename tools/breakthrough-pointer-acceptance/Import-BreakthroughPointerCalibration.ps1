[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$CalibrationPath,

    [Parameter(Mandatory = $false)]
    [string]$PlanPath = (Join-Path $PSScriptRoot 'NO328_BREAKTHROUGH_POINTER_PLAN.template.json'),

    [Parameter(Mandatory = $false)]
    [string]$OutputPlanPath = (Join-Path $PSScriptRoot 'NO328_BREAKTHROUGH_POINTER_PLAN.calibration-imported.json')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$resolvedCalibration = (Resolve-Path -LiteralPath $CalibrationPath).Path
$resolvedPlan = (Resolve-Path -LiteralPath $PlanPath).Path
$calibration = Get-Content -LiteralPath $resolvedCalibration -Raw -Encoding UTF8 | ConvertFrom-Json
$plan = Get-Content -LiteralPath $resolvedPlan -Raw -Encoding UTF8 | ConvertFrom-Json

if ([string]$calibration.resolution -ne '1280x720') {
    throw "Builder calibration must be 1280x720; observed '$($calibration.resolution)'."
}

$uiMap = @{
    BTN_ROLE_INFANTRY = 'infantryCard'
    BTN_ROLE_SPEARMAN = 'spearmanCard'
    BTN_ROLE_ARCHER = 'archerCard'
    BTN_ROLE_SHIELD = 'shieldCard'
    BTN_START_ATTACK = 'startAttack'
    BTN_CANCEL = 'cancelButton'
    BTN_RALLY = 'rallyButton'
    BTN_MORE = 'moreButton'
    BTN_RESTART = 'restartButton'
    BTN_RETURN_HOME = 'returnHomeButton'
    BTN_OVERVIEW = 'overviewButton'
}
$worldMap = @{
    DEPLOY_MAIN = 'deployMain'
    DEPLOY_MAIN_EAST = 'deployMainEast'
    DEPLOY_MAIN_NORTH_EAST = 'deployMainNorthEast'
    DEPLOY_MAIN_NORTH_WEST = 'deployMainNorthWest'
    DEPLOY_MAIN_WEST = 'deployMainWest'
    DEPLOY_MAIN_SOUTH_WEST = 'deployMainSouthWest'
    DEPLOY_FLANK = 'deployFlank'
    DEPLOY_FLANK_EAST = 'deployFlankEast'
    TOWER_01 = 'towerTarget'
    CORE_01 = 'coreTarget'
}

foreach ($record in @($calibration.uiRects)) {
    $name = $uiMap[[string]$record.id]
    if ([string]::IsNullOrWhiteSpace($name)) { continue }
    $property = $plan.points.PSObject.Properties[$name]
    if ($null -eq $property) { throw "Plan point '$name' is missing." }
    $property.Value.x = [int][Math]::Round([double]$record.centerX)
    $property.Value.y = [int][Math]::Round([double]$record.centerY)
    $property.Value.requiresRuntimeCalibration = $false
    $property.Value | Add-Member -NotePropertyName source -NotePropertyValue "SCENE_BUILDER_UI_RECT:$($record.id)" -Force
}

foreach ($record in @($calibration.worldPoints)) {
    $name = $worldMap[[string]$record.id]
    if ([string]::IsNullOrWhiteSpace($name)) { continue }
    if (-not [bool]$record.insideViewport) {
        throw "Scene builder projected '$($record.id)' outside the default 1280x720 battle viewport."
    }
    $property = $plan.points.PSObject.Properties[$name]
    if ($null -eq $property) { throw "Plan point '$name' is missing." }
    $property.Value.x = [int][Math]::Round([double]$record.clientX)
    $property.Value.y = [int][Math]::Round([double]$record.clientYTopOrigin)
    $property.Value.requiresRuntimeCalibration = $false
    $property.Value | Add-Member -NotePropertyName source -NotePropertyValue "SCENE_BUILDER_DEFAULT_CAMERA_PROJECTION:$($record.id)" -Force
}

$unresolved = @($plan.points.PSObject.Properties | Where-Object {
    $null -eq $_.Value.x -or $null -eq $_.Value.y -or [bool]$_.Value.requiresRuntimeCalibration
})
$plan.calibrated = $unresolved.Count -eq 0
$plan.calibratedAt = if ($plan.calibrated) { (Get-Date).ToString('o') } else { $null }
$plan.calibrationMethod = 'SCENE_BUILDER_EXPORT_PLUS_REAL_PLAYER_CAMERA_GESTURE_POINTS'
$plan | Add-Member -NotePropertyName calibrationSource -NotePropertyValue $resolvedCalibration -Force

$output = [System.IO.Path]::GetFullPath($OutputPlanPath)
[System.IO.File]::WriteAllText(
    $output,
    ($plan | ConvertTo-Json -Depth 40),
    (New-Object System.Text.UTF8Encoding($false)))

[pscustomobject]@{
    status = if ($plan.calibrated) { 'COMPLETE' } else { 'RUNTIME_GESTURE_CALIBRATION_PENDING' }
    outputPlan = $output
    unresolved = @($unresolved | ForEach-Object Name)
} | ConvertTo-Json -Depth 5

