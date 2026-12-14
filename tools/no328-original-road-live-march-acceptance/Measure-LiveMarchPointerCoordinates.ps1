[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$TemplatePath = (Join-Path $PSScriptRoot 'LIVE_MARCH_POINTER_CALIBRATION.template.json'),

    [Parameter(Mandatory = $true)]
    [int]$TargetProcessId,

    [Parameter(Mandatory = $true)]
    [string]$OutputCalibrationPath,

    [Parameter(Mandatory = $false)]
    [string[]]$PointName
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ('StrategyDefense.Tools.LiveMarchPointerProbe' -as [type] -eq $null) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace StrategyDefense.Tools
{
    public static class LiveMarchPointerProbe
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool GetCursorPos(out POINT point);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool GetClientRect(IntPtr window, out RECT rect);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool ScreenToClient(IntPtr window, ref POINT point);

        [DllImport("user32.dll", EntryPoint = "SetProcessDpiAwarenessContext")]
        private static extern bool SetProcessDpiAwarenessContextNative(IntPtr value);

        public static void EnablePerMonitorDpiAwareness()
        {
            try { SetProcessDpiAwarenessContextNative(new IntPtr(-4)); }
            catch (EntryPointNotFoundException) { }
        }
    }
}
'@
}

[StrategyDefense.Tools.LiveMarchPointerProbe]::EnablePerMonitorDpiAwareness()

if (-not (Test-Path -LiteralPath $TemplatePath -PathType Leaf)) {
    throw "Calibration template does not exist: $TemplatePath"
}
if (Test-Path -LiteralPath $OutputCalibrationPath) {
    throw "Output already exists; calibration files are immutable: $OutputCalibrationPath"
}

$calibration = Get-Content -LiteralPath $TemplatePath -Raw -Encoding UTF8 | ConvertFrom-Json
$process = Get-Process -Id $TargetProcessId -ErrorAction Stop
if ($process.MainWindowHandle -eq 0) { throw 'Target process has no visible main window.' }
$window = [IntPtr]$process.MainWindowHandle
$rect = [StrategyDefense.Tools.LiveMarchPointerProbe+RECT]::new()
if (-not [StrategyDefense.Tools.LiveMarchPointerProbe]::GetClientRect($window, [ref]$rect)) {
    throw 'GetClientRect failed.'
}
$width = [int]($rect.Right - $rect.Left)
$height = [int]($rect.Bottom - $rect.Top)
$expectedWidth = [int]$calibration.client.width
$expectedHeight = [int]$calibration.client.height
$tolerance = [int]$calibration.client.tolerancePixels
if ([Math]::Abs($width - $expectedWidth) -gt $tolerance -or
    [Math]::Abs($height - $expectedHeight) -gt $tolerance) {
    throw "Player client is ${width}x${height}; expected ${expectedWidth}x${expectedHeight} (+/-${tolerance})."
}

$available = @($calibration.points.PSObject.Properties.Name)
$requested = if ($PointName -and $PointName.Count -gt 0) { @($PointName) } else { $available }
foreach ($name in $requested) {
    if ($available -cnotcontains $name) { throw "Unknown calibration point: $name" }
}

foreach ($name in $requested) {
    $entry = $calibration.points.PSObject.Properties[$name].Value
    Write-Host ''
    Write-Host "Move the pointer to [$name] $($entry.purpose), then press Enter. This tool will not click." -ForegroundColor Cyan
    [void](Read-Host)
    $point = [StrategyDefense.Tools.LiveMarchPointerProbe+POINT]::new()
    if (-not [StrategyDefense.Tools.LiveMarchPointerProbe]::GetCursorPos([ref]$point)) {
        throw 'GetCursorPos failed.'
    }
    if (-not [StrategyDefense.Tools.LiveMarchPointerProbe]::ScreenToClient($window, [ref]$point)) {
        throw 'ScreenToClient failed.'
    }
    if ($point.X -lt 0 -or $point.X -ge $width -or $point.Y -lt 0 -or $point.Y -ge $height) {
        throw "Captured point ($($point.X),$($point.Y)) is outside the Player client."
    }
    $entry.x = [int]$point.X
    $entry.y = [int]$point.Y
    Write-Host "Recorded $name = ($($entry.x), $($entry.y))" -ForegroundColor Green
}

$missing = @()
foreach ($property in $calibration.points.PSObject.Properties) {
    $entry = $property.Value
    if ([bool]$entry.required -and ($null -eq $entry.x -or $null -eq $entry.y)) {
        $missing += $property.Name
    }
}
$calibration.calibrated = $missing.Count -eq 0
$calibration.processName = $process.ProcessName
$calibration | Add-Member -NotePropertyName targetProcessIdAtCalibration -NotePropertyValue $TargetProcessId -Force
$calibration | Add-Member -NotePropertyName measuredClient -NotePropertyValue ([pscustomobject]@{
    width = $width
    height = $height
}) -Force
$calibration | Add-Member -NotePropertyName calibratedAtUtc -NotePropertyValue ((Get-Date).ToUniversalTime().ToString('o')) -Force
$calibration | Add-Member -NotePropertyName measurementContract -NotePropertyValue 'GET_CURSOR_POS_ONLY_NO_CLICK' -Force

$parent = Split-Path -Parent ([System.IO.Path]::GetFullPath($OutputCalibrationPath))
if (-not (Test-Path -LiteralPath $parent)) { [void](New-Item -ItemType Directory -Path $parent) }
$json = $calibration | ConvertTo-Json -Depth 20
[System.IO.File]::WriteAllText(
    [System.IO.Path]::GetFullPath($OutputCalibrationPath),
    $json + [Environment]::NewLine,
    [System.Text.UTF8Encoding]::new($false))

if ($missing.Count -gt 0) {
    Write-Host "CALIBRATION_PARTIAL missing=$($missing -join ',')" -ForegroundColor Yellow
}
else {
    Write-Host 'CALIBRATION_COMPLETE' -ForegroundColor Green
}

