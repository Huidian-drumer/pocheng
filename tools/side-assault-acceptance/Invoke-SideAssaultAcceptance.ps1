[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$PlanPath = (Join-Path $PSScriptRoot 'SIDE_ASSAULT_POINTER_PLAN.template.json'),

    [Parameter(Mandatory = $false)]
    [string]$CalibrationPath = (Join-Path $PSScriptRoot 'SIDE_ASSAULT_POINTER_CALIBRATION.template.json'),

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

$script:ExpectedFormalIdentity = [ordered]@{
    modeId = 'SIDE_ASSAULT_MODE_V1'
    mapId = 'MAP01_FRONTIER_VILLAGE'
    layoutId = 'SIDE_ASSAULT_MODE_V1'
    mapLayoutVersion = 'NO328_SIDE_ASSAULT_V1'
    mapHash = 'sha256:4f2c79db18cb0cb52c01b81a251a3b30eca082028293d1de1ab09b3e64e804f5'
    configId = 'NO328_SIDE_ASSAULT_DEV_CONFIG_S0'
    configVersion = '1.0.0'
    rulesBuildId = 'NO328_SIDE_ASSAULT_RULES_BUILD_2026_10_08_V1'
    rulesBuildHash = 'sha256:8938ac089f28e109c2d866a335ceb8c5c5ef09f951027565fd95dd6050399ca7'
    bundleId = 'no328-side-assault-gameplay-host'
    bundleHash = 'sha256:2380be58a1000916709261ff0eeaece1adfb3e09abdc3a87db3f93585cf370e3'
    bundleBytes = 166407L
}
$script:RuntimeIdentityFields = @(
    'modeId', 'mapId', 'layoutId', 'mapLayoutVersion', 'mapHash',
    'configId', 'configVersion', 'rulesBuildId', 'rulesBuildHash',
    'bundleId', 'bundleHash'
)
$script:RequiredCaptures = @(
    '01默认总览.png',
    '02我方基地出兵.png',
    '03主路推进.png',
    '04侧路推进与转线.png',
    '05防御塔附近交战.png',
    '06核心进攻.png',
    '07本场结果.png'
)

function Add-SideAssaultNativeInputType {
    if ('StrategyDefense.Tools.SideAssaultNativeInput' -as [type]) { return }

    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace StrategyDefense.Tools
{
    public static class SideAssaultNativeInput
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT { public uint type; public InputUnion U; }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        private const uint INPUT_MOUSE = 0;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetCursorPos(int x, int y);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint attach, uint attachTo, bool value);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr SetActiveWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int command);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint count, INPUT[] inputs, int size);

        [DllImport("user32.dll", EntryPoint = "SetProcessDpiAwarenessContext")]
        private static extern bool SetProcessDpiAwarenessContextNative(IntPtr value);

        public static void EnablePerMonitorDpiAwareness()
        {
            try { SetProcessDpiAwarenessContextNative(new IntPtr(-4)); }
            catch (EntryPointNotFoundException) { }
        }

        public static bool FocusWindow(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return false;
            ShowWindow(hWnd, 9);
            uint ignored;
            uint targetThread = GetWindowThreadProcessId(hWnd, out ignored);
            uint currentThread = GetCurrentThreadId();
            IntPtr foreground = GetForegroundWindow();
            uint foregroundThread = foreground == IntPtr.Zero
                ? 0
                : GetWindowThreadProcessId(foreground, out ignored);
            bool attachedTarget = false;
            bool attachedForeground = false;
            try
            {
                if (targetThread != 0 && targetThread != currentThread)
                    attachedTarget = AttachThreadInput(currentThread, targetThread, true);
                if (foregroundThread != 0 && foregroundThread != currentThread && foregroundThread != targetThread)
                    attachedForeground = AttachThreadInput(currentThread, foregroundThread, true);
                BringWindowToTop(hWnd);
                SetActiveWindow(hWnd);
                SetForegroundWindow(hWnd);
            }
            finally
            {
                if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false);
                if (attachedTarget) AttachThreadInput(currentThread, targetThread, false);
            }
            return GetForegroundWindow() == hWnd;
        }

        public static void LeftClick()
        {
            SendMouse(MOUSEEVENTF_LEFTDOWN);
            SendMouse(MOUSEEVENTF_LEFTUP);
        }

        public static void RightClick()
        {
            SendMouse(MOUSEEVENTF_RIGHTDOWN);
            SendMouse(MOUSEEVENTF_RIGHTUP);
        }

        private static void SendMouse(uint flags)
        {
            INPUT[] inputs = new INPUT[1];
            inputs[0].type = INPUT_MOUSE;
            inputs[0].U.mi.dwFlags = flags;
            uint sent = SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
            if (sent != 1) throw new InvalidOperationException("Windows SendInput mouse injection failed.");
        }
    }
}
'@
}

function Read-JsonFile([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "JSON file does not exist: $Path" }
    return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json)
}

