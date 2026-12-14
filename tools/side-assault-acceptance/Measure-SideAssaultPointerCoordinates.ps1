[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$CalibrationPath = (Join-Path $PSScriptRoot 'SIDE_ASSAULT_POINTER_CALIBRATION.template.json'),

    [Parameter(Mandatory = $false)]
    [string]$OutputCalibrationPath = (Join-Path $PSScriptRoot 'SIDE_ASSAULT_POINTER_CALIBRATION.calibrated.json'),

    [Parameter(Mandatory = $false)]
    [string]$ProcessName,

    [Parameter(Mandatory = $false)]
    [int]$TargetProcessId = 0,

    [Parameter(Mandatory = $false)]
    [string[]]$PointName,

    [Parameter(Mandatory = $false)]
    [switch]$IncludeOptional
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not [System.Runtime.InteropServices.RuntimeInformation]::IsOSPlatform(
    [System.Runtime.InteropServices.OSPlatform]::Windows)) {
    throw 'Pointer calibration can execute only on Windows.'
}

if (-not ('StrategyDefense.Tools.SideAssaultCalibrationNative' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace StrategyDefense.Tools
{
    public static class SideAssaultCalibrationNative
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool GetCursorPos(out POINT point);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool ScreenToClient(IntPtr hWnd, ref POINT point);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);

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

function Get-TargetProcess([string]$Name, [int]$ExplicitId) {
    if ($ExplicitId -gt 0) {
        $process = Get-Process -Id $ExplicitId -ErrorAction Stop
        if ($process.MainWindowHandle -eq 0) { throw "Process $ExplicitId has no main window." }
        return $process
    }
    if ([string]::IsNullOrWhiteSpace($Name)) { throw 'ProcessName or TargetProcessId is required.' }
    $matches = @(Get-Process -Name $Name -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
    if ($matches.Count -eq 0) { throw "No visible process named '$Name' was found. This tool never launches Player." }
    if ($matches.Count -gt 1) { throw "Multiple visible '$Name' processes exist. Pass -TargetProcessId." }
    return $matches[0]
}

function Set-Property($Object, [string]$Name, $Value) {
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property) { $Object | Add-Member -NotePropertyName $Name -NotePropertyValue $Value }
    else { $property.Value = $Value }
}

$resolvedInput = (Resolve-Path -LiteralPath $CalibrationPath).Path
$resolvedOutput = [System.IO.Path]::GetFullPath($OutputCalibrationPath)
if ($resolvedInput -ceq $resolvedOutput) { throw 'OutputCalibrationPath must not overwrite the source calibration template.' }
if (Test-Path -LiteralPath $resolvedOutput) {
    throw "Output calibration already exists; choose a new path to preserve prior calibration: $resolvedOutput"
}
$calibration = Get-Content -LiteralPath $resolvedInput -Raw -Encoding UTF8 | ConvertFrom-Json
if ([string]$calibration.modeId -cne 'SIDE_ASSAULT_MODE_V1') { throw 'Calibration modeId must be SIDE_ASSAULT_MODE_V1.' }

[StrategyDefense.Tools.SideAssaultCalibrationNative]::EnablePerMonitorDpiAwareness()
$effectiveProcessName = if ([string]::IsNullOrWhiteSpace($ProcessName)) {
    [string]$calibration.processName
} else { $ProcessName }
$target = Get-TargetProcess $effectiveProcessName $TargetProcessId
$windowHandle = [IntPtr]$target.MainWindowHandle
$rect = [StrategyDefense.Tools.SideAssaultCalibrationNative+RECT]::new()
if (-not [StrategyDefense.Tools.SideAssaultCalibrationNative]::GetClientRect($windowHandle, [ref]$rect)) {
    throw 'GetClientRect failed.'
}
$liveWidth = [int]($rect.Right - $rect.Left)
$liveHeight = [int]($rect.Bottom - $rect.Top)
$tolerance = [int]$calibration.client.tolerancePixels
if ([Math]::Abs($liveWidth - [int]$calibration.client.width) -gt $tolerance -or
    [Math]::Abs($liveHeight - [int]$calibration.client.height) -gt $tolerance) {
    throw "Live client is ${liveWidth}x${liveHeight}; calibration contract is $($calibration.client.width)x$($calibration.client.height) (+/- $tolerance)."
}

$availableNames = @($calibration.points.PSObject.Properties | ForEach-Object { $_.Name })
if ($null -ne $PointName -and $PointName.Count -gt 0) {
    foreach ($requested in $PointName) {
        if ($availableNames -cnotcontains $requested) { throw "Unknown calibration point: $requested" }
    }
    $namesToMeasure = @($PointName)
}
else {
    $namesToMeasure = @($calibration.points.PSObject.Properties | Where-Object {
        $IncludeOptional -or [bool]$_.Value.required
    } | ForEach-Object { $_.Name })
}

Write-Host "SIDE_ASSAULT pointer calibration for PID $($target.Id), client ${liveWidth}x${liveHeight}."
Write-Host 'This helper reads cursor position only. It does not click, launch, close, or change the Player.'
foreach ($name in $namesToMeasure) {
    $point = $calibration.points.PSObject.Properties[$name].Value
    $purpose = [string]$point.purpose
    while ($true) {
        $answer = Read-Host "Move the real cursor over $name ($purpose), then press Enter; Q aborts"
        if ($answer -ceq 'Q') { throw 'Calibration aborted by operator; no output file was written.' }
        $cursor = [StrategyDefense.Tools.SideAssaultCalibrationNative+POINT]::new()
        if (-not [StrategyDefense.Tools.SideAssaultCalibrationNative]::GetCursorPos([ref]$cursor)) {
            throw 'GetCursorPos failed.'
        }
        if (-not [StrategyDefense.Tools.SideAssaultCalibrationNative]::ScreenToClient($windowHandle, [ref]$cursor)) {
            throw 'ScreenToClient failed.'
        }
        if ($cursor.X -lt 0 -or $cursor.X -ge $liveWidth -or $cursor.Y -lt 0 -or $cursor.Y -ge $liveHeight) {
            Write-Warning "Cursor ($($cursor.X),$($cursor.Y)) is outside the Player client; try again."
            continue
        }
        $point.x = [int]$cursor.X
        $point.y = [int]$cursor.Y
        Write-Host "Recorded $name = ($($point.x),$($point.y))."
        break
    }
}

$missingRequired = @($calibration.points.PSObject.Properties | Where-Object {
    [bool]$_.Value.required -and ($null -eq $_.Value.x -or $null -eq $_.Value.y)
} | ForEach-Object { $_.Name })
Set-Property $calibration 'calibrated' ($missingRequired.Count -eq 0)
Set-Property $calibration 'calibratedAtUtc' ((Get-Date).ToUniversalTime().ToString('o'))
Set-Property $calibration 'calibratedProcessId' ([int]$target.Id)
Set-Property $calibration 'calibratedWindowTitle' ([string]$target.MainWindowTitle)
Set-Property $calibration 'sourceTemplate' ([System.IO.Path]::GetFileName($resolvedInput))

$outputParent = Split-Path -Parent $resolvedOutput
if (-not (Test-Path -LiteralPath $outputParent)) { [void](New-Item -ItemType Directory -Path $outputParent -Force) }
$json = $calibration | ConvertTo-Json -Depth 20
[System.IO.File]::WriteAllText($resolvedOutput, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))

[pscustomobject]@{
    outputCalibration = $resolvedOutput
    calibrated = [bool]$calibration.calibrated
    measuredPoints = $namesToMeasure
    missingRequiredPoints = $missingRequired
    processId = [int]$target.Id
    client = @{ width = $liveWidth; height = $liveHeight }
} | ConvertTo-Json -Depth 10
