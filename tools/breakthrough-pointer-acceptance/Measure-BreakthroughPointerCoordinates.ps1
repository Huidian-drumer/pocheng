[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$PlanPath = (Join-Path $PSScriptRoot 'NO328_BREAKTHROUGH_POINTER_PLAN.template.json'),

    [Parameter(Mandatory = $false)]
    [string]$OutputPlanPath,

    [Parameter(Mandatory = $false)]
    [string]$ProcessName,

    [Parameter(Mandatory = $false)]
    [int]$TargetProcessId = 0,

    [Parameter(Mandatory = $false)]
    [string[]]$PointNames
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not ('StrategyDefense.Tools.BreakthroughCoordinateProbe' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace StrategyDefense.Tools
{
    public static class BreakthroughCoordinateProbe
    {
        [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
        [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
        [DllImport("user32.dll", SetLastError = true)] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool GetCursorPos(out POINT point);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool ScreenToClient(IntPtr hWnd, ref POINT point);
        [DllImport("user32.dll", EntryPoint = "SetProcessDpiAwarenessContext")] private static extern bool SetDpi(IntPtr value);
        public static void EnableDpi() { try { SetDpi(new IntPtr(-4)); } catch (EntryPointNotFoundException) { } }
    }
}
'@
}

[StrategyDefense.Tools.BreakthroughCoordinateProbe]::EnableDpi()
$resolved = (Resolve-Path -LiteralPath $PlanPath).Path
$plan = Get-Content -LiteralPath $resolved -Raw -Encoding UTF8 | ConvertFrom-Json
$effectiveName = if ([string]::IsNullOrWhiteSpace($ProcessName)) { [string]$plan.processName } else { $ProcessName }
$process = if ($TargetProcessId -gt 0) {
    Get-Process -Id $TargetProcessId -ErrorAction Stop
} else {
    $matches = @(Get-Process -Name $effectiveName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
    if ($matches.Count -ne 1) { throw "Expected exactly one '$effectiveName' Player window, found $($matches.Count)." }
    $matches[0]
}
$handle = [IntPtr]$process.MainWindowHandle
$rect = New-Object StrategyDefense.Tools.BreakthroughCoordinateProbe+RECT
if (-not [StrategyDefense.Tools.BreakthroughCoordinateProbe]::GetClientRect($handle, [ref]$rect)) { throw 'GetClientRect failed.' }
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
if ($width -ne 1280 -or $height -ne 720) { throw "Calibration requires an exact 1280x720 client; observed ${width}x${height}." }

if ($null -eq $PointNames -or $PointNames.Count -eq 0) {
    $PointNames = @($plan.points.PSObject.Properties | Where-Object {
        $null -eq $_.Value.x -or $null -eq $_.Value.y -or [bool]$_.Value.requiresRuntimeCalibration
    } | ForEach-Object { $_.Name })
}
if ($PointNames.Count -eq 0) { throw 'No calibration points were requested or marked as unresolved.' }

foreach ($name in $PointNames) {
    $property = $plan.points.PSObject.Properties[$name]
    if ($null -eq $property) { throw "The plan has no point named '$name'." }
    Write-Host "Move the real Windows pointer over '$name' in the Player client, then press Enter here. Type SKIP to leave it unresolved."
    $answer = Read-Host
    if ([string]$answer -ceq 'SKIP') { continue }
    $point = New-Object StrategyDefense.Tools.BreakthroughCoordinateProbe+POINT
    if (-not [StrategyDefense.Tools.BreakthroughCoordinateProbe]::GetCursorPos([ref]$point)) { throw 'GetCursorPos failed.' }
    if (-not [StrategyDefense.Tools.BreakthroughCoordinateProbe]::ScreenToClient($handle, [ref]$point)) { throw 'ScreenToClient failed.' }
    if ($point.X -lt 0 -or $point.X -ge 1280 -or $point.Y -lt 0 -or $point.Y -ge 720) {
        throw "Captured point '$name' is outside the Player client: ($($point.X),$($point.Y))."
    }
    $property.Value.x = [int]$point.X
    $property.Value.y = [int]$point.Y
    $property.Value.requiresRuntimeCalibration = $false
    $property.Value | Add-Member -NotePropertyName calibratedAt -NotePropertyValue (Get-Date).ToString('o') -Force
    $property.Value | Add-Member -NotePropertyName calibrationMethod -NotePropertyValue 'REAL_PLAYER_CURSOR_SCREEN_TO_CLIENT' -Force
    Write-Host "Captured $name = ($($point.X),$($point.Y))"
}

$unresolved = @($plan.points.PSObject.Properties | Where-Object {
    $null -eq $_.Value.x -or $null -eq $_.Value.y -or [bool]$_.Value.requiresRuntimeCalibration
})
$plan.calibrated = $unresolved.Count -eq 0
$plan.calibratedAt = if ($plan.calibrated) { (Get-Date).ToString('o') } else { $null }
$plan.calibrationMethod = 'REAL_WINDOWS_PLAYER_1280x720_CLIENT_COORDINATES'

if ([string]::IsNullOrWhiteSpace($OutputPlanPath)) {
    $OutputPlanPath = Join-Path (Split-Path -Parent $resolved) 'NO328_BREAKTHROUGH_POINTER_PLAN.calibrated.json'
}
$json = $plan | ConvertTo-Json -Depth 40
[System.IO.File]::WriteAllText([System.IO.Path]::GetFullPath($OutputPlanPath), $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Saved: $([System.IO.Path]::GetFullPath($OutputPlanPath))"
Write-Host "Calibration status: $(if ($plan.calibrated) { 'COMPLETE' } else { 'PENDING: ' + (($unresolved | ForEach-Object Name) -join ', ') })"

