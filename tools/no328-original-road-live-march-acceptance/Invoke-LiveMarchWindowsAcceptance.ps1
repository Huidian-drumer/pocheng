[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$PlanPath = (Join-Path $PSScriptRoot 'LIVE_MARCH_POINTER_PLAN.template.json'),

    [Parameter(Mandatory = $false)]
    [string]$CalibrationPath = (Join-Path $PSScriptRoot 'LIVE_MARCH_POINTER_CALIBRATION.template.json'),

    [Parameter(Mandatory = $false)]
    [string]$EvidenceDirectory,

    [Parameter(Mandatory = $false)]
    [string]$RecorderDirectory,

    [Parameter(Mandatory = $false)]
    [string]$ProcessName,

    [Parameter(Mandatory = $false)]
    [int]$TargetProcessId = 0,

    [Parameter(Mandatory = $false)]
    [switch]$ValidateOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:FrozenIdentity = [ordered]@{
    modeId = 'NO328_ORIGINAL_ROAD_LIVE_MARCH_V1'
    mapId = 'MAP01_FRONTIER_VILLAGE'
    layoutId = 'NO328_ORIGINAL_ROAD_LIVE_MARCH_V1'
    mapLayoutVersion = 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1@1.1.0'
    contentHash = 'sha256:5c3c597db5afd79e0c557dd77f11f305f1f7d44bc4322a390b7fae6f232cd967'
    mapHash = 'sha256:5c3c597db5afd79e0c557dd77f11f305f1f7d44bc4322a390b7fae6f232cd967'
    contractId = 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1'
    contractVersion = '1.1.0'
    contractHash = 'sha256:5c3c597db5afd79e0c557dd77f11f305f1f7d44bc4322a390b7fae6f232cd967'
    configId = 'NO328_ORIGINAL_ROAD_LIVE_MARCH_CONFIG_V1'
    configVersion = '1.0.0'
    rulesBuildId = 'NO328_ORIGINAL_ROAD_LIVE_MARCH_RULES_2026_10_08_V1'
    rulesBuildHash = 'sha256:b66ae87b316724c4ac6634296393d99892940c8bac6a663d73c3c750bef1345a'
    bundleId = 'no328-original-road-live-march-host'
    bundleHash = 'sha256:eab5f28798d71b86c33a97afd3e40a7eb9b27923266df883a40e31b9750d55a0'
}
$script:FrozenPlayer = [ordered]@{
    executableFileName = 'StrategyDefenseNO328OriginalRoadLiveMarch.exe'
    executableSha256 = 'dd1e0cb3707d7d23f495c88a8c32bc7701ec00f69cd37560860feacf85294623'
    managedAssemblyRelativePath = 'StrategyDefenseNO328OriginalRoadLiveMarch_Data/Managed/Assembly-CSharp.dll'
    managedAssemblySha256 = '8e0c6a0ce66a6cc2eed38a4566830336ee23ab32373400955a471056062fc8ab'
    globalGameManagersRelativePath = 'StrategyDefenseNO328OriginalRoadLiveMarch_Data/globalgamemanagers'
    globalGameManagersSha256 = 'd81e61cee277f13ffb086f8cc36bf6cd402f392473635b9787a57b157d3aa9b6'
    packagedContractRelativePath = 'StrategyDefenseNO328OriginalRoadLiveMarch_Data/StreamingAssets/config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json'
    packagedContractSha256 = '45928ce2de287b9247f369cb53b326c36eac5c1ab642df6e775c1da1b0fd3f4f'
}
$script:AllowedObservationPaths = @('/health', '/snapshot')
$script:ObservationClient = $null
$script:Plan = $null
$script:Calibration = $null
$script:EvidenceDirectory = $null
$script:RecorderDirectory = $null
$script:WindowHandle = [IntPtr]::Zero
$script:ClientGeometry = $null
$script:TargetProcess = $null
$script:ManagedAssemblyPath = $null
$script:ManagedAssemblySha256 = $null
$script:GlobalGameManagersPath = $null
$script:GlobalGameManagersSha256 = $null
$script:PackagedContractPath = $null
$script:PackagedContractSha256 = $null
$script:RunStartedAtUtc = $null
$script:CurrentMatchId = ''
$script:PendingOldMatchId = ''
$script:EventCursor = 0L
$script:SeenSnapshotKeys = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$script:SeenEventKeys = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$script:BufferedEvents = [System.Collections.Generic.List[object]]::new()
$script:CurrentCaseId = ''
$script:PointerClickCount = 0
$script:KeyInputCount = 0
$script:SnapshotCount = 0
$script:EventCount = 0
$script:Screenshots = [System.Collections.Generic.List[object]]::new()
$script:CopiedRecorderFiles = [System.Collections.Generic.List[object]]::new()
$script:CollectedArtifacts = [System.Collections.Generic.List[object]]::new()
$script:LastSnapshot = $null
$script:LastHealth = $null

function Read-JsonFile([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "JSON file does not exist: $Path" }
    return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json)
}