function Write-JsonFile([string]$Path, $Value, [int]$Depth = 50) {
    $json = $Value | ConvertTo-Json -Depth $Depth
    [System.IO.File]::WriteAllText($Path, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Append-JsonLine([string]$Path, $Value) {
    $json = $Value | ConvertTo-Json -Depth 50 -Compress
    [System.IO.File]::AppendAllText($Path, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Get-PropertyValue($Object, [string]$Name) {
    if ($null -eq $Object) { return $null }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property) { return $null }
    return $property.Value
}

function Test-ExactBoolean([AllowNull()]$Value, [bool]$Expected) {
    return $Value -is [bool] -and [bool]$Value -eq $Expected
}

function Test-FiniteNumber([AllowNull()]$Value) {
    if ($null -eq $Value -or $Value -is [string] -or $Value -is [bool]) { return $false }
    try { $number = [double]$Value }
    catch { return $false }
    return [double]::IsFinite($number)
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

function Test-Condition([AllowNull()]$Actual, $Condition) {
    $operator = [string](Get-PropertyValue $Condition 'operator')
    if ([string]::IsNullOrWhiteSpace($operator)) { $operator = 'equals' }
    $expected = Get-PropertyValue $Condition 'value'
    switch ($operator) {
        'equals' { return [string]$Actual -ceq [string]$expected }
        'notEquals' { return [string]$Actual -cne [string]$expected }
        'exists' { return $null -ne $Actual }
        'isNull' { return $null -eq $Actual }
        'truthy' { return Test-ExactBoolean $Actual $true }
        'countEquals' { return @($Actual).Count -eq [int]$expected }
        'greaterThan' { return [double]$Actual -gt [double]$expected }
        'greaterThanOrEqual' { return [double]$Actual -ge [double]$expected }
        'lessThan' { return [double]$Actual -lt [double]$expected }
        'lessThanOrEqual' { return [double]$Actual -le [double]$expected }
        'contains' { return @($Actual) -contains $expected }
        'containsText' {
            if ($null -eq $Actual) { return $false }
            return ([string]$Actual).IndexOf([string]$expected, [StringComparison]::OrdinalIgnoreCase) -ge 0
        }
        'matches' {
            if ($null -eq $Actual) { return $false }
            return [string]$Actual -match [string]$expected
        }
        default { throw "Unsupported observation condition operator: $operator" }
    }
}

function Test-ObjectConditions($Object, $Conditions) {
    foreach ($condition in @($Conditions)) {
        $actual = Resolve-ValuePath $Object ([string]$condition.path)
        if (-not (Test-Condition $actual $condition)) { return $false }
    }
    return $true
}

function Get-CalibrationPoint($Calibration, [string]$Name, [switch]$ForExecution) {
    $property = $Calibration.points.PSObject.Properties[$Name]
    if ($null -eq $property) { throw "Calibration does not define point '$Name'." }
    $point = $property.Value
    if ($null -eq $point.x -or $null -eq $point.y) {
        if ($ForExecution) { throw "Point '$Name' has not been calibrated." }
        return $null
    }
    return [pscustomobject]@{ x = [int]$point.x; y = [int]$point.y }
}

function Assert-StaticContracts($Plan, $Calibration, [switch]$ForExecution) {
    $errors = [System.Collections.Generic.List[string]]::new()
    if ([string]$Plan.schemaVersion -cne '1.0.0') { $errors.Add('Plan schemaVersion must be 1.0.0.') }
    if ([string]$Calibration.schemaVersion -cne '1.0.0') { $errors.Add('Calibration schemaVersion must be 1.0.0.') }
    if ([string]$Calibration.modeId -cne [string]$script:ExpectedFormalIdentity.modeId) {
        $errors.Add("Calibration modeId must be $($script:ExpectedFormalIdentity.modeId).")
    }
    if ([string]$Plan.evidenceClassification -cne 'ARTIFICIAL_UI_DRIVEN') {
        $errors.Add('evidenceClassification must be ARTIFICIAL_UI_DRIVEN.')
    }
    if ([string]$Plan.inputContract -cne 'OS_SETCURSORPOS_SENDINPUT_ONLY') {
        $errors.Add('inputContract must be OS_SETCURSORPOS_SENDINPUT_ONLY.')
    }
    if ([string]$Plan.observationContract -cne 'GET_HEALTH_SNAPSHOT_EVENTS_ONLY_NO_WRITES') {
        $errors.Add('observationContract must be GET_HEALTH_SNAPSHOT_EVENTS_ONLY_NO_WRITES.')
    }
    foreach ($identityEntry in $script:ExpectedFormalIdentity.GetEnumerator()) {
        $identityField = [string]$identityEntry.Key
        $expectedIdentityValue = $identityEntry.Value
        $actualIdentityValue = Get-PropertyValue $Plan $identityField
        $matches = if ($identityField -ceq 'bundleBytes') {
            (Test-FiniteNumber $actualIdentityValue) -and
                [double]$actualIdentityValue -eq [double]$expectedIdentityValue
        }
        else { [string]$actualIdentityValue -ceq [string]$expectedIdentityValue }
        if (-not $matches) {
            $errors.Add("Formal plan identity '$identityField' must be '$expectedIdentityValue'.")
        }
    }
    if ([string](Get-PropertyValue $Plan 'identityHandshake') -cne 'EXPECTED_VALUES_VALIDATED') {
        $errors.Add('Formal plan identityHandshake must be EXPECTED_VALUES_VALIDATED.')
    }
    $expectedResult = Get-PropertyValue $Plan 'expectedResult'
    $expectedCoreRemainingHp = Get-PropertyValue $expectedResult 'coreRemainingHp'
    if ($null -eq $expectedResult -or
        [string](Get-PropertyValue $expectedResult 'winnerId') -cne 'BLUE' -or
        [string](Get-PropertyValue $expectedResult 'reason') -cne 'CORE_DESTROYED' -or
        -not (Test-FiniteNumber $expectedCoreRemainingHp) -or [double]$expectedCoreRemainingHp -ne 0 -or
        [string](Get-PropertyValue $expectedResult 'towerStatus') -cne 'ACTIVE') {
        $errors.Add('Formal plan must require BLUE / CORE_DESTROYED / coreRemainingHp=0 / towerStatus=ACTIVE.')
    }
    try {
        $bridgeUri = [Uri]$Plan.bridgeBaseUrl
        if ($bridgeUri.Scheme -cne 'http' -or -not $bridgeUri.IsLoopback -or $bridgeUri.Port -ne 4321) {
            $errors.Add('bridgeBaseUrl must be a loopback HTTP URL on port 4321.')
        }
        if (([string]$Plan.bridgeBaseUrl).TrimEnd('/') -cne 'http://127.0.0.1:4321') {
            $errors.Add('Formal acceptance bridgeBaseUrl must be exactly http://127.0.0.1:4321.')
        }
    }
    catch { $errors.Add('bridgeBaseUrl is not a valid URI.') }
    if ([int]$Plan.resultHoldMilliseconds -lt 2000) { $errors.Add('resultHoldMilliseconds must be at least 2000.') }
    $harnessMayCreateVideo = Get-PropertyValue $Plan.recorder 'harnessMayCreateVideo'
    if (-not (Test-ExactBoolean $harnessMayCreateVideo $false)) {
        $errors.Add('recorder.harnessMayCreateVideo must be the JSON boolean false.')
    }
    if ([string]$Plan.recorder.producer -cne 'PLAYER_RUNTIME_RECORDER') {
        $errors.Add('recorder.producer must be PLAYER_RUNTIME_RECORDER.')
    }
    $requireCompletedMetadata = Get-PropertyValue $Plan.recorder 'requireCompletedMetadata'
    if (-not (Test-ExactBoolean $requireCompletedMetadata $true)) {
        $errors.Add('recorder.requireCompletedMetadata must be the JSON boolean true for formal evidence.')
    }
    if ([int]$Calibration.client.width -le 0 -or [int]$Calibration.client.height -le 0) {
        $errors.Add('Calibration client width and height must be positive.')
    }

    $allowedKinds = @(
        'click', 'capture', 'waitSnapshot', 'waitEvent', 'waitResult', 'holdResult',
        'waitRecorderStarted', 'finalizeRecorder', 'saveSnapshot', 'drainEvents', 'sleep', 'note'
    )
    $actions = @($Plan.actions)
    if ($actions.Count -eq 0) { $errors.Add('Plan must contain actions.') }
    foreach ($action in $actions) {
        $kind = [string]$action.kind
        if ($allowedKinds -notcontains $kind) { $errors.Add("Unsupported or forbidden action kind '$kind'.") }
        if ($kind -ceq 'click') {
            $pointName = [string]$action.point
            if ([string]::IsNullOrWhiteSpace($pointName)) { $errors.Add('Each click must name a calibration point.') }
            else {
                try {
                    $point = Get-CalibrationPoint $Calibration $pointName -ForExecution:$ForExecution
                    if ($null -ne $point -and ($point.x -lt 0 -or $point.x -ge [int]$Calibration.client.width -or
                        $point.y -lt 0 -or $point.y -ge [int]$Calibration.client.height)) {
                        $errors.Add("Point '$pointName' is outside the calibrated client area.")
                    }
                }
                catch { $errors.Add($_.Exception.Message) }
            }
        }
    }

    $selectionIndexByPoint = @{}
    foreach ($selectionRequirement in @(
        @{ point = 'BTN_ROLE_SHIELD'; path = 'selectedRole'; value = 'shield' },
        @{ point = 'BTN_ROUTE_MAIN'; path = 'selectedRoute'; value = 'MAIN' },
        @{ point = 'BTN_ROLE_INFANTRY'; path = 'selectedRole'; value = 'infantry' },
        @{ point = 'BTN_ROUTE_FLANK'; path = 'selectedRoute'; value = 'FLANK' },
        @{ point = 'BTN_ROLE_SPEARMAN'; path = 'selectedRole'; value = 'spearman' },
        @{ point = 'BTN_ROLE_ARCHER'; path = 'selectedRole'; value = 'archer' }
    )) {
        $selectionIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
            if ([string]$actions[$i].kind -ceq 'click' -and
                [string]$actions[$i].point -ceq [string]$selectionRequirement.point) { $i }
        })
        if ($selectionIndices.Count -ne 1) {
            $errors.Add("Formal plan must click $($selectionRequirement.point) exactly once.")
            continue
        }
        $selectionIndex = $selectionIndices[0]
        $selectionIndexByPoint[[string]$selectionRequirement.point] = $selectionIndex
        if ($selectionIndex + 1 -ge $actions.Count) {
            $errors.Add("$($selectionRequirement.point) must be followed immediately by an authoritative selection snapshot.")
            continue
        }
        $confirmation = $actions[$selectionIndex + 1]
        $condition = Get-PropertyValue $confirmation 'condition'
        if ([string]$confirmation.kind -cne 'waitSnapshot' -or $null -eq $condition -or
            [string](Get-PropertyValue $condition 'path') -cne [string]$selectionRequirement.path -or
            [string](Get-PropertyValue $condition 'operator') -cne 'equals' -or
            [string](Get-PropertyValue $condition 'value') -cne [string]$selectionRequirement.value) {
            $errors.Add("$($selectionRequirement.point) must be followed immediately by waitSnapshot $($selectionRequirement.path)=$($selectionRequirement.value).")
        }
    }

    $requiredSortieSquads = @(
        'blue-shield-1', 'blue-infantry-1', 'blue-infantry-2',
        'blue-spearman-1', 'blue-archer-1', 'blue-archer-2'
    )
    $sortieClickIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'click' -and [string]$actions[$i].point -ceq 'BTN_SORTIE') { $i }
    })
    if ($sortieClickIndices.Count -ne $requiredSortieSquads.Count) {
        $errors.Add("Formal plan must contain exactly $($requiredSortieSquads.Count) BTN_SORTIE clicks.")
    }
    else {
        for ($sortieIndex = 0; $sortieIndex -lt $requiredSortieSquads.Count; $sortieIndex += 1) {
            $actionIndex = $sortieClickIndices[$sortieIndex]
            $expectedSquadId = $requiredSortieSquads[$sortieIndex]
            if ($actionIndex + 1 -ge $actions.Count) {
                $errors.Add("BTN_SORTIE for $expectedSquadId must be followed immediately by its SORTIE event.")
                continue
            }
            $confirmation = $actions[$actionIndex + 1]
            $squadConditions = @((Get-PropertyValue $confirmation 'conditions') | Where-Object {
                [string](Get-PropertyValue $_ 'path') -ceq 'squadId' -and
                [string](Get-PropertyValue $_ 'operator') -ceq 'equals' -and
                [string](Get-PropertyValue $_ 'value') -ceq $expectedSquadId
            })
            if ([string]$confirmation.kind -cne 'waitEvent' -or
                [string](Get-PropertyValue $confirmation 'eventKind') -cne 'SORTIE' -or
                $squadConditions.Count -ne 1) {
                $errors.Add("BTN_SORTIE for $expectedSquadId must be followed immediately by waitEvent SORTIE for that exact squadId.")
            }
        }
        if ($selectionIndexByPoint.Count -eq 6) {
            $requiredDeploymentOrder = @(
                [int]$selectionIndexByPoint['BTN_ROLE_SHIELD'],
                [int]$selectionIndexByPoint['BTN_ROUTE_MAIN'],
                [int]$sortieClickIndices[0],
                [int]$selectionIndexByPoint['BTN_ROLE_INFANTRY'],
                [int]$selectionIndexByPoint['BTN_ROUTE_FLANK'],
                [int]$sortieClickIndices[1],
                [int]$sortieClickIndices[2],
                [int]$selectionIndexByPoint['BTN_ROLE_SPEARMAN'],
                [int]$sortieClickIndices[3],
                [int]$selectionIndexByPoint['BTN_ROLE_ARCHER'],
                [int]$sortieClickIndices[4],
                [int]$sortieClickIndices[5]
            )
            for ($orderIndex = 1; $orderIndex -lt $requiredDeploymentOrder.Count; $orderIndex += 1) {
                if ($requiredDeploymentOrder[$orderIndex] -le $requiredDeploymentOrder[$orderIndex - 1]) {
                    $errors.Add('Formal deployment order must be shield -> MAIN -> shield sortie -> infantry -> FLANK -> two infantry sorties -> spearman sortie -> two archer sorties.')
                    break
                }
            }
        }
    }

    $declaredRequiredCaptures = @($Plan.requiredCaptures | ForEach-Object { [string]$_ })
    if ($declaredRequiredCaptures.Count -ne $script:RequiredCaptures.Count) {
        $errors.Add('Formal plan requiredCaptures must be the exact canonical seven-file set.')
    }
    else {
        for ($captureIndex = 0; $captureIndex -lt $script:RequiredCaptures.Count; $captureIndex += 1) {
            if ($declaredRequiredCaptures[$captureIndex] -cne $script:RequiredCaptures[$captureIndex]) {
                $errors.Add('Formal plan requiredCaptures must remain in exact canonical 01-through-07 order.')
                break
            }
        }
    }
    $captureNames = @($actions | Where-Object { [string]$_.kind -ceq 'capture' } | ForEach-Object { [string]$_.file })
    if ($captureNames.Count -ne $script:RequiredCaptures.Count) {
        $errors.Add('Formal plan must contain exactly the seven canonical capture actions.')
    }
    $lastRequiredCaptureIndex = -1
    foreach ($requiredCapture in $script:RequiredCaptures) {
        if ($captureNames -cnotcontains [string]$requiredCapture) {
            $errors.Add("Required capture is missing from the action plan: $requiredCapture")
        }
        $indices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
            if ([string]$actions[$i].kind -ceq 'capture' -and [string]$actions[$i].file -ceq [string]$requiredCapture) { $i }
        })
        if ($indices.Count -ne 1) { $errors.Add("Required capture must appear exactly once: $requiredCapture") }
        elseif ($indices[0] -le $lastRequiredCaptureIndex) { $errors.Add('Required captures must remain in declared 01-through-07 order.') }
        else { $lastRequiredCaptureIndex = $indices[0] }
    }
    $recorderStartIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'waitRecorderStarted') { $i }
    })
    $clickIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'click') { $i }
    })
    $startClickIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'click' -and [string]$actions[$i].point -ceq 'BTN_START') { $i }
    })
    $sortieCaptureIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'capture' -and [string]$actions[$i].file -ceq '02我方基地出兵.png') { $i }
    })
    $resultIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'waitResult') { $i }
    })
    $resultCaptureIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'capture' -and [string]$actions[$i].file -ceq '07本场结果.png') { $i }
    })
    $holdIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'holdResult') {
            if ([int]$actions[$i].milliseconds -lt 2000) { $errors.Add('holdResult milliseconds must be at least 2000.') }
            $i
        }
    })
    $recorderFinishIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'finalizeRecorder') { $i }
    })
    $finalSnapshotIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'saveSnapshot' -and
            [string]$actions[$i].file -ceq 'SIDE_ASSAULT_FINAL_SNAPSHOT.json') { $i }
    })
    $drainEventIndices = @(for ($i = 0; $i -lt $actions.Count; $i += 1) {
        if ([string]$actions[$i].kind -ceq 'drainEvents') { $i }
    })
    if ($recorderStartIndices.Count -ne 1) { $errors.Add('Plan must contain exactly one waitRecorderStarted action.') }
    elseif ($clickIndices.Count -eq 0 -or $startClickIndices.Count -ne 1 -or $sortieCaptureIndices.Count -ne 1 -or
        -not ($startClickIndices[0] -lt $recorderStartIndices[0] -and $recorderStartIndices[0] -lt $sortieCaptureIndices[0])) {
        $errors.Add('Runtime recorder must be observed after the single BTN_START pointer click and before 02我方基地出兵.png.')
    }
    if ($resultIndices.Count -ne 1) { $errors.Add('Plan must contain exactly one waitResult action.') }
    if ($resultCaptureIndices.Count -ne 1) { $errors.Add('Plan must contain exactly one 07本场结果.png capture.') }
    if ($holdIndices.Count -ne 1) { $errors.Add('Plan must contain exactly one holdResult action.') }
    if ($recorderFinishIndices.Count -ne 1) { $errors.Add('Plan must contain exactly one finalizeRecorder action.') }
    if ($finalSnapshotIndices.Count -ne 1 -or $finalSnapshotIndices[0] -ne $actions.Count - 1) {
        $errors.Add('Plan must end with exactly one saveSnapshot to SIDE_ASSAULT_FINAL_SNAPSHOT.json.')
    }
    if ($drainEventIndices.Count -ne 1 -or ($finalSnapshotIndices.Count -eq 1 -and
        $drainEventIndices[0] -ne $finalSnapshotIndices[0] - 1)) {
        $errors.Add('Plan must drain runtime events immediately before the final canonical saveSnapshot action.')
    }
    if ($resultIndices.Count -eq 1 -and $resultCaptureIndices.Count -eq 1 -and $holdIndices.Count -eq 1 -and
        $recorderFinishIndices.Count -eq 1 -and -not ($resultIndices[0] -lt $resultCaptureIndices[0] -and
        $resultCaptureIndices[0] -lt $holdIndices[0] -and $holdIndices[0] -lt $recorderFinishIndices[0])) {
        $errors.Add('Required order is waitResult -> result capture -> holdResult -> finalizeRecorder.')
    }
    $calibratedValue = Get-PropertyValue $Calibration 'calibrated'
    if ($calibratedValue -isnot [bool]) { $errors.Add('Calibration calibrated must be a JSON boolean.') }
    elseif ($ForExecution -and -not (Test-ExactBoolean $calibratedValue $true)) {
        $errors.Add('Calibration is not marked calibrated=true.')
    }
    if ($errors.Count -gt 0) { throw ($errors -join [Environment]::NewLine) }
}

function Get-TargetProcess([string]$Name, [int]$ExplicitId) {
    if ($ExplicitId -gt 0) {
        $process = Get-Process -Id $ExplicitId -ErrorAction Stop
        if ($process.MainWindowHandle -eq 0) { throw "Process $ExplicitId has no main window." }
        return $process
    }
    if ([string]::IsNullOrWhiteSpace($Name)) { throw 'ProcessName or TargetProcessId is required.' }
    $matches = @(Get-Process -Name $Name -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
    if ($matches.Count -eq 0) { throw "No visible Windows Player process named '$Name' was found. The harness never launches it." }
    if ($matches.Count -gt 1) { throw "Multiple visible processes named '$Name' exist. Pass -TargetProcessId." }
    return $matches[0]
}

function Get-ClientGeometry([IntPtr]$WindowHandle) {
    $rect = [StrategyDefense.Tools.SideAssaultNativeInput+RECT]::new()
    if (-not [StrategyDefense.Tools.SideAssaultNativeInput]::GetClientRect($WindowHandle, [ref]$rect)) {
        throw 'GetClientRect failed.'
    }
    $origin = [StrategyDefense.Tools.SideAssaultNativeInput+POINT]::new()
    $origin.X = 0
    $origin.Y = 0
    if (-not [StrategyDefense.Tools.SideAssaultNativeInput]::ClientToScreen($WindowHandle, [ref]$origin)) {
        throw 'ClientToScreen failed.'
    }
    return [pscustomobject]@{
        left = [int]$origin.X
        top = [int]$origin.Y
        width = [int]($rect.Right - $rect.Left)
        height = [int]($rect.Bottom - $rect.Top)
    }
}

function Assert-Foreground([IntPtr]$WindowHandle) {
    if (-not [StrategyDefense.Tools.SideAssaultNativeInput]::FocusWindow($WindowHandle)) {
        throw 'Could not focus the target Player window; refusing to inject pointer input.'
    }
    Start-Sleep -Milliseconds 80
    if ([StrategyDefense.Tools.SideAssaultNativeInput]::GetForegroundWindow() -ne $WindowHandle) {
        throw 'Target Player is not the foreground window; refusing to inject pointer input.'
    }
}

function Invoke-OsPointerClick([IntPtr]$WindowHandle, $Geometry, $Point, [string]$Button) {
    Assert-Foreground $WindowHandle
    $clientX = [int]$Point.x
    $clientY = [int]$Point.y
    if ($clientX -lt 0 -or $clientX -ge [int]$Geometry.width -or
        $clientY -lt 0 -or $clientY -ge [int]$Geometry.height) {
        throw "Pointer coordinate ($clientX,$clientY) is outside the live client area."
    }
    $screenX = [int]$Geometry.left + $clientX
    $screenY = [int]$Geometry.top + $clientY
    if (-not [StrategyDefense.Tools.SideAssaultNativeInput]::SetCursorPos($screenX, $screenY)) {
        throw 'SetCursorPos failed.'
    }
    Start-Sleep -Milliseconds 70
    if ([string]::IsNullOrWhiteSpace($Button) -or $Button -ceq 'left') {
        [StrategyDefense.Tools.SideAssaultNativeInput]::LeftClick()
        $effectiveButton = 'left'
    }
    elseif ($Button -ceq 'right') {
        [StrategyDefense.Tools.SideAssaultNativeInput]::RightClick()
        $effectiveButton = 'right'
    }
    else { throw "Unsupported pointer button '$Button'." }
    return [ordered]@{
        clientX = $clientX
        clientY = $clientY
        screenX = $screenX
        screenY = $screenY
        button = $effectiveButton
    }
}

function Capture-ClientScreenshot([IntPtr]$WindowHandle, $Geometry, [string]$Path) {
    Assert-Foreground $WindowHandle
    Add-Type -AssemblyName System.Drawing
    $bitmap = [System.Drawing.Bitmap]::new([int]$Geometry.width, [int]$Geometry.height)
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.CopyFromScreen(
                [int]$Geometry.left,
                [int]$Geometry.top,
                0,
                0,
                [System.Drawing.Size]::new([int]$Geometry.width, [int]$Geometry.height),
                [System.Drawing.CopyPixelOperation]::SourceCopy)
        }
        finally { $graphics.Dispose() }
        $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    finally { $bitmap.Dispose() }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Write-ActionRecord([string]$Kind, [int]$ActionIndex, [string]$Label, $Details) {
    $matchId = [string]$script:ObservedMatchId
    if ([string]::IsNullOrWhiteSpace($matchId)) {
        throw "Cannot write formal action evidence '$Kind' before a nonempty authoritative matchId is established."
    }
    $record = [ordered]@{
        recordedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
        task = [string]$script:Plan.task
        modeId = 'SIDE_ASSAULT_MODE_V1'
        matchId = $matchId
        evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
        inputChannel = 'WINDOWS_OS_POINTER_SETCURSORPOS_SENDINPUT'
        observationChannel = 'GET_ONLY_HEALTH_SNAPSHOT_EVENTS'
        actionIndex = $ActionIndex
        kind = $Kind
        label = $Label
        details = $Details
    }
    Append-JsonLine $script:ActionLogPath $record
    $script:ActionRecordCount += 1
}

function Get-ObservationPayload([string]$RelativePath) {
    $allowed = $RelativePath -ceq '/health' -or $RelativePath -ceq '/snapshot' -or
        $RelativePath.StartsWith('/events?after=', [StringComparison]::Ordinal)
    if (-not $allowed) { throw "Observation path is not on the GET-only allowlist: $RelativePath" }
    if ($null -eq $script:ObservationClient) {
        Add-Type -AssemblyName System.Net.Http
        $handler = [System.Net.Http.HttpClientHandler]::new()
        $handler.UseProxy = $false
        $handler.Proxy = $null
        $handler.AllowAutoRedirect = $false
        $script:ObservationClient = [System.Net.Http.HttpClient]::new($handler, $true)
        $script:ObservationClient.Timeout = [TimeSpan]::FromSeconds(12)
        $script:ObservationClient.DefaultRequestHeaders.CacheControl =
            [System.Net.Http.Headers.CacheControlHeaderValue]::new()
        $script:ObservationClient.DefaultRequestHeaders.CacheControl.NoStore = $true
    }
    $uri = ([string]$script:Plan.bridgeBaseUrl).TrimEnd('/') + $RelativePath
    $response = $script:ObservationClient.GetAsync($uri).GetAwaiter().GetResult()
    if (-not $response.IsSuccessStatusCode) {
        throw "GET $RelativePath returned HTTP $([int]$response.StatusCode)."
    }
    $json = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    return ($json | ConvertFrom-Json)
}

function Assert-FormalIdentity($Document, [string]$Source) {
    foreach ($identityField in $script:RuntimeIdentityFields) {
        $expected = [string]$script:ExpectedFormalIdentity[$identityField]
        $actual = [string](Get-PropertyValue $Document $identityField)
        if ($actual -cne $expected) {
            throw "$Source identity mismatch for $identityField. expected='$expected' actual='$actual'"
        }
    }
}

function Sync-ObservedMatch($Document, [string]$Source) {
    $matchId = [string](Get-PropertyValue $Document 'matchId')
    if ([string]::IsNullOrWhiteSpace($matchId)) {
        throw "$Source is missing a nonempty matchId; formal evidence requires one exact match."
    }
    if ([string]::IsNullOrWhiteSpace([string]$script:ObservedMatchId)) {
        $script:ObservedMatchId = $matchId
        return
    }
    if ([string]$script:ObservedMatchId -ceq $matchId) { return }
    throw "$Source matchId changed unexpectedly from '$($script:ObservedMatchId)' to '$matchId'; formal evidence cannot mix matches."
}

function Assert-SnapshotEventMatches($Snapshot, [string]$Source) {
    $events = Get-PropertyValue $Snapshot 'events'
    if ($null -eq $events) { throw "$Source is missing its runtime events array." }
    $eventIndex = 0
    foreach ($event in @($events)) {
        $eventIndex += 1
        if ($null -eq $event -or $event -is [string] -or $event -is [ValueType] -or
            $event -is [System.Array]) {
            throw "$Source contains an invalid nested event at index $eventIndex."
        }
        Sync-ObservedMatch $event "$Source nested event $eventIndex"
    }
}

function Get-ObservedSnapshot([string]$Reason) {
    $payload = Get-ObservationPayload '/snapshot'
    $snapshot = Get-PropertyValue $payload 'snapshot'
    if ($null -eq $snapshot) { $snapshot = $payload }
    if ($null -eq $snapshot -or $snapshot -is [string]) { throw 'GET /snapshot returned no snapshot object.' }
    Assert-FormalIdentity $snapshot 'Snapshot'
    Sync-ObservedMatch $snapshot 'Snapshot'
    Assert-SnapshotEventMatches $snapshot 'Snapshot'
    Append-JsonLine $script:SnapshotLogPath ([ordered]@{
        observedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
        reason = $Reason
        matchId = [string]$script:ObservedMatchId
        snapshot = $snapshot
    })
    $script:SnapshotCount += 1
    $script:LastSnapshot = $snapshot
    return $snapshot
}

function Get-EventKind($Event) {
    $kind = Get-PropertyValue $Event 'kind'
    if ($null -eq $kind) { $kind = Get-PropertyValue $Event 'type' }
    return [string]$kind
}

function Receive-NewRuntimeEvents {
    if ([string]::IsNullOrWhiteSpace([string]$script:ObservedMatchId)) {
        throw 'Cannot receive formal runtime events before a nonempty authoritative matchId is established.'
    }
    $batchStartCursor = [long]$script:EventCursor
    $payload = Get-ObservationPayload ("/events?after=" + $batchStartCursor)
    $batch = Get-PropertyValue $payload 'eventBatch'
    if ($null -eq $batch) { $batch = $payload }
    if ($null -eq $batch) { throw 'GET /events returned no event batch.' }
    $batchMatchId = [string](Get-PropertyValue $batch 'matchId')
    if ([string]::IsNullOrWhiteSpace($batchMatchId)) {
        throw 'GET /events returned an event batch without a nonempty matchId.'
    }
    if ($batchMatchId -cne [string]$script:ObservedMatchId) {
        throw "GET /events batch matchId '$batchMatchId' does not equal authoritative match '$($script:ObservedMatchId)'."
    }
    $hasGapValue = Get-PropertyValue $batch 'hasGap'
    if (-not (Test-ExactBoolean $hasGapValue $false)) {
        throw 'GET /events must report the JSON boolean hasGap=false for a complete event record.'
    }
    $afterSequence = Get-PropertyValue $batch 'afterSequence'
    if ($null -eq $afterSequence -or [long]$afterSequence -ne $batchStartCursor) {
        throw "GET /events batch afterSequence does not equal requested cursor $batchStartCursor."
    }
    $events = Get-PropertyValue $batch 'events'
    if ($null -eq $events) { throw 'GET /events returned an event batch without an events array.' }
    $received = 0
    $expectedSequence = $batchStartCursor + 1L
    $lastSequence = $batchStartCursor
    foreach ($event in @($events)) {
        if ($null -eq $event -or $event -is [string]) { throw 'GET /events returned an invalid event object.' }
        $sequenceValue = Get-PropertyValue $event 'sequence'
        if ($null -eq $sequenceValue -or [long]$sequenceValue -ne $expectedSequence) {
            throw "GET /events returned a noncontiguous event sequence. expected=$expectedSequence actual='$sequenceValue'"
        }
        $sequence = [long]$sequenceValue
        $eventMatchId = [string](Get-PropertyValue $event 'matchId')
        if ([string]::IsNullOrWhiteSpace($eventMatchId)) {
            throw 'GET /events returned an event without a nonempty matchId.'
        }
        if ($eventMatchId -cne [string]$script:ObservedMatchId) {
            throw "GET /events mixed match '$eventMatchId' into '$($script:ObservedMatchId)'."
        }
        $key = "$eventMatchId`:$sequence"
        if ($script:SeenEventKeys.Contains($key)) {
            throw "GET /events repeated already-recorded event '$key' after cursor $batchStartCursor."
        }
        [void]$script:SeenEventKeys.Add($key)
        Append-JsonLine $script:RuntimeEventLogPath $event
        $script:BufferedEvents.Add($event)
        $script:AllRuntimeEvents.Add($event)
        $received += 1
        $lastSequence = $sequence
        $expectedSequence = $sequence + 1L
    }
    $latest = Get-PropertyValue $batch 'latestSequence'
    if ($null -eq $latest -or [long]$latest -ne $lastSequence) {
        throw "GET /events latestSequence does not equal the last contiguous event. expected=$lastSequence actual='$latest'"
    }
    $script:EventCursor = $lastSequence
    return $received
}

function Get-MatchingBufferedEvent($Action, [long]$MinimumSequence) {
    $kinds = @()
    if ($null -ne (Get-PropertyValue $Action 'eventKinds')) { $kinds = @($Action.eventKinds | ForEach-Object { [string]$_ }) }
    elseif ($null -ne (Get-PropertyValue $Action 'eventKind')) { $kinds = @([string]$Action.eventKind) }
    if ($kinds.Count -eq 0) { throw 'waitEvent must define eventKind or eventKinds.' }
    for ($index = 0; $index -lt $script:BufferedEvents.Count; $index += 1) {
        $event = $script:BufferedEvents[$index]
        $sequenceValue = Get-PropertyValue $event 'sequence'
        $sequence = if ($null -eq $sequenceValue) { 0L } else { [long]$sequenceValue }
        if ($sequence -le $MinimumSequence) { continue }
        if ($kinds -cnotcontains (Get-EventKind $event)) { continue }
        $conditions = Get-PropertyValue $Action 'conditions'
        if ($null -ne $conditions -and -not (Test-ObjectConditions $event $conditions)) { continue }
        $script:BufferedEvents.RemoveAt($index)
        return $event
    }
    return $null
}

function Wait-ForRuntimeEvent($Action, [int]$TimeoutSeconds) {
    $minimumSequence = [long]$script:EventFloor
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $match = Get-MatchingBufferedEvent $Action $minimumSequence
        if ($null -ne $match) {
            $sequenceValue = Get-PropertyValue $match 'sequence'
            if ($null -ne $sequenceValue) { $script:EventFloor = [long]$sequenceValue }
            return $match
        }
        [void](Receive-NewRuntimeEvents)
        $match = Get-MatchingBufferedEvent $Action $minimumSequence
        if ($null -ne $match) {
            $sequenceValue = Get-PropertyValue $match 'sequence'
            if ($null -ne $sequenceValue) { $script:EventFloor = [long]$sequenceValue }
            return $match
        }
        Start-Sleep -Milliseconds ([int]$script:Plan.pollMilliseconds)
    } while ((Get-Date) -lt $deadline)
    $expected = if ($null -ne (Get-PropertyValue $Action 'eventKinds')) {
        @($Action.eventKinds) -join ','
    } else { [string]$Action.eventKind }
    throw "Timed out after $TimeoutSeconds seconds waiting for event(s): $expected"
}