function Write-JsonFile([string]$Path, $Value, [int]$Depth = 64) {
    $json = $Value | ConvertTo-Json -Depth $Depth
    [System.IO.File]::WriteAllText($Path, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Append-JsonLine([string]$Path, $Value) {
    $json = $Value | ConvertTo-Json -Depth 64 -Compress
    [System.IO.File]::AppendAllText($Path, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Get-PropertyValue($Object, [string]$Name) {
    if ($null -eq $Object) { return $null }
    if ($Object -is [System.Collections.IDictionary]) {
        if ($Object.Contains($Name)) { return $Object[$Name] }
        return $null
    }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property) { return $null }
    return $property.Value
}

function Resolve-ValuePath($Root, [string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { return $Root }
    $current = $Root
    foreach ($segment in $Path.Split('.')) {
        if ($null -eq $current) { return $null }
        if ($segment -match '^(?<name>[^\[]+)\[(?<index>\d+)\]$') {
            $current = Get-PropertyValue $current $Matches.name
            if ($null -eq $current) { return $null }
            $items = @($current)
            $index = [int]$Matches.index
            if ($index -ge $items.Count) { return $null }
            $current = $items[$index]
        }
        else { $current = Get-PropertyValue $current $segment }
    }
    return $current
}

function Resolve-FirstValuePath($Root, $Paths) {
    foreach ($path in @($Paths)) {
        if ([string]::IsNullOrWhiteSpace([string]$path)) { continue }
        $value = Resolve-ValuePath $Root ([string]$path)
        if ($null -ne $value) { return $value }
    }
    return $null
}

function Test-FiniteNumber([AllowNull()]$Value) {
    if ($null -eq $Value -or $Value -is [string] -or $Value -is [bool]) { return $false }
    try { $number = [double]$Value } catch { return $false }
    return [double]::IsFinite($number)
}

function Test-Placeholder([AllowNull()]$Value) {
    return $null -eq $Value -or [string]::IsNullOrWhiteSpace([string]$Value) -or
        ([string]$Value).StartsWith('__FILL_', [StringComparison]::Ordinal)
}

function Test-Condition([AllowNull()]$Actual, $Condition) {
    $operator = [string](Get-PropertyValue $Condition 'operator')
    if ([string]::IsNullOrWhiteSpace($operator)) { $operator = 'equals' }
    $expected = Get-PropertyValue $Condition 'value'
    switch ($operator) {
        'equals' { return [string]$Actual -ceq [string]$expected }
        'notEquals' { return [string]$Actual -cne [string]$expected }
        'oneOf' { return @($expected) -ccontains [string]$Actual }
        'containsText' { return $null -ne $Actual -and ([string]$Actual).Contains([string]$expected, [StringComparison]::Ordinal) }
        'exists' { return $null -ne $Actual }
        'notExists' { return $null -eq $Actual }
        'notBlank' { return $null -ne $Actual -and -not [string]::IsNullOrWhiteSpace([string]$Actual) }
        'truthy' { return $Actual -is [bool] -and [bool]$Actual }
        'falsey' { return $Actual -is [bool] -and -not [bool]$Actual }
        'greaterThanOrEqual' { return (Test-FiniteNumber $Actual) -and [double]$Actual -ge [double]$expected }
        'lessThanOrEqual' { return (Test-FiniteNumber $Actual) -and [double]$Actual -le [double]$expected }
        default { throw "Unsupported condition operator '$operator'." }
    }
}

function Test-ObjectConditions($Object, $Conditions) {
    foreach ($condition in @($Conditions)) {
        $actual = Resolve-ValuePath $Object ([string]$condition.path)
        if (-not (Test-Condition $actual $condition)) { return $false }
    }
    return $true
}

function Get-PlanValidation($Plan, $Calibration) {
    $errors = [System.Collections.Generic.List[string]]::new()
    $pending = [System.Collections.Generic.List[string]]::new()
    if ([string]$Plan.schemaVersion -cne '1.0.0') { $errors.Add('Plan schemaVersion must be 1.0.0.') }
    if ([string]$Plan.task -cne 'NO328_ORIGINAL_ROAD_LIVE_MARCH_INTEGRATION') { $errors.Add('Unexpected task id.') }
    if ([string]$Plan.evidenceClassification -cne 'ARTIFICIAL_UI_DRIVEN') { $errors.Add('evidenceClassification must be ARTIFICIAL_UI_DRIVEN.') }
    if ([string]$Plan.inputContract -cne 'OS_SETCURSORPOS_SENDINPUT_ONLY') { $errors.Add('Input contract must prohibit direct button/API calls.') }
    if ([string]$Plan.observationContract -cne 'GET_ONLY_HEALTH_SNAPSHOT_EVENTS_NO_WRITES') { $errors.Add('Observation contract must be GET-only.') }
    try {
        $bridgeUri = [Uri]$Plan.bridgeBaseUrl
        if ($bridgeUri.Scheme -cne 'http' -or @('127.0.0.1', 'localhost', '::1') -cnotcontains $bridgeUri.Host -or $bridgeUri.Port -ne 4322) {
            $errors.Add('bridgeBaseUrl must be the frozen HTTP loopback service on port 4322.')
        }
    } catch { $errors.Add('bridgeBaseUrl is invalid.') }

    foreach ($property in $script:FrozenIdentity.GetEnumerator()) {
        $actual = Get-PropertyValue $Plan.expectedIdentity $property.Key
        if ([string]$actual -cne [string]$property.Value) { $errors.Add("Frozen identity mismatch: $($property.Key).") }
    }
    foreach ($field in @('modeId','mapId','layoutId','mapLayoutVersion','contentHash','mapHash','contractId','contractVersion','contractHash','configId','configVersion','rulesBuildId','rulesBuildHash','bundleId','bundleHash')) {
        if (Test-Placeholder (Get-PropertyValue $Plan.expectedIdentity $field)) { $pending.Add("expectedIdentity.$field") }
    }
    if (Test-Placeholder $Plan.processName) { $pending.Add('processName') }
    foreach ($property in $script:FrozenPlayer.GetEnumerator()) {
        if ([string](Get-PropertyValue $Plan.expectedPlayer $property.Key) -cne [string]$property.Value) {
            $errors.Add("Frozen Player mismatch: $($property.Key).")
        }
    }
    if ([string]$Calibration.modeId -cne [string]$Plan.expectedIdentity.modeId) { $errors.Add('Calibration modeId does not match the frozen mode.') }
    if ([string]$Calibration.processName -cne [string]$Plan.processName) { $errors.Add('Calibration processName does not match the frozen Player.') }

    $routes = @($Plan.routeMappings)
    $main = @($routes | Where-Object { [string]$_.playerRouteId -ceq 'MAIN' })
    $flank = @($routes | Where-Object { [string]$_.playerRouteId -ceq 'FLANK' })
    if ($main.Count -ne 1 -or [string]$main[0].contractRouteId -cne 'BLUE' -or [int]$main[0].requiredNodeCount -ne 30) {
        $errors.Add('MAIN must map exactly to BLUE with 30 required nodes.')
    }
    if ($flank.Count -ne 1 -or [string]$flank[0].contractRouteId -cne 'YELLOW' -or [int]$flank[0].requiredNodeCount -ne 38) {
        $errors.Add('FLANK must map exactly to YELLOW with 38 required nodes.')
    }

    $allowedActions = @('waitHealth','waitSnapshot','waitHudReady','waitEvent','waitMatchChange','waitCollection','waitMilliseconds','click','key','capture','collectArtifact','collectRecorder','saveFinalSnapshot','caseStart','caseEnd')
    $requiredPoints = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $declaredFiles = [System.Collections.Generic.List[string]]::new()
    $caseStarts = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $caseEnds = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $keyActions = [System.Collections.Generic.List[object]]::new()
    $captureActions = [System.Collections.Generic.List[object]]::new()
    $collectActions = [System.Collections.Generic.List[object]]::new()
    $actionIndex = -1
    foreach ($action in @($Plan.actions)) {
        $actionIndex += 1
        $kind = [string]$action.kind
        if ($allowedActions -cnotcontains $kind) { $errors.Add("Unsupported or unsafe action kind '$kind'.") }
        if ($kind -ceq 'click') {
            $point = [string]$action.point
            if ([string]::IsNullOrWhiteSpace($point)) { $errors.Add('Every click must name a calibrated point.') }
            else { [void]$requiredPoints.Add($point) }
        }
        if ($kind -ceq 'key') {
            if ([string]$action.key -cne 'F9') { $errors.Add('Only the presentation-only F9 diagnostics toggle is permitted.') }
            $keyActions.Add([pscustomobject]@{ index=$actionIndex; action=$action })
        }
        if ($kind -ceq 'waitMilliseconds' -and ([int]$action.milliseconds -lt 1 -or [int]$action.milliseconds -gt 2000)) {
            $errors.Add('waitMilliseconds must be 1..2000.')
        }
        if ($kind -ceq 'waitHudReady') {
            if ([string]$action.runtimeEvidenceFile -cne 'NO328_ORIGINAL_ROAD_LIVE_MARCH_BRIDGE_RUNTIME.json') {
                $errors.Add('waitHudReady must read the frozen Player bridge-runtime evidence file.')
            }
            if ([int]$action.timeoutSeconds -lt 1 -or [int]$action.timeoutSeconds -gt 120) {
                $errors.Add('waitHudReady timeoutSeconds must be 1..120.')
            }
        }
        if ($kind -ceq 'capture' -or $kind -ceq 'collectArtifact') {
            if ([string]::IsNullOrWhiteSpace([string]$action.file)) { $errors.Add("$kind must declare a destination file.") }
            else { $declaredFiles.Add([string]$action.file) }
        }
        if ($kind -ceq 'capture') { $captureActions.Add([pscustomobject]@{ index=$actionIndex; action=$action }) }
        if ($kind -ceq 'collectArtifact') { $collectActions.Add([pscustomobject]@{ index=$actionIndex; action=$action }) }
        if ($kind -ceq 'caseStart') { [void]$caseStarts.Add([string]$action.caseId) }
        if ($kind -ceq 'caseEnd') { [void]$caseEnds.Add([string]$action.caseId) }
    }
    foreach ($required in @($Plan.requiredCaptures)) {
        if ($declaredFiles -cnotcontains [string]$required) { $errors.Add("Required evidence image missing from actions: $required") }
    }
    foreach ($caseId in @('MAIN_SINGLE','FLANK_SINGLE','MULTI_SQUAD')) {
        if (-not $caseStarts.Contains($caseId) -or -not $caseEnds.Contains($caseId)) { $errors.Add("Case $caseId is incomplete.") }
    }
    if ($keyActions.Count -ne 2) { $errors.Add('The plan must contain exactly two F9 diagnostics toggles.') }
    $debugCapture = @($captureActions | Where-Object { [string]$_.action.file -ceq '08_合同与实际轨迹调试对照.png' })
    if ($debugCapture.Count -ne 1 -or (Get-PropertyValue $debugCapture[0].action 'debugOnly') -ne $true) {
        $errors.Add('Evidence 08 must be a debug-only direct client capture.')
    }
    elseif ($keyActions.Count -eq 2 -and -not ($keyActions[0].index -lt $debugCapture[0].index -and $debugCapture[0].index -lt $keyActions[1].index)) {
        $errors.Add('Evidence 08 must be captured between the two F9 diagnostics toggles.')
    }
    foreach ($collected in $collectActions) {
        if ([string]$collected.action.sourcePattern -like '*TRACE_CONTRACT_DEBUG*') {
            $errors.Add('The Runtime does not generate TRACE_CONTRACT_DEBUG screenshots; use the controlled F9 capture.')
        }
    }
    foreach ($bridgeImage in @('02_主路真实过桥.png','04_侧路真实过桥.png')) {
        $capture = @($captureActions | Where-Object { [string]$_.action.file -ceq $bridgeImage })
        if ($capture.Count -ne 1 -or $capture[0].index -lt 1) { $errors.Add("Bridge evidence capture is missing: $bridgeImage"); continue }
        $previous = @($Plan.actions)[$capture[0].index - 1]
        if ([string]$previous.kind -cne 'waitMilliseconds' -or [int]$previous.milliseconds -lt 500) {
            $errors.Add("Bridge evidence $bridgeImage must follow a presenter settle wait of at least 500ms.")
        }
    }
    $exitCapture = @($captureActions | Where-Object { [string]$_.action.file -ceq '06_出口占用中文提示.png' })
    if ($exitCapture.Count -ne 1 -or $exitCapture[0].index -lt 1) { $errors.Add('Exit-occupied Chinese feedback capture is missing.') }
    else {
        $previous = @($Plan.actions)[$exitCapture[0].index - 1]
        if ([string]$previous.kind -cne 'waitMilliseconds' -or [int]$previous.milliseconds -lt 250) {
            $errors.Add('Exit-occupied feedback capture must wait at least 250ms for the Player HUD.')
        }
    }
    foreach ($point in $requiredPoints) {
        $property = $Calibration.points.PSObject.Properties[$point]
        if ($null -eq $property) { $errors.Add("Calibration has no point '$point'."); continue }
        $entry = $property.Value
        if (-not (Test-FiniteNumber $entry.x) -or -not (Test-FiniteNumber $entry.y)) { $pending.Add("calibration.$point") }
    }
    if (-not [bool]$Calibration.calibrated) { $pending.Add('calibration.calibrated') }
    return [pscustomobject]@{ errors = @($errors); pending = @($pending | Sort-Object -Unique) }
}

function Add-LiveMarchNativeType {
    if ('StrategyDefense.Tools.LiveMarchNativeInput' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace StrategyDefense.Tools
{
    public static class LiveMarchNativeInput
    {
        [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
        [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
        [StructLayout(LayoutKind.Sequential)] private struct INPUT { public uint type; public InputUnion U; }
        [StructLayout(LayoutKind.Explicit)] private struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
        }
        [StructLayout(LayoutKind.Sequential)] private struct MOUSEINPUT
        {
            public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
        }
        [StructLayout(LayoutKind.Sequential)] private struct KEYBDINPUT
        {
            public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
        }
        private const uint INPUT_MOUSE = 0;
        private const uint INPUT_KEYBOARD = 1;
        private const uint LEFT_DOWN = 0x0002;
        private const uint LEFT_UP = 0x0004;
        private const uint KEY_UP = 0x0002;
        [DllImport("user32.dll", SetLastError = true)] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);
        [DllImport("user32.dll", SetLastError = true)] public static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
        [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint attach, uint attachTo, bool value);
        [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern IntPtr SetActiveWindow(IntPtr hWnd);
        [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int command);
        [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint count, INPUT[] inputs, int size);
        [DllImport("user32.dll", EntryPoint = "SetProcessDpiAwarenessContext")] private static extern bool SetProcessDpiAwarenessContextNative(IntPtr value);
        public static void EnablePerMonitorDpiAwareness() { try { SetProcessDpiAwarenessContextNative(new IntPtr(-4)); } catch (EntryPointNotFoundException) { } }
        public static bool FocusWindow(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return false;
            ShowWindow(hWnd, 9);
            uint ignored; uint targetThread = GetWindowThreadProcessId(hWnd, out ignored); uint current = GetCurrentThreadId();
            IntPtr foreground = GetForegroundWindow(); uint foregroundThread = foreground == IntPtr.Zero ? 0 : GetWindowThreadProcessId(foreground, out ignored);
            bool attachedTarget = false; bool attachedForeground = false;
            try
            {
                if (targetThread != 0 && targetThread != current) attachedTarget = AttachThreadInput(current, targetThread, true);
                if (foregroundThread != 0 && foregroundThread != current && foregroundThread != targetThread) attachedForeground = AttachThreadInput(current, foregroundThread, true);
                BringWindowToTop(hWnd); SetActiveWindow(hWnd); SetForegroundWindow(hWnd);
            }
            finally
            {
                if (attachedForeground) AttachThreadInput(current, foregroundThread, false);
                if (attachedTarget) AttachThreadInput(current, targetThread, false);
            }
            return GetForegroundWindow() == hWnd;
        }
        public static void LeftClick()
        {
            SendMouse(LEFT_DOWN); SendMouse(LEFT_UP);
        }
        public static void PressF9()
        {
            SendKey(0x78, 0); SendKey(0x78, KEY_UP);
        }
        private static void SendMouse(uint flags)
        {
            INPUT[] inputs = new INPUT[1]; inputs[0].type = INPUT_MOUSE; inputs[0].U.mi.dwFlags = flags;
            uint sent = SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
            if (sent != 1) throw new InvalidOperationException("Windows SendInput mouse injection failed.");
        }
        private static void SendKey(ushort virtualKey, uint flags)
        {
            INPUT[] inputs = new INPUT[1]; inputs[0].type = INPUT_KEYBOARD;
            inputs[0].U.ki.wVk = virtualKey; inputs[0].U.ki.dwFlags = flags;
            uint sent = SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
            if (sent != 1) throw new InvalidOperationException("Windows SendInput keyboard injection failed.");
        }
    }
}
'@
}

function Resolve-TargetProcess([string]$Name, [int]$Id) {
    if ($Id -gt 0) {
        $process = Get-Process -Id $Id -ErrorAction Stop
        if ($process.MainWindowHandle -eq 0) { throw "Process $Id has no visible main window." }
        return $process
    }
    if ([string]::IsNullOrWhiteSpace($Name)) { throw 'ProcessName or TargetProcessId is required.' }
    $matches = @(Get-Process -Name $Name -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
    if ($matches.Count -eq 0) { throw "No visible Windows Player process named '$Name' was found. The harness never launches it." }
    if ($matches.Count -gt 1) { throw "Multiple visible processes named '$Name' exist. Pass -TargetProcessId." }
    return $matches[0]
}

function Get-ClientGeometry([IntPtr]$WindowHandle) {
    $rect = [StrategyDefense.Tools.LiveMarchNativeInput+RECT]::new()
    if (-not [StrategyDefense.Tools.LiveMarchNativeInput]::GetClientRect($WindowHandle, [ref]$rect)) { throw 'GetClientRect failed.' }
    $origin = [StrategyDefense.Tools.LiveMarchNativeInput+POINT]::new()
    if (-not [StrategyDefense.Tools.LiveMarchNativeInput]::ClientToScreen($WindowHandle, [ref]$origin)) { throw 'ClientToScreen failed.' }
    return [pscustomobject]@{ left = $origin.X; top = $origin.Y; width = $rect.Right - $rect.Left; height = $rect.Bottom - $rect.Top }
}

function Assert-Foreground {
    if (-not [StrategyDefense.Tools.LiveMarchNativeInput]::FocusWindow($script:WindowHandle)) {
        throw 'Could not focus Player; refusing to inject input.'
    }
    Start-Sleep -Milliseconds 70
    if ([StrategyDefense.Tools.LiveMarchNativeInput]::GetForegroundWindow() -ne $script:WindowHandle) {
        throw 'Player is not foreground; refusing to inject input.'
    }
}

function Invoke-RealPointerClick($Point) {
    Assert-Foreground
    $x = [int]$Point.x; $y = [int]$Point.y
    if ($x -lt 0 -or $x -ge $script:ClientGeometry.width -or $y -lt 0 -or $y -ge $script:ClientGeometry.height) {
        throw "Pointer coordinate ($x,$y) is outside Player client."
    }
    $screenX = $script:ClientGeometry.left + $x; $screenY = $script:ClientGeometry.top + $y
    if (-not [StrategyDefense.Tools.LiveMarchNativeInput]::SetCursorPos($screenX, $screenY)) { throw 'SetCursorPos failed.' }
    Start-Sleep -Milliseconds 60
    [StrategyDefense.Tools.LiveMarchNativeInput]::LeftClick()
    $script:PointerClickCount += 1
    return [ordered]@{ clientX = $x; clientY = $y; screenX = $screenX; screenY = $screenY; button = 'left' }
}

function Invoke-PresentationDiagnosticsKey([string]$Key) {
    if ($Key -cne 'F9') { throw "Key '$Key' is not allowlisted." }
    Assert-Foreground
    [StrategyDefense.Tools.LiveMarchNativeInput]::PressF9()
    $script:KeyInputCount += 1
    return [ordered]@{ key='F9'; purpose='PRESENTATION_DIAGNOSTICS_OVERLAY_TOGGLE'; gameplayCommand=$false }
}

function Capture-ClientScreenshot([string]$Path) {
    Assert-Foreground
    Add-Type -AssemblyName System.Drawing
    $bitmap = [System.Drawing.Bitmap]::new($script:ClientGeometry.width, $script:ClientGeometry.height)
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.CopyFromScreen($script:ClientGeometry.left, $script:ClientGeometry.top, 0, 0,
                [System.Drawing.Size]::new($script:ClientGeometry.width, $script:ClientGeometry.height),
                [System.Drawing.CopyPixelOperation]::SourceCopy)
        } finally { $graphics.Dispose() }
        $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $bitmap.Dispose() }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-ObservationPayload([string]$RelativePath) {
    $allowed = $script:AllowedObservationPaths -ccontains $RelativePath -or
        $RelativePath.StartsWith('/events?after=', [StringComparison]::Ordinal)
    if (-not $allowed) { throw "GET path is not allowlisted: $RelativePath" }
    if ($null -eq $script:ObservationClient) {
        Add-Type -AssemblyName System.Net.Http
        $handler = [System.Net.Http.HttpClientHandler]::new()
        $handler.UseProxy = $false; $handler.Proxy = $null; $handler.AllowAutoRedirect = $false
        $script:ObservationClient = [System.Net.Http.HttpClient]::new($handler, $true)
        $script:ObservationClient.Timeout = [TimeSpan]::FromSeconds(10)
    }
    $uri = ([string]$script:Plan.bridgeBaseUrl).TrimEnd('/') + $RelativePath
    $response = $script:ObservationClient.GetAsync($uri).GetAwaiter().GetResult()
    if (-not $response.IsSuccessStatusCode) { throw "GET $RelativePath returned HTTP $([int]$response.StatusCode)." }
    return ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json)
}

function Unwrap-Document($Payload, [string]$Name) {
    $wrapped = Get-PropertyValue $Payload $Name
    if ($null -ne $wrapped) { return $wrapped }
    return $Payload
}

function Get-IdentityValue($Document, [string]$Field) {
    $direct = Get-PropertyValue $Document $Field
    if ($null -ne $direct) { return $direct }
    foreach ($containerName in @('identity','runtimeIdentity','roadContract','navigationIdentity')) {
        $container = Get-PropertyValue $Document $containerName
        $value = Get-PropertyValue $container $Field
        if ($null -ne $value) { return $value }
    }
    return $null
}

function Assert-RuntimeIdentity($Document, [string]$Source) {
    foreach ($property in $script:Plan.expectedIdentity.PSObject.Properties) {
        $field = $property.Name; $expected = $property.Value; $actual = Get-IdentityValue $Document $field
        if ([string]$actual -cne [string]$expected) { throw "$Source identity mismatch $field expected='$expected' actual='$actual'" }
    }
}

function Write-Action([string]$Kind, [int]$Index, [string]$Label, $Details) {
    $inputChannel = switch ($Kind) {
        'OS_POINTER_CLICK' { 'WINDOWS_OS_POINTER_SETCURSORPOS_SENDINPUT' }
        'OS_SENDINPUT_KEY' { 'WINDOWS_OS_KEYBOARD_SENDINPUT' }
        default { 'NONE' }
    }
    Append-JsonLine (Join-Path $script:EvidenceDirectory 'LIVE_MARCH_POINTER_ACTIONS.jsonl') ([ordered]@{
        recordedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
        task = $script:Plan.task
        evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
        inputChannel = $inputChannel
        observationChannel = 'GET_ONLY_HEALTH_SNAPSHOT_EVENTS'
        directButtonInvocation = $false
        harnessGameplayWriteRequests = 0
        matchId = $script:CurrentMatchId
        caseId = $script:CurrentCaseId
        actionIndex = $Index
        kind = $Kind
        label = $Label
        details = $Details
    })
}

function Sync-Match($Document) {
    $path = [string]$script:Plan.runtimeSchema.matchIdPath
    $matchId = [string](Resolve-ValuePath $Document $path)
    if ([string]::IsNullOrWhiteSpace($matchId)) { throw 'Observed snapshot has no matchId.' }
    if ([string]::IsNullOrWhiteSpace($script:CurrentMatchId)) {
        $script:CurrentMatchId = $matchId; $script:EventCursor = 0L
        return
    }
    if ($matchId -ceq $script:CurrentMatchId) { return }
    if ([string]::IsNullOrWhiteSpace($script:PendingOldMatchId) -or $script:PendingOldMatchId -cne $script:CurrentMatchId) {
        throw "Unexpected match change '$($script:CurrentMatchId)' -> '$matchId'."
    }
    $script:CurrentMatchId = $matchId; $script:EventCursor = 0L; $script:BufferedEvents.Clear()
}

function Record-Snapshot($Snapshot, [string]$Reason) {
    Assert-RuntimeIdentity $Snapshot 'Snapshot'
    Sync-Match $Snapshot
    $sequence = Get-PropertyValue $Snapshot 'snapshotSequence'
    if ($null -eq $sequence) { $sequence = Get-PropertyValue $Snapshot 'tick' }
    $key = "$($script:CurrentMatchId):$sequence"
    if (-not $script:SeenSnapshotKeys.Add($key)) { return }
    Append-JsonLine (Join-Path $script:EvidenceDirectory 'LIVE_MARCH_SNAPSHOTS.jsonl') ([ordered]@{
        observedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
        reason = $Reason
        caseId = $script:CurrentCaseId
        snapshot = $Snapshot
    })
    $schema = $script:Plan.runtimeSchema
    $taskPaths = Get-PropertyValue $schema 'routeTaskCollectionPaths'
    if ($null -eq $taskPaths) { $taskPaths = @((Get-PropertyValue $schema 'routeTaskCollectionPath')) }
    $tasks = Resolve-FirstValuePath $Snapshot $taskPaths
    Append-JsonLine (Join-Path $script:EvidenceDirectory 'LIVE_MARCH_ROUTE_TRACE.jsonl') ([ordered]@{
        observedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
        caseId = $script:CurrentCaseId
        matchId = $script:CurrentMatchId
        tick = Get-PropertyValue $Snapshot 'tick'
        snapshotSequence = Get-PropertyValue $Snapshot 'snapshotSequence'
        phase = Resolve-ValuePath $Snapshot ([string]$schema.phasePath)
        tasks = $tasks
        squads = Resolve-ValuePath $Snapshot ([string]$schema.squadCollectionPath)
        remainingDeploymentRoster = Resolve-ValuePath $Snapshot ([string]$schema.remainingRosterPath)
    })
    $script:SnapshotCount += 1; $script:LastSnapshot = $Snapshot
}

function Get-Snapshot([string]$Reason) {
    $payload = Get-ObservationPayload '/snapshot'
    $snapshot = Unwrap-Document $payload 'snapshot'
    Record-Snapshot $snapshot $Reason
    return $snapshot
}

function Get-Health {
    $payload = Get-ObservationPayload '/health'
    $health = Unwrap-Document $payload 'health'
    Assert-RuntimeIdentity $health 'Health'
    Append-JsonLine (Join-Path $script:EvidenceDirectory 'LIVE_MARCH_HEALTH.jsonl') ([ordered]@{
        observedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
        health = $health
    })
    $script:LastHealth = $health
    return $health
}

function Get-EventKind($Event) {
    $kind = Get-PropertyValue $Event 'kind'
    if ($null -eq $kind) { $kind = Get-PropertyValue $Event 'type' }
    return [string]$kind
}

function Receive-Events {
    if ([string]::IsNullOrWhiteSpace($script:CurrentMatchId)) { return @() }
    $payload = Get-ObservationPayload ("/events?after=" + $script:EventCursor)
    $batch = Get-PropertyValue $payload 'eventBatch'
    if ($null -eq $batch) { $batch = Get-PropertyValue $payload 'events' }
    if ($batch -is [System.Array]) { $events = @($batch); $latest = $script:EventCursor }
    else {
        if ($null -eq $batch) { $batch = $payload }
        if ((Get-PropertyValue $batch 'hasGap') -eq $true) { throw 'Runtime event stream reports hasGap=true.' }
        $events = @((Get-PropertyValue $batch 'events'))
        $latest = Get-PropertyValue $batch 'latestSequence'
    }
    $accepted = [System.Collections.Generic.List[object]]::new()
    foreach ($event in $events) {
        if ($null -eq $event) { continue }
        $eventMatch = [string](Get-PropertyValue $event 'matchId')
        if (-not [string]::IsNullOrWhiteSpace($eventMatch) -and $eventMatch -cne $script:CurrentMatchId) { continue }
        $sequence = Get-PropertyValue $event 'sequence'
        $key = "$($script:CurrentMatchId):$sequence"
        if (-not $script:SeenEventKeys.Add($key)) { continue }
        Append-JsonLine (Join-Path $script:EvidenceDirectory 'LIVE_MARCH_EVENTS.jsonl') ([ordered]@{
            observedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
            caseId = $script:CurrentCaseId
            event = $event
        })
        $script:BufferedEvents.Add($event); $accepted.Add($event); $script:EventCount += 1
        if ($null -ne $sequence) { $script:EventCursor = [Math]::Max($script:EventCursor, [long]$sequence) }
    }
    if ($null -ne $latest) { $script:EventCursor = [Math]::Max($script:EventCursor, [long]$latest) }
    return @($accepted)
}

function Wait-Health([int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $lastError = ''
    do {
        try { return Get-Health } catch { $lastError = $_.Exception.Message }
        Start-Sleep -Milliseconds $script:Plan.pollMilliseconds
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for health: $lastError"
}

function Wait-SnapshotCondition($Condition, [int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $snapshot = Get-Snapshot 'waitSnapshot'
        [void](Receive-Events)
        $actual = Resolve-ValuePath $snapshot ([string]$Condition.path)
        if (Test-Condition $actual $Condition) { return $snapshot }
        Start-Sleep -Milliseconds $script:Plan.pollMilliseconds
    } while ((Get-Date) -lt $deadline)
    throw "Snapshot condition timed out: $($Condition.path) $($Condition.operator)."
}

function Wait-Collection($Action) {
    $deadline = (Get-Date).AddSeconds([int]$Action.timeoutSeconds)
    do {
        $snapshot = Get-Snapshot 'waitCollection'
        [void](Receive-Events)
        $paths = Get-PropertyValue $Action 'collectionPaths'
        if ($null -eq $paths) { $paths = @((Get-PropertyValue $Action 'collectionPath')) }
        $items = @(Resolve-FirstValuePath $snapshot $paths)
        if ($items.Count -ge [int]$Action.minimumCount) {
            $matches = @($items | Where-Object {
                $conditions = Get-PropertyValue $Action 'itemConditions'
                if ($null -eq $conditions) { $conditions = @((Get-PropertyValue $Action 'itemCondition')) }
                Test-ObjectConditions $_ $conditions
            })
            $pass = if ([bool]$Action.allItemsMustMatch) { $matches.Count -eq $items.Count } else { $matches.Count -ge [int]$Action.minimumCount }
            if ($pass) { return $snapshot }
        }
        Start-Sleep -Milliseconds $script:Plan.pollMilliseconds
    } while ((Get-Date) -lt $deadline)
    throw "Collection condition timed out: $(@($paths) -join ' | ')."
}

function Wait-Event($Action) {
    $kinds = if ($null -ne (Get-PropertyValue $Action 'eventKinds')) { @($Action.eventKinds) } else { @([string]$Action.eventKind) }
    $deadline = (Get-Date).AddSeconds([int]$Action.timeoutSeconds)
    do {
        [void](Get-Snapshot 'waitEvent')
        [void](Receive-Events)
        for ($index = 0; $index -lt $script:BufferedEvents.Count; $index += 1) {
            $event = $script:BufferedEvents[$index]
            if ($kinds -cnotcontains (Get-EventKind $event)) { continue }
            if ($null -ne (Get-PropertyValue $Action 'conditions') -and -not (Test-ObjectConditions $event $Action.conditions)) { continue }
            $script:BufferedEvents.RemoveAt($index)
            return $event
        }
        Start-Sleep -Milliseconds $script:Plan.pollMilliseconds
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for event: $($kinds -join ',')."
}

function Wait-MatchChange([int]$TimeoutSeconds) {
    if ([string]::IsNullOrWhiteSpace($script:PendingOldMatchId)) { throw 'waitMatchChange has no pending old match.' }
    $old = $script:PendingOldMatchId
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $snapshot = Get-Snapshot 'waitMatchChange'
        if ($script:CurrentMatchId -cne $old) { $script:PendingOldMatchId = ''; return $snapshot }
        Start-Sleep -Milliseconds $script:Plan.pollMilliseconds
    } while ((Get-Date) -lt $deadline)
    throw "Match did not change from '$old'."
}

function Wait-HudReady($Action) {
    if ([string]::IsNullOrWhiteSpace($script:RecorderDirectory) -or
        -not (Test-Path -LiteralPath $script:RecorderDirectory -PathType Container)) {
        throw 'RecorderDirectory is required and must exist for waitHudReady.'
    }
    if ([string]::IsNullOrWhiteSpace($script:CurrentMatchId)) {
        throw 'waitHudReady requires an authoritative snapshot matchId first.'
    }
    $fileName = [string]$Action.runtimeEvidenceFile
    if ($fileName -cne 'NO328_ORIGINAL_ROAD_LIVE_MARCH_BRIDGE_RUNTIME.json') {
        throw "waitHudReady rejected unexpected runtime evidence file '$fileName'."
    }
    $path = Join-Path $script:RecorderDirectory $fileName
    $processStartedAtUtc = $script:TargetProcess.StartTime.ToUniversalTime().AddSeconds(-2)
    $deadline = (Get-Date).AddSeconds([int]$Action.timeoutSeconds)
    $lastObserved = 'FILE_NOT_FOUND'
    do {
        if (Test-Path -LiteralPath $path -PathType Leaf) {
            try {
                $file = Get-Item -LiteralPath $path
                if ($file.LastWriteTimeUtc -lt $processStartedAtUtc) {
                    $lastObserved = 'STALE_FILE'
                }
                else {
                    $document = Read-JsonFile $path
                    $status = [string](Get-PropertyValue $document 'status')
                    $matchId = [string](Get-PropertyValue $document 'matchId')
                    $snapshotApplied = (Get-PropertyValue $document 'hudSnapshotApplied') -eq $true
                    $controlsInteractable = (Get-PropertyValue $document 'hudSelectionControlsInteractable') -eq $true
                    $activeAndVisible = (Get-PropertyValue $document 'hudActiveAndVisible') -eq $true
                    $phaseReady = (Get-PropertyValue $document 'hudPhaseReady') -eq $true
                    $phaseText = [string](Get-PropertyValue $document 'phaseText')
                    $phaseTextAllowed = -not [string]::IsNullOrWhiteSpace($phaseText) -and
                        $phaseText -cne '正在连接战斗' -and $phaseText -cne '等待战局'
                    $lastObserved = "status=$status matchId=$matchId snapshotApplied=$snapshotApplied controlsInteractable=$controlsInteractable activeAndVisible=$activeAndVisible phaseReady=$phaseReady phaseText=$phaseText"
                    if ($status -ceq 'HUD_READY' -and $matchId -ceq $script:CurrentMatchId -and
                        $snapshotApplied -and $controlsInteractable -and $activeAndVisible -and
                        $phaseReady -and $phaseTextAllowed) {
                        return [ordered]@{
                            file = $fileName
                            fileSha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
                            status = $status
                            matchId = $matchId
                            hudSnapshotApplied = $snapshotApplied
                            hudSelectionControlsInteractable = $controlsInteractable
                            hudActiveAndVisible = $activeAndVisible
                            hudPhaseReady = $phaseReady
                            phaseText = $phaseText
                            writtenAt = Get-PropertyValue $document 'writtenAt'
                        }
                    }
                }
            }
            catch {
                # The Player replaces this JSON while polling. A partial read is
                # transient and must never be treated as HUD readiness.
                $lastObserved = 'READ_RETRY: ' + $_.Exception.Message
            }
        }
        Start-Sleep -Milliseconds $script:Plan.pollMilliseconds
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for Player HUD_READY for match '$($script:CurrentMatchId)': $lastObserved"
}

function Copy-RecordedEvidence {
    if ([string]::IsNullOrWhiteSpace($script:RecorderDirectory) -or -not (Test-Path -LiteralPath $script:RecorderDirectory -PathType Container)) {
        throw 'RecorderDirectory is required and must exist for collectRecorder.'
    }
    $videoDirectory = Join-Path $script:EvidenceDirectory 'Video'
    $metadataDirectory = Join-Path $script:EvidenceDirectory 'Recorder'
    [void](New-Item -ItemType Directory -Path $videoDirectory -Force)
    [void](New-Item -ItemType Directory -Path $metadataDirectory -Force)
    $freshCutoff = $script:RunStartedAtUtc.AddSeconds(-2)
    $deadline = (Get-Date).AddSeconds([int]$script:Plan.recorder.collectionTimeoutSeconds)
    $videos = @(); $metadataFiles = @(); $completed = $false
    do {
        $videos = @(Get-ChildItem -LiteralPath $script:RecorderDirectory -File -Filter ([string]$script:Plan.recorder.aviPattern) |
            Where-Object { $_.LastWriteTimeUtc -ge $freshCutoff -and $_.Length -ge [long]$script:Plan.recorder.minimumBytes })
        $metadataFiles = @(Get-ChildItem -LiteralPath $script:RecorderDirectory -File -Filter ([string]$script:Plan.recorder.metadataPattern) |
            Where-Object { $_.LastWriteTimeUtc -ge $freshCutoff })
        $completed = $false
        foreach ($metadataFile in $metadataFiles) {
            try {
                $metadata = Read-JsonFile $metadataFile.FullName
                if ((Get-PropertyValue $metadata 'continuousVideoCompleted') -eq $true -and [int](Get-PropertyValue $metadata 'continuousVideoFrames') -gt 0) { $completed = $true; break }
            } catch { }
        }
        if ($videos.Count -gt 0 -and ($completed -or -not [bool]$script:Plan.recorder.requireCompletedMetadata)) { break }
        Start-Sleep -Milliseconds $script:Plan.pollMilliseconds
    } while ((Get-Date) -lt $deadline)
    if ($videos.Count -eq 0) { throw 'No fresh completed Player-produced live-march AVI was found.' }
    foreach ($video in $videos) {
        if ($video.Length -lt [long]$script:Plan.recorder.minimumBytes) { throw "AVI too small: $($video.FullName)" }
        $header = [byte[]]::new(12)
        $stream = [System.IO.File]::OpenRead($video.FullName)
        try { $headerLength = $stream.Read($header, 0, $header.Length) } finally { $stream.Dispose() }
        if ($headerLength -lt 12 -or [Text.Encoding]::ASCII.GetString($header,0,4) -cne 'RIFF' -or [Text.Encoding]::ASCII.GetString($header,8,4) -cne 'AVI ') {
            throw "Invalid AVI header: $($video.FullName)"
        }
        $destination = Join-Path $videoDirectory $video.Name
        Copy-Item -LiteralPath $video.FullName -Destination $destination
        $script:CopiedRecorderFiles.Add([pscustomobject]@{ kind='VIDEO'; file="Video/$($video.Name)"; bytes=$video.Length; sha256=(Get-FileHash $destination -Algorithm SHA256).Hash.ToLowerInvariant() })
    }
    foreach ($metadataFile in $metadataFiles) {
        $metadata = Read-JsonFile $metadataFile.FullName
        $destination = Join-Path $metadataDirectory $metadataFile.Name
        Copy-Item -LiteralPath $metadataFile.FullName -Destination $destination
        $script:CopiedRecorderFiles.Add([pscustomobject]@{ kind='RECORDER_METADATA'; file="Recorder/$($metadataFile.Name)"; bytes=$metadataFile.Length; sha256=(Get-FileHash $destination -Algorithm SHA256).Hash.ToLowerInvariant() })
    }
    if ([bool]$script:Plan.recorder.requireCompletedMetadata -and -not $completed) {
        throw 'No fresh recorder metadata proves continuousVideoCompleted=true with positive frame count.'
    }
}

function Collect-Artifact($Action) {
    if ([string]::IsNullOrWhiteSpace($script:RecorderDirectory)) { throw 'RecorderDirectory is required for collectArtifact.' }
    $freshCutoff = $script:RunStartedAtUtc.AddSeconds(-2)
    $timeout = Get-PropertyValue $Action 'timeoutSeconds'
    if ($null -eq $timeout) { $timeout = 1 }
    $deadline = (Get-Date).AddSeconds([int]$timeout)
    $matches = @()
    do {
        $matches = @(Get-ChildItem -LiteralPath $script:RecorderDirectory -File -Filter ([string]$Action.sourcePattern) |
            Where-Object { $_.LastWriteTimeUtc -ge $freshCutoff } | Sort-Object LastWriteTimeUtc -Descending)
        if ($matches.Count -gt 0) { break }
        Start-Sleep -Milliseconds $script:Plan.pollMilliseconds
    } while ((Get-Date) -lt $deadline)
    if ($matches.Count -eq 0) { throw "No fresh Runtime artifact matched '$($Action.sourcePattern)'." }
    $destination = Join-Path $script:EvidenceDirectory ([string]$Action.file)
    $parent = Split-Path -Parent $destination
    if (-not [string]::IsNullOrWhiteSpace($parent)) { [void](New-Item -ItemType Directory -Path $parent -Force) }
    Copy-Item -LiteralPath $matches[0].FullName -Destination $destination
    $record = [pscustomobject]@{ file=$Action.file; sourceFile=$matches[0].Name; sha256=(Get-FileHash $destination -Algorithm SHA256).Hash.ToLowerInvariant(); debugOnly=[bool]$Action.debugOnly }
    $script:CollectedArtifacts.Add($record)
    return $record
}

function Write-FinalManifest([string]$Status, [AllowNull()][string]$Failure) {
    $processPath = try { $script:TargetProcess.Path } catch { $null }
    $processHash = if ($processPath -and (Test-Path -LiteralPath $processPath)) { (Get-FileHash $processPath -Algorithm SHA256).Hash.ToLowerInvariant() } else { 'NOT_AVAILABLE' }
    Write-JsonFile (Join-Path $script:EvidenceDirectory 'LIVE_MARCH_INPUT_MANIFEST.json') ([ordered]@{
        schemaVersion='1.0.0'; task=$script:Plan.task; status=$Status
        evidenceClassification='ARTIFICIAL_UI_DRIVEN'
        disclaimer='Tool-driven real Windows pointer input; not a human manual playtest.'
        inputContract='SetCursorPos + SendInput only'
        directButtonOnClickUsed=$false
        directGameplayApiWritesByHarness=0
        observationAllowlist=@('GET /health','GET /snapshot','GET /events?after=<sequence>')
        pointerClickCount=$script:PointerClickCount
        presentationDiagnosticsKeyInputCount=$script:KeyInputCount
        processId=$script:TargetProcess.Id
        processPath=$processPath
        processSha256=$processHash
        managedAssemblyPath=$script:ManagedAssemblyPath
        managedAssemblySha256=$script:ManagedAssemblySha256
        globalGameManagersPath=$script:GlobalGameManagersPath
        globalGameManagersSha256=$script:GlobalGameManagersSha256
        packagedContractPath=$script:PackagedContractPath
        packagedContractSha256=$script:PackagedContractSha256
        client=$script:ClientGeometry
    })
    $files = [System.Collections.Generic.List[object]]::new()
    foreach ($file in Get-ChildItem -LiteralPath $script:EvidenceDirectory -Recurse -File | Sort-Object FullName) {
        if ($file.Name -ceq 'LIVE_MARCH_EVIDENCE_MANIFEST.json') { continue }
        $relative = [IO.Path]::GetRelativePath($script:EvidenceDirectory, $file.FullName).Replace('\','/')
        $files.Add([pscustomobject]@{ path=$relative; bytes=$file.Length; sha256=(Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() })
    }
    Write-JsonFile (Join-Path $script:EvidenceDirectory 'LIVE_MARCH_EVIDENCE_MANIFEST.json') ([ordered]@{
        schemaVersion='1.0.0'; task=$script:Plan.task; status=$Status; failure=$Failure
        startedAtUtc=$script:RunStartedAtUtc.ToString('o'); completedAtUtc=(Get-Date).ToUniversalTime().ToString('o')
        evidenceClassification='ARTIFICIAL_UI_DRIVEN'
        identity=$script:Plan.expectedIdentity
        snapshotCount=$script:SnapshotCount; eventCount=$script:EventCount
        matches=@($script:SeenSnapshotKeys | ForEach-Object { ($_ -split ':')[0] } | Sort-Object -Unique)
        screenshots=@($script:Screenshots)
        recorderFiles=@($script:CopiedRecorderFiles)
        collectedArtifacts=@($script:CollectedArtifacts)
        files=@($files)
        limitations=@('This run proves route marching only; AI, damage, score, result and full gameplay are outside scope.','ARTIFICIAL_UI_DRIVEN is not a human manual playtest.')
    })
}

$script:Plan = Read-JsonFile $PlanPath
$script:Calibration = Read-JsonFile $CalibrationPath
$validation = Get-PlanValidation $script:Plan $script:Calibration
if ($validation.errors.Count -gt 0) {
    foreach ($validationError in $validation.errors) { Write-Error $validationError }
    throw "PLAN_INVALID ($($validation.errors.Count) error(s))."
}
if ($ValidateOnly) {
    if ($validation.pending.Count -gt 0) {
        $identityPending = @($validation.pending | Where-Object { -not $_.StartsWith('calibration.', [StringComparison]::Ordinal) })
        Write-Output $(if ($identityPending.Count -eq 0) { 'PLAN_VALID_CALIBRATION_PENDING' } else { 'PLAN_VALID_CALIBRATION_AND_IDENTITY_PENDING' })
        Write-Output ("Pending: " + ($validation.pending -join ', '))
    } else { Write-Output 'PLAN_VALID_READY_FOR_NEW_BUILD' }
    exit 0
}
if ($validation.pending.Count -gt 0) { throw "Formal run refused; pending: $($validation.pending -join ', ')." }
if ([string]::IsNullOrWhiteSpace($EvidenceDirectory)) { throw 'EvidenceDirectory is required for a formal run.' }
$script:EvidenceDirectory = [IO.Path]::GetFullPath($EvidenceDirectory)
$script:RecorderDirectory = if ([string]::IsNullOrWhiteSpace($RecorderDirectory)) { '' } else { [IO.Path]::GetFullPath($RecorderDirectory) }
if (Test-Path -LiteralPath $script:EvidenceDirectory) { throw "EvidenceDirectory already exists; refusing to overwrite: $($script:EvidenceDirectory)" }
[void](New-Item -ItemType Directory -Path $script:EvidenceDirectory)
$script:RunStartedAtUtc = (Get-Date).ToUniversalTime()

try {
    Add-LiveMarchNativeType
    [StrategyDefense.Tools.LiveMarchNativeInput]::EnablePerMonitorDpiAwareness()
    $effectiveProcessName = if (-not [string]::IsNullOrWhiteSpace($ProcessName)) { $ProcessName } else { [string]$script:Plan.processName }
    $script:TargetProcess = Resolve-TargetProcess $effectiveProcessName $TargetProcessId
    $targetPath = $script:TargetProcess.Path
    if ([IO.Path]::GetFileName($targetPath) -cne [string]$script:Plan.expectedPlayer.executableFileName) {
        throw "Player executable name mismatch: $targetPath"
    }
    $targetHash = (Get-FileHash -LiteralPath $targetPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($targetHash -cne [string]$script:Plan.expectedPlayer.executableSha256) {
        throw "Player executable hash mismatch: $targetHash"
    }
    $targetDirectory = [IO.Path]::GetFullPath((Split-Path -Parent $targetPath))
    $managedRelative = ([string]$script:Plan.expectedPlayer.managedAssemblyRelativePath).Replace('/', [IO.Path]::DirectorySeparatorChar)
    $script:ManagedAssemblyPath = [IO.Path]::GetFullPath((Join-Path $targetDirectory $managedRelative))
    $targetPrefix = $targetDirectory.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if (-not $script:ManagedAssemblyPath.StartsWith($targetPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Managed assembly path escapes the frozen Player directory.'
    }
    if (-not (Test-Path -LiteralPath $script:ManagedAssemblyPath -PathType Leaf)) {
        throw "Managed assembly is missing: $($script:ManagedAssemblyPath)"
    }
    $script:ManagedAssemblySha256 = (Get-FileHash -LiteralPath $script:ManagedAssemblyPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($script:ManagedAssemblySha256 -cne [string]$script:Plan.expectedPlayer.managedAssemblySha256) {
        throw "Managed Assembly-CSharp.dll hash mismatch: $($script:ManagedAssemblySha256)"
    }
    $globalManagersRelative = ([string]$script:Plan.expectedPlayer.globalGameManagersRelativePath).Replace('/', [IO.Path]::DirectorySeparatorChar)
    $script:GlobalGameManagersPath = [IO.Path]::GetFullPath((Join-Path $targetDirectory $globalManagersRelative))
    if (-not $script:GlobalGameManagersPath.StartsWith($targetPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'globalgamemanagers path escapes the frozen Player directory.'
    }
    if (-not (Test-Path -LiteralPath $script:GlobalGameManagersPath -PathType Leaf)) {
        throw "globalgamemanagers is missing: $($script:GlobalGameManagersPath)"
    }
    $script:GlobalGameManagersSha256 = (Get-FileHash -LiteralPath $script:GlobalGameManagersPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($script:GlobalGameManagersSha256 -cne [string]$script:Plan.expectedPlayer.globalGameManagersSha256) {
        throw "globalgamemanagers hash mismatch: $($script:GlobalGameManagersSha256)"
    }
    $contractRelative = ([string]$script:Plan.expectedPlayer.packagedContractRelativePath).Replace('/', [IO.Path]::DirectorySeparatorChar)
    $script:PackagedContractPath = [IO.Path]::GetFullPath((Join-Path $targetDirectory $contractRelative))
    if (-not $script:PackagedContractPath.StartsWith($targetPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Packaged road-contract path escapes the frozen Player directory.'
    }
    if (-not (Test-Path -LiteralPath $script:PackagedContractPath -PathType Leaf)) {
        throw "Packaged road contract is missing: $($script:PackagedContractPath)"
    }
    $script:PackagedContractSha256 = (Get-FileHash -LiteralPath $script:PackagedContractPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($script:PackagedContractSha256 -cne [string]$script:Plan.expectedPlayer.packagedContractSha256) {
        throw "Packaged road-contract hash mismatch: $($script:PackagedContractSha256)"
    }
    $script:WindowHandle = [IntPtr]$script:TargetProcess.MainWindowHandle
    $script:ClientGeometry = Get-ClientGeometry $script:WindowHandle
    $expected = $script:Plan.expectedClient
    if ([Math]::Abs($script:ClientGeometry.width - [int]$expected.width) -gt [int]$expected.tolerancePixels -or
        [Math]::Abs($script:ClientGeometry.height - [int]$expected.height) -gt [int]$expected.tolerancePixels) {
        throw "Player client is $($script:ClientGeometry.width)x$($script:ClientGeometry.height); expected $($expected.width)x$($expected.height)."
    }
    for ($index = 0; $index -lt @($script:Plan.actions).Count; $index += 1) {
        $action = @($script:Plan.actions)[$index]
        $kind = [string]$action.kind; $label = [string]$action.label
        switch ($kind) {
            'waitHealth' { $health = Wait-Health ([int]$action.timeoutSeconds); Write-Action 'HEALTH_IDENTITY_PASS' $index $label $health }
            'waitSnapshot' {
                $snapshot = Wait-SnapshotCondition $action.condition ([int]$action.timeoutSeconds)
                Write-Action 'SNAPSHOT_CONDITION_PASS' $index $label ([ordered]@{ matchId=$script:CurrentMatchId; tick=Get-PropertyValue $snapshot 'tick'; condition=$action.condition })
            }
            'waitHudReady' {
                $hudReady = Wait-HudReady $action
                Write-Action 'PLAYER_HUD_READY_PASS' $index $label $hudReady
            }
            'waitCollection' {
                $snapshot = Wait-Collection $action
                $collectionPaths = Get-PropertyValue $action 'collectionPaths'
                if ($null -eq $collectionPaths) { $collectionPaths = @((Get-PropertyValue $action 'collectionPath')) }
                Write-Action 'COLLECTION_CONDITION_PASS' $index $label ([ordered]@{ matchId=$script:CurrentMatchId; tick=Get-PropertyValue $snapshot 'tick'; collectionPaths=@($collectionPaths) })
            }
            'waitMilliseconds' {
                Start-Sleep -Milliseconds ([int]$action.milliseconds)
                Write-Action 'PRESENTATION_SETTLE_WAIT' $index $label ([ordered]@{ milliseconds=[int]$action.milliseconds })
            }
            'waitEvent' {
                $event = Wait-Event $action
                Write-Action 'RUNTIME_EVENT_PASS' $index $label $event
            }
            'click' {
                $point = $script:Calibration.points.PSObject.Properties[[string]$action.point].Value
                if ((Get-PropertyValue $action 'expectMatchChange') -eq $true) { $script:PendingOldMatchId = $script:CurrentMatchId }
                $details = Invoke-RealPointerClick $point
                $details.pointName = [string]$action.point
                Write-Action 'OS_POINTER_CLICK' $index $label $details
                $after = Get-PropertyValue $action 'afterMilliseconds'
                Start-Sleep -Milliseconds $(if ($null -eq $after) { 150 } else { [int]$after })
            }
            'key' {
                $details = Invoke-PresentationDiagnosticsKey ([string]$action.key)
                Write-Action 'OS_SENDINPUT_KEY' $index $label $details
            }
            'waitMatchChange' {
                $snapshot = Wait-MatchChange ([int]$action.timeoutSeconds)
                Write-Action 'MATCH_CHANGE_PASS' $index $label ([ordered]@{ matchId=$script:CurrentMatchId; tick=Get-PropertyValue $snapshot 'tick' })
            }
            'capture' {
                $path = Join-Path $script:EvidenceDirectory ([string]$action.file)
                $hash = Capture-ClientScreenshot $path
                $record = [pscustomobject]@{ file=$action.file; sha256=$hash; width=$script:ClientGeometry.width; height=$script:ClientGeometry.height; caseId=$script:CurrentCaseId; debugOnly=((Get-PropertyValue $action 'debugOnly') -eq $true) }
                $script:Screenshots.Add($record); Write-Action 'CLIENT_SCREENSHOT' $index $label $record
            }
            'collectArtifact' {
                $record = Collect-Artifact $action
                Write-Action 'RUNTIME_ARTIFACT_COLLECTED' $index $label $record
            }
            'collectRecorder' { Copy-RecordedEvidence; Write-Action 'PLAYER_RECORDER_COLLECTED' $index $label @($script:CopiedRecorderFiles) }
            'saveFinalSnapshot' {
                $snapshot = Get-Snapshot 'saveFinalSnapshot'
                Write-JsonFile (Join-Path $script:EvidenceDirectory ([string]$action.file)) $snapshot
                Write-Action 'FINAL_SNAPSHOT_SAVED' $index $label ([ordered]@{ file=$action.file; matchId=$script:CurrentMatchId })
            }
            'caseStart' { $script:CurrentCaseId = [string]$action.caseId; Write-Action 'CASE_START' $index $label ([ordered]@{ caseId=$script:CurrentCaseId }) }
            'caseEnd' { Write-Action 'CASE_END' $index $label ([ordered]@{ caseId=$action.caseId }); $script:CurrentCaseId = '' }
        }
    }
    foreach ($required in @($script:Plan.requiredCaptures)) {
        if (-not (Test-Path -LiteralPath (Join-Path $script:EvidenceDirectory ([string]$required)) -PathType Leaf)) { throw "Required image missing: $required" }
    }
    Write-FinalManifest 'PASS' $null
    Write-Output "LIVE_MARCH_WINDOWS_ACCEPTANCE_PASS $($script:EvidenceDirectory)"
}
catch {
    $failure = $_.Exception.ToString()
    [IO.File]::WriteAllText((Join-Path $script:EvidenceDirectory 'LIVE_MARCH_ACCEPTANCE_FAILURE.txt'), $failure, [Text.UTF8Encoding]::new($false))
    if ($null -ne $script:TargetProcess -and $null -ne $script:RunStartedAtUtc) {
        try { Write-FinalManifest 'FAIL' $failure } catch { }
    }
    throw
}
finally {
    if ($null -ne $script:ObservationClient) { $script:ObservationClient.Dispose() }
}