function Wait-ForSnapshotCondition($Condition, [int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $last = $null
    do {
        $last = Get-ObservedSnapshot 'waitSnapshot'
        $actual = Resolve-ValuePath $last ([string]$Condition.path)
        if (Test-Condition $actual $Condition) { return $last }
        [void](Receive-NewRuntimeEvents)
        Start-Sleep -Milliseconds ([int]$script:Plan.pollMilliseconds)
    } while ((Get-Date) -lt $deadline)
    $actualText = if ($null -eq $last) { '<no snapshot>' } else {
        $value = Resolve-ValuePath $last ([string]$Condition.path)
        if ($null -eq $value) { '<null>' } else { [string]$value }
    }
    throw "Snapshot condition timed out. path=$($Condition.path), actual=$actualText"
}

function Test-IsResultSnapshot($Snapshot) {
    if ($null -eq $Snapshot) { return $false }
    if ([string](Get-PropertyValue $Snapshot 'phase') -ceq 'RESULT') { return $true }
    return $null -ne (Get-PropertyValue $Snapshot 'result')
}

function Assert-ExpectedVictorySnapshot($Snapshot) {
    if (-not (Test-IsResultSnapshot $Snapshot)) { throw 'Snapshot is not an authoritative result.' }
    $expected = Get-PropertyValue $script:Plan 'expectedResult'
    $result = Get-PropertyValue $Snapshot 'result'
    if ($null -eq $result) { throw 'Result snapshot is missing result details.' }
    $winnerId = [string](Get-PropertyValue $Snapshot 'winnerId')
    $reason = [string](Get-PropertyValue $result 'reason')
    $coreRemainingHpValue = Get-PropertyValue $result 'coreRemainingHp'
    if (-not (Test-FiniteNumber $coreRemainingHpValue)) {
        throw 'Result snapshot coreRemainingHp must be a present finite JSON number.'
    }
    $coreRemainingHp = [double]$coreRemainingHpValue
    $towerStatus = [string](Get-PropertyValue $result 'towerStatus')
    if ($winnerId -cne [string](Get-PropertyValue $expected 'winnerId') -or
        $reason -cne [string](Get-PropertyValue $expected 'reason') -or
        [Math]::Abs($coreRemainingHp - [double](Get-PropertyValue $expected 'coreRemainingHp')) -gt 0.000001 -or
        $towerStatus -cne [string](Get-PropertyValue $expected 'towerStatus')) {
        throw "Unexpected authoritative result. winnerId='$winnerId' reason='$reason' coreRemainingHp=$coreRemainingHp towerStatus='$towerStatus'."
    }
    $core = @((Get-PropertyValue $Snapshot 'structures') | Where-Object {
        [string](Get-PropertyValue $_ 'structureId') -ceq 'CORE_01'
    }) | Select-Object -First 1
    $tower = @((Get-PropertyValue $Snapshot 'structures') | Where-Object {
        [string](Get-PropertyValue $_ 'structureId') -ceq 'TOWER_01'
    }) | Select-Object -First 1
    $coreHpValue = Get-PropertyValue $core 'hp'
    if ($null -eq $core -or [string](Get-PropertyValue $core 'status') -cne 'DESTROYED' -or
        -not (Test-FiniteNumber $coreHpValue) -or [Math]::Abs([double]$coreHpValue) -gt 0.000001) {
        throw 'CORE_01 is not authoritatively destroyed at zero HP.'
    }
    if ($null -eq $tower -or [string](Get-PropertyValue $tower 'status') -cne 'ACTIVE') {
        throw 'TOWER_01 is not authoritatively ACTIVE at victory; tower/core non-lock proof failed.'
    }
}

function Wait-ForAuthoritativeResult([int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $snapshot = Get-ObservedSnapshot 'waitResult'
        [void](Receive-NewRuntimeEvents)
        if (Test-IsResultSnapshot $snapshot) {
            Assert-ExpectedVictorySnapshot $snapshot
            $script:ResultFirstObservedAtUtc = (Get-Date).ToUniversalTime()
            return $snapshot
        }
        Start-Sleep -Milliseconds ([int]$script:Plan.pollMilliseconds)
    } while ((Get-Date) -lt $deadline)
    throw "Timed out after $TimeoutSeconds seconds waiting for an authoritative result."
}

function Hold-AuthoritativeResult([int]$Milliseconds) {
    if ($Milliseconds -lt 2000 -or $Milliseconds -lt [int]$script:Plan.resultHoldMilliseconds) {
        throw 'Configured result hold is shorter than the required minimum.'
    }
    if ($null -eq $script:ResultFirstObservedAtUtc) { throw 'Cannot hold result before waitResult succeeds.' }
    $holdStarted = (Get-Date).ToUniversalTime()
    $deadline = $holdStarted.AddMilliseconds($Milliseconds)
    do {
        $snapshot = Get-ObservedSnapshot 'holdResult'
        if (-not (Test-IsResultSnapshot $snapshot)) { throw 'The result screen/state disappeared during the required hold.' }
        Assert-ExpectedVictorySnapshot $snapshot
        [void](Receive-NewRuntimeEvents)
        $remaining = ($deadline - (Get-Date).ToUniversalTime()).TotalMilliseconds
        if ($remaining -gt 0) {
            Start-Sleep -Milliseconds ([Math]::Min([int]$script:Plan.pollMilliseconds, [int][Math]::Ceiling($remaining)))
        }
    } while ((Get-Date).ToUniversalTime() -lt $deadline)
    $script:ResultHoldEndedAtUtc = (Get-Date).ToUniversalTime()
    $script:ResultHoldActualMilliseconds = [int][Math]::Floor(($script:ResultHoldEndedAtUtc - $holdStarted).TotalMilliseconds)
    if ($script:ResultHoldActualMilliseconds -lt 2000) { throw 'Measured result hold was shorter than 2000 ms.' }
    return [ordered]@{
        resultFirstObservedAtUtc = $script:ResultFirstObservedAtUtc.ToString('o')
        holdStartedAtUtc = $holdStarted.ToString('o')
        holdEndedAtUtc = $script:ResultHoldEndedAtUtc.ToString('o')
        actualMilliseconds = $script:ResultHoldActualMilliseconds
    }
}

function Get-RecorderFiles([string]$Pattern) {
    if (-not (Test-Path -LiteralPath $script:RecorderDirectory -PathType Container)) { return @() }
    return @(Get-ChildItem -LiteralPath $script:RecorderDirectory -File -Filter $Pattern -ErrorAction Stop)
}

function Get-RecorderFingerprint($File) {
    return "{0}|{1}" -f [long]$File.Length, [long]$File.LastWriteTimeUtc.Ticks
}

function Get-NewRecorderCandidates {
    $candidates = [System.Collections.Generic.List[object]]::new()
    foreach ($file in @(Get-RecorderFiles ([string]$script:Plan.recorder.aviPattern))) {
        $key = $file.FullName.ToLowerInvariant()
        $baseline = $script:RecorderBaseline[$key]
        if ($null -eq $baseline -or [string]$baseline -cne (Get-RecorderFingerprint $file)) { $candidates.Add($file) }
    }
    return @($candidates | Sort-Object LastWriteTimeUtc -Descending)
}

function Test-AviHeader([string]$Path) {
    try {
        $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read,
            [System.IO.FileShare]::ReadWrite -bor [System.IO.FileShare]::Delete)
        try {
            if ($stream.Length -lt 12) { return $false }
            $buffer = [byte[]]::new(12)
            if ($stream.Read($buffer, 0, 12) -ne 12) { return $false }
            return [System.Text.Encoding]::ASCII.GetString($buffer, 0, 4) -ceq 'RIFF' -and
                [System.Text.Encoding]::ASCII.GetString($buffer, 8, 4) -ceq 'AVI '
        }
        finally { $stream.Dispose() }
    }
    catch { return $false }
}

function Wait-ForRecorderStart([int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $candidate = @(Get-NewRecorderCandidates | Where-Object { $_.Length -ge 12 -and (Test-AviHeader $_.FullName) } |
            Select-Object -First 1)
        if ($candidate.Count -eq 1) {
            $script:RecorderSourcePath = $candidate[0].FullName
            $script:RecorderObservedStartAtUtc = (Get-Date).ToUniversalTime()
            return [ordered]@{
                sourceFileName = $candidate[0].Name
                observedAtUtc = $script:RecorderObservedStartAtUtc.ToString('o')
                initialBytes = [long]$candidate[0].Length
                producer = 'PLAYER_RUNTIME_RECORDER'
                harnessCreatedVideo = $false
            }
        }
        Start-Sleep -Milliseconds 200
    } while ((Get-Date) -lt $deadline)
    throw "No new Player runtime recorder AVI appeared within $TimeoutSeconds seconds."
}

function Copy-NewRecorderMetadata {
    $copied = [System.Collections.Generic.List[object]]::new()
    $metadataDirectory = Join-Path $script:EvidenceDirectory 'Recorder'
    $matchingCompletedMetadata = 0
    foreach ($file in @(Get-RecorderFiles ([string]$script:Plan.recorder.metadataPattern))) {
        if ($file.LastWriteTimeUtc -lt $script:RunStartedAtUtc.AddSeconds(-1)) { continue }
        if ($file.FullName -ceq $script:RecorderSourcePath) { continue }
        $metadata = $null
        try { $metadata = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8 | ConvertFrom-Json }
        catch { continue }
        $reportedVideo = [string](Get-PropertyValue $metadata 'continuousVideo')
        $videoMatches = -not [string]::IsNullOrWhiteSpace($reportedVideo) -and
            [System.IO.Path]::GetFileName($reportedVideo) -ceq [System.IO.Path]::GetFileName($script:RecorderSourcePath)
        $completedValue = Get-PropertyValue $metadata 'continuousVideoCompleted'
        $completed = Test-ExactBoolean $completedValue $true
        $frameValue = Get-PropertyValue $metadata 'continuousVideoFrames'
        $frames = if ($null -eq $frameValue) { 0 } else { [int]$frameValue }
        if ($videoMatches -and $completed -and $frames -gt 0) { $matchingCompletedMetadata += 1 }
        if (-not (Test-Path -LiteralPath $metadataDirectory)) {
            [void](New-Item -ItemType Directory -Path $metadataDirectory -Force)
        }
        $destination = Join-Path $metadataDirectory $file.Name
        if (Test-Path -LiteralPath $destination) { continue }
        $sourceMetadataHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        Copy-Item -LiteralPath $file.FullName -Destination $destination
        $copiedMetadataHash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($copiedMetadataHash -cne $sourceMetadataHash) {
            throw "Copied runtime metadata hash mismatch: $($file.Name)"
        }
        $copied.Add([ordered]@{
            file = ('Recorder/' + $file.Name)
            bytes = [long](Get-Item -LiteralPath $destination).Length
            sha256 = $copiedMetadataHash
            reportedVideo = $reportedVideo
            videoMatches = $videoMatches
            continuousVideoCompleted = $completed
            continuousVideoFrames = $frames
            continuousVideoDurationSeconds = Get-PropertyValue $metadata 'continuousVideoDurationSeconds'
        })
    }
    if ((Test-ExactBoolean (Get-PropertyValue $script:Plan.recorder 'requireCompletedMetadata') $true) -and
        $matchingCompletedMetadata -eq 0) {
        throw 'No fresh runtime metrics JSON proves continuousVideoCompleted=true for this AVI.'
    }
    return @($copied)
}

function Finalize-RuntimeRecorder([int]$TimeoutSeconds, [int]$StableMilliseconds) {
    if ([string]::IsNullOrWhiteSpace([string]$script:RecorderSourcePath)) {
        throw 'Recorder was not observed starting.'
    }
    if ($null -eq $script:ResultHoldEndedAtUtc) { throw 'Recorder cannot be finalized before the result hold completes.' }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    # File-system write timestamps are not frame timestamps and may trail or
    # precede the final flush slightly. Anchor the recorder gate to the first
    # observed authoritative result, require the two-second minimum, and allow
    # only a narrow 250 ms timestamp tolerance. The separate snapshot loop
    # proves the UI/result itself remained present for the full configured hold.
    $minimumRecorderWriteUtc = $script:ResultFirstObservedAtUtc.AddMilliseconds(1750)
    $lastLength = -1L
    $stableSince = $null
    $file = $null
    $recorderReady = $false
    do {
        if (Test-Path -LiteralPath $script:RecorderSourcePath -PathType Leaf) {
            $file = Get-Item -LiteralPath $script:RecorderSourcePath
            $updatedThroughHold = $file.LastWriteTimeUtc -ge $minimumRecorderWriteUtc
            if ([long]$file.Length -eq $lastLength) {
                if ($null -eq $stableSince) { $stableSince = Get-Date }
            }
            else {
                $lastLength = [long]$file.Length
                $stableSince = Get-Date
            }
            $stable = $null -ne $stableSince -and ((Get-Date) - $stableSince).TotalMilliseconds -ge $StableMilliseconds
            if ($stable -and $updatedThroughHold -and [long]$file.Length -ge [long]$script:Plan.recorder.minimumBytes -and
                (Test-AviHeader $file.FullName)) {
                $recorderReady = $true
                break
            }
        }
        Start-Sleep -Milliseconds 200
    } while ((Get-Date) -lt $deadline)
    if ($null -eq $file) { throw 'The Player runtime recorder AVI disappeared.' }
    if (-not $recorderReady) {
        throw 'Runtime AVI did not become stable and complete within the recorder finalization timeout.'
    }
    if ([long]$file.Length -lt [long]$script:Plan.recorder.minimumBytes) {
        throw "Runtime AVI is too small: $($file.Length) bytes."
    }
    if ($file.LastWriteTimeUtc -lt $minimumRecorderWriteUtc) {
        throw 'Runtime AVI was not updated through the required two-second result interval.'
    }
    if (-not (Test-AviHeader $file.FullName)) { throw 'Runtime recorder output is not a RIFF AVI file.' }

    $videoDirectory = Join-Path $script:EvidenceDirectory 'Video'
    [void](New-Item -ItemType Directory -Path $videoDirectory -Force)
    $destination = Join-Path $videoDirectory $file.Name
    if (Test-Path -LiteralPath $destination) { throw "Evidence video destination already exists: $destination" }
    $sourceHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    Copy-Item -LiteralPath $file.FullName -Destination $destination
    $copied = Get-Item -LiteralPath $destination
    $copiedHash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($copiedHash -cne $sourceHash) { throw 'Copied runtime AVI hash does not match the Player recorder output.' }
    $script:EvidenceVideoRelativePath = 'Video/' + $copied.Name
    $script:RecorderMetadataCopies = @(Copy-NewRecorderMetadata)
    return [ordered]@{
        file = $script:EvidenceVideoRelativePath
        bytes = [long]$copied.Length
        sha256 = $copiedHash
        sourceCreatedAtUtc = $file.CreationTimeUtc.ToString('o')
        sourceLastWriteAtUtc = $file.LastWriteTimeUtc.ToString('o')
        observedBeforeResult = $script:RecorderObservedStartAtUtc -lt $script:ResultFirstObservedAtUtc
        minimumRecorderWriteAtUtc = $minimumRecorderWriteUtc.ToString('o')
        updatedThroughMinimumResultHold = $file.LastWriteTimeUtc -ge $minimumRecorderWriteUtc
        producer = 'PLAYER_RUNTIME_RECORDER'
        harnessCreatedVideo = $false
        metadata = $script:RecorderMetadataCopies
    }
}

function Get-EvidenceRole([string]$RelativePath) {
    $extension = [System.IO.Path]::GetExtension($RelativePath).ToLowerInvariant()
    if ($extension -ceq '.png') { return 'SCREENSHOT' }
    if ($extension -ceq '.avi') { return 'CONTINUOUS_RUNTIME_VIDEO' }
    if ($RelativePath.EndsWith('ACTIONS.jsonl', [StringComparison]::OrdinalIgnoreCase)) { return 'ACTION_TIMELINE' }
    if ($RelativePath.EndsWith('EVENTS.jsonl', [StringComparison]::OrdinalIgnoreCase)) { return 'RUNTIME_EVENT_TIMELINE' }
    if ($RelativePath.EndsWith('SNAPSHOTS.jsonl', [StringComparison]::OrdinalIgnoreCase)) { return 'SNAPSHOT_TIMELINE' }
    return 'EVIDENCE_METADATA'
}

function Write-FinalManifests([string]$Status, [AllowNull()][string]$Failure) {
    if ([string]::IsNullOrWhiteSpace([string]$script:ObservedMatchId)) {
        if ($Status -ceq 'PASS') {
            throw 'A PASS manifest cannot be written without a nonempty authoritative matchId.'
        }
        # Do not emit formal manifests with an empty match identity. Earlier
        # diagnostics remain preserved in the fresh evidence directory.
        return
    }
    $completedAtUtc = (Get-Date).ToUniversalTime()
    if ($null -ne $script:LastSnapshot) {
        Write-JsonFile (Join-Path $script:EvidenceDirectory 'SIDE_ASSAULT_LAST_SNAPSHOT.json') $script:LastSnapshot
    }
    $eventKindCounts = [ordered]@{}
    foreach ($group in @($script:AllRuntimeEvents | Group-Object { Get-EventKind $_ } | Sort-Object Name)) {
        $eventKindCounts[[string]$group.Name] = [int]$group.Count
    }
    $timelineHash = if (Test-Path -LiteralPath $script:ActionLogPath) {
        (Get-FileHash -LiteralPath $script:ActionLogPath -Algorithm SHA256).Hash.ToLowerInvariant()
    } else { $null }
    $eventHash = if (Test-Path -LiteralPath $script:RuntimeEventLogPath) {
        (Get-FileHash -LiteralPath $script:RuntimeEventLogPath -Algorithm SHA256).Hash.ToLowerInvariant()
    } else { $null }
    $snapshotHash = if (Test-Path -LiteralPath $script:SnapshotLogPath) {
        (Get-FileHash -LiteralPath $script:SnapshotLogPath -Algorithm SHA256).Hash.ToLowerInvariant()
    } else { $null }
    Write-JsonFile (Join-Path $script:EvidenceDirectory 'SIDE_ASSAULT_ACTION_MANIFEST.json') ([ordered]@{
        schemaVersion = 1
        task = [string]$script:Plan.task
        modeId = 'SIDE_ASSAULT_MODE_V1'
        matchId = [string]$script:ObservedMatchId
        evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
        inputContract = 'SetCursorPos + SendInput mouse only; no Button.onClick; no gameplay API mutation.'
        timelineFile = 'SIDE_ASSAULT_POINTER_ACTIONS.jsonl'
        timelineSha256 = $timelineHash
        recordCount = $script:ActionRecordCount
        pointerClickCount = $script:PointerClickCount
        firstPointerAtUtc = if ($null -eq $script:FirstPointerAtUtc) { $null } else { $script:FirstPointerAtUtc.ToString('o') }
    })
    Write-JsonFile (Join-Path $script:EvidenceDirectory 'SIDE_ASSAULT_EVENT_MANIFEST.json') ([ordered]@{
        schemaVersion = 1
        task = [string]$script:Plan.task
        modeId = 'SIDE_ASSAULT_MODE_V1'
        matchId = [string]$script:ObservedMatchId
        evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
        observationContract = @{
            allowed = @('GET /health', 'GET /snapshot', 'GET /events?after=<sequence>')
            writes = 0
            postRequests = 0
        }
        timelineFile = 'SIDE_ASSAULT_RUNTIME_EVENTS.jsonl'
        timelineSha256 = $eventHash
        eventCount = $script:AllRuntimeEvents.Count
        eventKindCounts = $eventKindCounts
        snapshotTimelineFile = 'SIDE_ASSAULT_SNAPSHOTS.jsonl'
        snapshotTimelineSha256 = $snapshotHash
        snapshotCount = $script:SnapshotCount
        finalCursor = $script:EventCursor
    })
    Write-JsonFile (Join-Path $script:EvidenceDirectory 'SIDE_ASSAULT_ACCEPTANCE.json') ([ordered]@{
        schemaVersion = 1
        task = [string]$script:Plan.task
        modeId = 'SIDE_ASSAULT_MODE_V1'
        port = 4321
        matchId = [string]$script:ObservedMatchId
        evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
        disclaimer = 'Artificial UI-driven Windows Player evidence; not a human manual playtest.'
        status = $Status
        failure = $Failure
        startedAtUtc = $script:RunStartedAtUtc.ToString('o')
        completedAtUtc = $completedAtUtc.ToString('o')
        processId = $script:TargetProcessId
        client = $script:ClientGeometry
        requiredCaptures = @($script:Plan.requiredCaptures)
        screenshots = @($script:Screenshots)
        formalIdentity = $script:ExpectedFormalIdentity
        identity = if ($null -eq $script:ObservedHealth) { $null } else { [ordered]@{
            modeId = [string](Get-PropertyValue $script:ObservedHealth 'modeId')
            mapId = [string](Get-PropertyValue $script:ObservedHealth 'mapId')
            layoutId = [string](Get-PropertyValue $script:ObservedHealth 'layoutId')
            mapLayoutVersion = [string](Get-PropertyValue $script:ObservedHealth 'mapLayoutVersion')
            mapHash = [string](Get-PropertyValue $script:ObservedHealth 'mapHash')
            configId = [string](Get-PropertyValue $script:ObservedHealth 'configId')
            configVersion = [string](Get-PropertyValue $script:ObservedHealth 'configVersion')
            rulesBuildId = [string](Get-PropertyValue $script:ObservedHealth 'rulesBuildId')
            rulesBuildHash = [string](Get-PropertyValue $script:ObservedHealth 'rulesBuildHash')
            bundleId = [string](Get-PropertyValue $script:ObservedHealth 'bundleId')
            bundleHash = [string](Get-PropertyValue $script:ObservedHealth 'bundleHash')
            identityHandshake = [string](Get-PropertyValue $script:ObservedHealth 'identityHandshake')
        }}
        winnerId = if ($null -eq $script:LastSnapshot) { $null } else { Get-PropertyValue $script:LastSnapshot 'winnerId' }
        result = if ($null -eq $script:LastSnapshot) { $null } else { Get-PropertyValue $script:LastSnapshot 'result' }
        resultFirstObservedAtUtc = if ($null -eq $script:ResultFirstObservedAtUtc) { $null } else { $script:ResultFirstObservedAtUtc.ToString('o') }
        resultHoldMilliseconds = $script:ResultHoldActualMilliseconds
        runtimeRecorder = $script:RecorderFinalRecord
        planFile = 'SIDE_ASSAULT_POINTER_PLAN.executed.json'
        calibrationFile = 'SIDE_ASSAULT_POINTER_CALIBRATION.executed.json'
        preservedExistingEvidence = $true
        playerLaunchedByHarness = $false
        playerTerminatedByHarness = $false
    })

    $entries = [System.Collections.Generic.List[object]]::new()
    foreach ($file in @(Get-ChildItem -LiteralPath $script:EvidenceDirectory -File -Recurse | Sort-Object FullName)) {
        if ($file.Name -ceq 'SIDE_ASSAULT_HASH_MANIFEST.json') { continue }
        $relative = [System.IO.Path]::GetRelativePath($script:EvidenceDirectory, $file.FullName).Replace('\', '/')
        $entries.Add([ordered]@{
            path = $relative
            bytes = [long]$file.Length
            sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
            role = Get-EvidenceRole $relative
        })
    }
    Write-JsonFile (Join-Path $script:EvidenceDirectory 'SIDE_ASSAULT_HASH_MANIFEST.json') ([ordered]@{
        schemaVersion = 1
        algorithm = 'SHA-256'
        matchId = [string]$script:ObservedMatchId
        evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
        generatedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
        selfExcluded = 'SIDE_ASSAULT_HASH_MANIFEST.json is excluded to avoid a recursive self-hash.'
        files = @($entries)
    })
}

$resolvedPlanPath = (Resolve-Path -LiteralPath $PlanPath).Path
$resolvedCalibrationPath = (Resolve-Path -LiteralPath $CalibrationPath).Path
$plan = Read-JsonFile $resolvedPlanPath
$calibration = Read-JsonFile $resolvedCalibrationPath
Assert-StaticContracts $plan $calibration -ForExecution:$false

$usedPointNames = @($plan.actions | Where-Object { [string]$_.kind -ceq 'click' } |
    ForEach-Object { [string]$_.point } | Select-Object -Unique)
$pendingPoints = @($usedPointNames | Where-Object {
    $pointProperty = $calibration.points.PSObject.Properties[$_]
    $null -eq $pointProperty -or $null -eq $pointProperty.Value.x -or $null -eq $pointProperty.Value.y
})

if ($ValidateOnly) {
    [pscustomobject]@{
        status = if ((Test-ExactBoolean (Get-PropertyValue $calibration 'calibrated') $true) -and
            $pendingPoints.Count -eq 0) {
            'PLAN_AND_CALIBRATION_VALID'
        } else { 'PLAN_VALID_CALIBRATION_PENDING' }
        modeId = [string]$plan.modeId
        bridgeBaseUrl = [string]$plan.bridgeBaseUrl
        evidenceClassification = [string]$plan.evidenceClassification
        plan = $resolvedPlanPath
        calibration = $resolvedCalibrationPath
        pendingPoints = $pendingPoints
        requiredCaptures = @($plan.requiredCaptures)
        resultHoldMilliseconds = [int]$plan.resultHoldMilliseconds
        recorderProducer = [string]$plan.recorder.producer
    } | ConvertTo-Json -Depth 10
    return
}

Assert-StaticContracts $plan $calibration -ForExecution
if (-not [System.Runtime.InteropServices.RuntimeInformation]::IsOSPlatform(
    [System.Runtime.InteropServices.OSPlatform]::Windows)) {
    throw 'SIDE_ASSAULT pointer acceptance can execute only on Windows.'
}
if ([string]::IsNullOrWhiteSpace($RecorderDirectory)) {
    throw '-RecorderDirectory is required for execution so the harness can verify Player runtime recorder output.'
}
$resolvedRecorderDirectory = [System.IO.Path]::GetFullPath($RecorderDirectory)
if (-not (Test-Path -LiteralPath $resolvedRecorderDirectory -PathType Container)) {
    throw "Recorder directory does not exist: $resolvedRecorderDirectory"
}

$repositoryRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if ([string]::IsNullOrWhiteSpace($EvidenceDirectory)) {
    $root = [string]$plan.defaultEvidenceRoot
    if (-not [System.IO.Path]::IsPathRooted($root)) { $root = Join-Path $repositoryRoot $root }
    $effectiveEvidenceDirectory = Join-Path $root ("Run_" + (Get-Date).ToString('yyyyMMdd_HHmmss'))
}
else { $effectiveEvidenceDirectory = [System.IO.Path]::GetFullPath($EvidenceDirectory) }
if (Test-Path -LiteralPath $effectiveEvidenceDirectory) {
    $existing = @(Get-ChildItem -LiteralPath $effectiveEvidenceDirectory -Force -ErrorAction SilentlyContinue)
    if ($existing.Count -gt 0) { throw "Evidence directory must be new or empty: $effectiveEvidenceDirectory" }
}
[void](New-Item -ItemType Directory -Path $effectiveEvidenceDirectory -Force)
Copy-Item -LiteralPath $resolvedPlanPath -Destination (Join-Path $effectiveEvidenceDirectory 'SIDE_ASSAULT_POINTER_PLAN.executed.json')
Copy-Item -LiteralPath $resolvedCalibrationPath -Destination (Join-Path $effectiveEvidenceDirectory 'SIDE_ASSAULT_POINTER_CALIBRATION.executed.json')

$script:Plan = $plan
$script:Calibration = $calibration
$script:EvidenceDirectory = $effectiveEvidenceDirectory
$script:RecorderDirectory = $resolvedRecorderDirectory
$script:ActionLogPath = Join-Path $effectiveEvidenceDirectory 'SIDE_ASSAULT_POINTER_ACTIONS.jsonl'
$script:RuntimeEventLogPath = Join-Path $effectiveEvidenceDirectory 'SIDE_ASSAULT_RUNTIME_EVENTS.jsonl'
$script:SnapshotLogPath = Join-Path $effectiveEvidenceDirectory 'SIDE_ASSAULT_SNAPSHOTS.jsonl'
$emptyUtf8 = [System.Text.UTF8Encoding]::new($false)
foreach ($timelinePath in @($script:ActionLogPath, $script:RuntimeEventLogPath, $script:SnapshotLogPath)) {
    [System.IO.File]::WriteAllText($timelinePath, '', $emptyUtf8)
}
$script:ObservationClient = $null
$script:ObservedMatchId = ''
$script:EventCursor = 0L
$script:EventFloor = 0L
$script:BufferedEvents = [System.Collections.Generic.List[object]]::new()
$script:AllRuntimeEvents = [System.Collections.Generic.List[object]]::new()
$script:SeenEventKeys = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$script:ActionRecordCount = 0
$script:PointerClickCount = 0
$script:SnapshotCount = 0
$script:CurrentActionIndex = 0
$script:FirstPointerAtUtc = $null
$script:ResultFirstObservedAtUtc = $null
$script:ResultHoldEndedAtUtc = $null
$script:ResultHoldActualMilliseconds = 0
$script:RecorderSourcePath = ''
$script:RecorderObservedStartAtUtc = $null
$script:EvidenceVideoRelativePath = ''
$script:RecorderMetadataCopies = @()
$script:RecorderFinalRecord = $null
$script:LastSnapshot = $null
$script:ObservedHealth = $null
$script:Screenshots = [System.Collections.Generic.List[object]]::new()
$script:RunStartedAtUtc = (Get-Date).ToUniversalTime()
$script:TargetProcessId = 0
$script:ClientGeometry = $null
$script:RecorderBaseline = @{}
foreach ($file in @(Get-RecorderFiles ([string]$plan.recorder.aviPattern))) {
    $script:RecorderBaseline[$file.FullName.ToLowerInvariant()] = Get-RecorderFingerprint $file
}

$runStatus = 'RUNNING'
$failure = $null
try {
    Add-SideAssaultNativeInputType
    [StrategyDefense.Tools.SideAssaultNativeInput]::EnablePerMonitorDpiAwareness()
    $effectiveProcessName = if ([string]::IsNullOrWhiteSpace($ProcessName)) {
        if (-not [string]::IsNullOrWhiteSpace([string]$calibration.processName)) { [string]$calibration.processName }
        else { [string]$plan.processName }
    } else { $ProcessName }
    $target = Get-TargetProcess $effectiveProcessName $TargetProcessId
    $script:TargetProcessId = [int]$target.Id
    $windowHandle = [IntPtr]$target.MainWindowHandle
    $geometry = Get-ClientGeometry $windowHandle
    $script:ClientGeometry = $geometry
    $tolerance = [int]$calibration.client.tolerancePixels
    if ([Math]::Abs([int]$geometry.width - [int]$calibration.client.width) -gt $tolerance -or
        [Math]::Abs([int]$geometry.height - [int]$calibration.client.height) -gt $tolerance) {
        throw "Live Player client is $($geometry.width)x$($geometry.height); calibrated client is $($calibration.client.width)x$($calibration.client.height) (+/- $tolerance)."
    }

    $health = Get-ObservationPayload '/health'
    $script:ObservedHealth = $health
    Write-JsonFile (Join-Path $effectiveEvidenceDirectory 'SIDE_ASSAULT_HEALTH.json') $health
    if (-not (Test-ExactBoolean (Get-PropertyValue $health 'ok') $true)) {
        throw 'GET /health must return the JSON boolean ok=true.'
    }
    Assert-FormalIdentity $health 'Health'
    Sync-ObservedMatch $health 'Health'
    $healthHandshake = [string](Get-PropertyValue $health 'identityHandshake')
    if ($healthHandshake -cne [string]$plan.identityHandshake) {
        throw "Health identity handshake mismatch. expected='$($plan.identityHandshake)' actual='$healthHandshake'"
    }
    $initialSnapshot = Get-ObservedSnapshot 'preflight'
    Write-ActionRecord 'RUN_STARTED' 0 '附着到已由验收者启动的真实 Windows Player' ([ordered]@{
        processId = [int]$target.Id
        processName = $target.ProcessName
        windowTitle = $target.MainWindowTitle
        client = $geometry
        bridgeBaseUrl = [string]$plan.bridgeBaseUrl
        healthEndpoint = 'GET /health'
        snapshotEndpoint = 'GET /snapshot'
        eventsEndpoint = 'GET /events?after=<sequence>'
        identity = [ordered]@{
            modeId = [string]$health.modeId
            mapId = [string]$health.mapId
            layoutId = [string]$health.layoutId
            mapLayoutVersion = [string]$health.mapLayoutVersion
            mapHash = [string]$health.mapHash
            configId = [string]$health.configId
            configVersion = [string]$health.configVersion
            rulesBuildId = [string]$health.rulesBuildId
            rulesBuildHash = [string]$health.rulesBuildHash
            bundleId = [string]$health.bundleId
            bundleHash = [string]$health.bundleHash
            identityHandshake = $healthHandshake
        }
        playerLaunchedByHarness = $false
        recorderDirectory = $resolvedRecorderDirectory
        recorderBaselineFileCount = $script:RecorderBaseline.Count
    })

    $index = 0
    foreach ($action in @($plan.actions)) {
        $index += 1
        $script:CurrentActionIndex = $index
        $kind = [string]$action.kind
        $label = [string]$action.label
        switch ($kind) {
            'click' {
                # A restart/start control may replace the authoritative match and
                # reset event sequences. Synchronize through the read-only
                # snapshot immediately before establishing this click's event
                # floor, so a subsequent wait cannot miss new-match events.
                [void](Get-ObservedSnapshot 'beforePointerClick')
                [void](Receive-NewRuntimeEvents)
                $script:EventFloor = [long]$script:EventCursor
                $pointName = [string]$action.point
                $point = Get-CalibrationPoint $calibration $pointName -ForExecution
                $button = [string](Get-PropertyValue $action 'button')
                $position = Invoke-OsPointerClick $windowHandle $geometry $point $button
                if ($null -eq $script:FirstPointerAtUtc) { $script:FirstPointerAtUtc = (Get-Date).ToUniversalTime() }
                $script:PointerClickCount += 1
                Write-ActionRecord 'OS_POINTER_CLICK' $index $label ([ordered]@{
                    pointName = $pointName
                    position = $position
                    eventSequenceFloor = $script:EventFloor
                    stateWriteApiUsed = $false
                })
            }
            'capture' {
                Start-Sleep -Milliseconds 180
                $fileName = [System.IO.Path]::GetFileName([string]$action.file)
                if ($fileName -cne [string]$action.file -or -not $fileName.EndsWith('.png', [StringComparison]::OrdinalIgnoreCase)) {
                    throw "Capture file must be a simple PNG file name: $($action.file)"
                }
                $destination = Join-Path $effectiveEvidenceDirectory $fileName
                if (Test-Path -LiteralPath $destination) { throw "Capture would overwrite existing evidence: $fileName" }
                $hash = Capture-ClientScreenshot $windowHandle $geometry $destination
                $capture = [ordered]@{
                    file = $fileName
                    label = $label
                    width = [int]$geometry.width
                    height = [int]$geometry.height
                    sha256 = $hash
                    capturedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
                }
                $script:Screenshots.Add($capture)
                Write-ActionRecord 'CLIENT_SCREENSHOT' $index $label $capture
            }
            'waitSnapshot' {
                $timeoutValue = Get-PropertyValue $action 'timeoutSeconds'
                $timeout = if ($null -eq $timeoutValue) { 20 } else { [int]$timeoutValue }
                $snapshot = Wait-ForSnapshotCondition $action.condition $timeout
                Write-ActionRecord 'SNAPSHOT_CONDITION_PASS' $index $label ([ordered]@{
                    condition = $action.condition
                    matchId = Get-PropertyValue $snapshot 'matchId'
                    tick = Get-PropertyValue $snapshot 'tick'
                    phase = Get-PropertyValue $snapshot 'phase'
                })
            }
            'waitEvent' {
                $timeoutValue = Get-PropertyValue $action 'timeoutSeconds'
                $timeout = if ($null -eq $timeoutValue) { 30 } else { [int]$timeoutValue }
                $event = Wait-ForRuntimeEvent $action $timeout
                Write-ActionRecord 'RUNTIME_EVENT_OBSERVED' $index $label $event
            }
            'waitResult' {
                $timeoutValue = Get-PropertyValue $action 'timeoutSeconds'
                $timeout = if ($null -eq $timeoutValue) { [int]$plan.runtimeTimeoutSeconds } else { [int]$timeoutValue }
                $snapshot = Wait-ForAuthoritativeResult $timeout
                Write-ActionRecord 'AUTHORITATIVE_RESULT_OBSERVED' $index $label ([ordered]@{
                    matchId = Get-PropertyValue $snapshot 'matchId'
                    tick = Get-PropertyValue $snapshot 'tick'
                    phase = Get-PropertyValue $snapshot 'phase'
                    result = Get-PropertyValue $snapshot 'result'
                    observedAtUtc = $script:ResultFirstObservedAtUtc.ToString('o')
                })
            }
            'holdResult' {
                $hold = Hold-AuthoritativeResult ([int]$action.milliseconds)
                Write-ActionRecord 'RESULT_HELD' $index $label $hold
            }
            'waitRecorderStarted' {
                $timeoutValue = Get-PropertyValue $action 'timeoutSeconds'
                $timeout = if ($null -eq $timeoutValue) { [int]$plan.recorder.startTimeoutSeconds } else { [int]$timeoutValue }
                $record = Wait-ForRecorderStart $timeout
                Write-ActionRecord 'RUNTIME_RECORDER_STARTED' $index $label $record
            }
            'finalizeRecorder' {
                $timeoutValue = Get-PropertyValue $action 'timeoutSeconds'
                $timeout = if ($null -eq $timeoutValue) { [int]$plan.recorder.finishTimeoutSeconds } else { [int]$timeoutValue }
                $script:RecorderFinalRecord = Finalize-RuntimeRecorder $timeout ([int]$plan.recorder.stableMilliseconds)
                Write-ActionRecord 'RUNTIME_RECORDER_FINALIZED' $index $label $script:RecorderFinalRecord
            }
            'saveSnapshot' {
                $fileName = [System.IO.Path]::GetFileName([string]$action.file)
                if ($fileName -cne [string]$action.file -or -not $fileName.EndsWith('.json', [StringComparison]::OrdinalIgnoreCase)) {
                    throw "Snapshot file must be a simple JSON file name: $($action.file)"
                }
                $snapshot = Get-ObservedSnapshot 'saveSnapshot'
                $destination = Join-Path $effectiveEvidenceDirectory $fileName
                if (Test-Path -LiteralPath $destination) { throw "Snapshot would overwrite existing evidence: $fileName" }
                Write-JsonFile $destination $snapshot
                Write-ActionRecord 'SNAPSHOT_SAVED' $index $label ([ordered]@{
                    file = $fileName
                    sha256 = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
                })
            }
            'drainEvents' {
                $received = Receive-NewRuntimeEvents
                Write-ActionRecord 'RUNTIME_EVENTS_DRAINED' $index $label ([ordered]@{
                    received = $received
                    cursor = $script:EventCursor
                })
            }
            'sleep' {
                $milliseconds = [int]$action.milliseconds
                Start-Sleep -Milliseconds $milliseconds
                Write-ActionRecord 'REALTIME_WAIT' $index $label ([ordered]@{ milliseconds = $milliseconds })
            }
            'note' {
                Write-ActionRecord 'NOTE' $index $label ([ordered]@{ text = [string]$action.text })
            }
            default { throw "Unsupported action kind '$kind'." }
        }
        $afterValue = Get-PropertyValue $action 'afterMilliseconds'
        $afterMilliseconds = if ($null -eq $afterValue) { 100 } else { [int]$afterValue }
        if ($afterMilliseconds -gt 0) { Start-Sleep -Milliseconds $afterMilliseconds }
    }

    foreach ($requiredCapture in @($plan.requiredCaptures)) {
        if (-not (Test-Path -LiteralPath (Join-Path $effectiveEvidenceDirectory ([string]$requiredCapture)) -PathType Leaf)) {
            throw "Required capture was not produced: $requiredCapture"
        }
    }
    if ($script:ResultHoldActualMilliseconds -lt 2000) { throw 'Result hold evidence is shorter than two seconds.' }
    if ($null -eq $script:RecorderFinalRecord) { throw 'Player runtime recorder evidence was not finalized.' }
    Assert-ExpectedVictorySnapshot $script:LastSnapshot
    $runStatus = 'PASS'
    Write-ActionRecord 'RUN_COMPLETED' ($index + 1) 'SIDE_ASSAULT Windows UI 验收流程完成' ([ordered]@{
        status = 'PASS'
        screenshots = $script:Screenshots.Count
        runtimeEvents = $script:AllRuntimeEvents.Count
        resultHoldMilliseconds = $script:ResultHoldActualMilliseconds
        continuousVideo = $script:EvidenceVideoRelativePath
    })
}
catch {
    $runStatus = 'FAIL'
    $failure = $_.Exception.ToString()
    try { [void](Receive-NewRuntimeEvents) } catch { }
    try { [void](Get-ObservedSnapshot 'failure') } catch { }
    try {
        if ($null -ne $windowHandle -and $null -ne $geometry) {
            [void](Capture-ClientScreenshot $windowHandle $geometry (Join-Path $effectiveEvidenceDirectory 'DEBUG_FAILURE_SCREEN.png'))
        }
    } catch { }
    try {
        Write-ActionRecord 'RUN_FAILED' $script:CurrentActionIndex $_.Exception.Message ([ordered]@{ exception = $failure })
    } catch { }
}
finally {
    try { Write-FinalManifests $runStatus $failure }
    finally {
        if ($null -ne $script:ObservationClient) { $script:ObservationClient.Dispose() }
    }
}

if ($runStatus -ne 'PASS') { throw "SIDE_ASSAULT acceptance failed. Evidence was preserved at '$effectiveEvidenceDirectory'. $failure" }
[pscustomobject]@{
    status = $runStatus
    matchId = [string]$script:ObservedMatchId
    evidenceDirectory = $effectiveEvidenceDirectory
    evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
    screenshots = $script:Screenshots.Count
    runtimeEvents = $script:AllRuntimeEvents.Count
    resultHoldMilliseconds = $script:ResultHoldActualMilliseconds
    continuousVideo = $script:EvidenceVideoRelativePath
} | ConvertTo-Json -Depth 10
