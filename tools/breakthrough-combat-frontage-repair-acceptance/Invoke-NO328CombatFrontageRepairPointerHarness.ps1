[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$PlanPath = (Join-Path $PSScriptRoot 'NO328_BREAKTHROUGH_POINTER_PLAN.template.json'),

    [Parameter(Mandatory = $false)]
    [string]$EvidenceDirectory,

    [Parameter(Mandatory = $false)]
    [string]$ProcessName,

    [Parameter(Mandatory = $false)]
    [int]$TargetProcessId = 0,

    [Parameter(Mandatory = $false)]
    [switch]$ValidateOnly,

    [Parameter(Mandatory = $false)]
    [switch]$AllowExistingEvidence
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Add-NativeInputType {
    if ('StrategyDefense.Tools.BreakthroughNativeInput' -as [type]) { return }

    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

namespace StrategyDefense.Tools
{
    public static class BreakthroughNativeInput
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint type;
            public InputUnion U;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
        }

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

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        private const uint INPUT_MOUSE = 0;
        private const uint INPUT_KEYBOARD = 1;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        private const uint MOUSEEVENTF_WHEEL = 0x0800;
        private const uint KEYEVENTF_KEYUP = 0x0002;

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetCursorPos(int x, int y);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr SetActiveWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint numberOfInputs, INPUT[] inputs, int sizeOfInputStructure);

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
            uint targetProcessId;
            uint targetThread = GetWindowThreadProcessId(hWnd, out targetProcessId);
            uint currentThread = GetCurrentThreadId();
            IntPtr foregroundWindow = GetForegroundWindow();
            uint foregroundProcessId;
            uint foregroundThread = foregroundWindow == IntPtr.Zero
                ? 0
                : GetWindowThreadProcessId(foregroundWindow, out foregroundProcessId);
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

        public static void SendLeftDown() { SendMouse(MOUSEEVENTF_LEFTDOWN, 0); }
        public static void SendLeftUp() { SendMouse(MOUSEEVENTF_LEFTUP, 0); }
        public static void SendRightDown() { SendMouse(MOUSEEVENTF_RIGHTDOWN, 0); }
        public static void SendRightUp() { SendMouse(MOUSEEVENTF_RIGHTUP, 0); }

        public static void SendWheel(int delta)
        {
            SendMouse(MOUSEEVENTF_WHEEL, unchecked((uint)delta));
        }

        public static void SendVirtualKey(ushort virtualKey)
        {
            INPUT[] inputs = new INPUT[2];
            inputs[0].type = INPUT_KEYBOARD;
            inputs[0].U.ki.wVk = virtualKey;
            inputs[1].type = INPUT_KEYBOARD;
            inputs[1].U.ki.wVk = virtualKey;
            inputs[1].U.ki.dwFlags = KEYEVENTF_KEYUP;
            uint sent = SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
            if (sent != 2) throw new InvalidOperationException("SendInput keyboard injection failed.");
        }

        private static void SendMouse(uint flags, uint data)
        {
            INPUT[] inputs = new INPUT[1];
            inputs[0].type = INPUT_MOUSE;
            inputs[0].U.mi.dwFlags = flags;
            inputs[0].U.mi.mouseData = data;
            uint sent = SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
            if (sent != 1) throw new InvalidOperationException("SendInput mouse injection failed.");
        }
    }
}
'@
}

function Read-JsonFile([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Pointer plan does not exist: $Path"
    }
    return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json)
}

function Get-PropertyValue($Object, [string]$Name) {
    if ($null -eq $Object) { return $null }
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
        else {
            $current = Get-PropertyValue $current $segment
        }
    }
    return $current
}

function Test-ValueCondition($Actual, $Condition) {
    $operator = [string](Get-PropertyValue $Condition 'operator')
    if ([string]::IsNullOrWhiteSpace($operator)) { $operator = 'equals' }
    $expected = Get-PropertyValue $Condition 'value'
    switch ($operator) {
        'equals' { return [object]::Equals($Actual, $expected) -or ([string]$Actual -ceq [string]$expected) }
        'notEquals' { return -not ([object]::Equals($Actual, $expected) -or ([string]$Actual -ceq [string]$expected)) }
        'exists' { return $null -ne $Actual }
        'isNull' { return $null -eq $Actual }
        'countEquals' { return @($Actual).Count -eq [int]$expected }
        'countLessThan' { return @($Actual).Count -lt [int]$expected }
        'greaterThan' { return [double]$Actual -gt [double]$expected }
        'greaterThanOrEqual' { return [double]$Actual -ge [double]$expected }
        'lessThan' { return [double]$Actual -lt [double]$expected }
        'lessThanOrEqual' { return [double]$Actual -le [double]$expected }
        'contains' { return @($Actual) -contains $expected }
        default { throw "Unsupported condition operator: $operator" }
    }
}

function Test-SnapshotCondition($Snapshot, $Condition) {
    $source = Resolve-ValuePath $Snapshot ([string]$Condition.path)
    $where = Get-PropertyValue $Condition 'where'
    if ($null -ne $where) {
        $wherePath = [string]$where.path
        $whereValue = Get-PropertyValue $where 'equals'
        $source = @($source) | Where-Object {
            [string](Resolve-ValuePath $_ $wherePath) -ceq [string]$whereValue
        } | Select-Object -First 1
        $valuePath = [string](Get-PropertyValue $Condition 'valuePath')
        if (-not [string]::IsNullOrWhiteSpace($valuePath)) {
            $source = Resolve-ValuePath $source $valuePath
        }
    }
    # PowerShell enumerates an empty array into zero positional arguments when
    # passing it to another function. That makes `countEquals 0` look like a
    # missing argument even though the authoritative roster is correctly empty.
    # Evaluate collection cardinality here, before the function-call boundary.
    $operator = [string](Get-PropertyValue $Condition 'operator')
    if ($operator -ceq 'countEquals' -or $operator -ceq 'countLessThan') {
        $count = if ($null -eq $source) { 0 } else { @($source).Count }
        $expected = [int](Get-PropertyValue $Condition 'value')
        if ($operator -ceq 'countEquals') { return $count -eq $expected }
        return $count -lt $expected
    }
    return Test-ValueCondition $source $Condition
}

function Get-PointProperty($Plan, [string]$Name) {
    $property = $Plan.points.PSObject.Properties[$Name]
    if ($null -eq $property) { throw "Pointer plan does not define point '$Name'." }
    return $property.Value
}

function Select-SafeDeploymentPoint($Plan, [string]$PreferredName, [string]$BridgeBaseUrl) {
    $candidateNames = if ($PreferredName.StartsWith('deployMain', [StringComparison]::Ordinal)) {
        @(
            'deployMain', 'deployMainEast', 'deployMainNorthEast',
            'deployMainNorthWest', 'deployMainWest', 'deployMainSouthWest'
        )
    }
    elseif ($PreferredName.StartsWith('deployFlank', [StringComparison]::Ordinal)) {
        @('deployFlank', 'deployFlankEast', 'deployFlankNorthEast')
    }
    else { return $null }

    # Runtime occupancy requires the two squad radii plus four gameplay units.
    # The largest V1 role radius is 13, so 36 leaves a six-unit observation
    # margin while still fitting the frozen deployment zones.
    $requiredClearance = 36.0
    $deadline = (Get-Date).AddSeconds(10)
    $lastBest = $null
    do {
        try {
            $snapshot = Get-Snapshot $BridgeBaseUrl
            $aliveSquads = @($snapshot.units |
                Where-Object { [bool]$_.alive -and $null -ne $_.position2D } |
                Group-Object squadId |
                ForEach-Object { $_.Group | Select-Object -First 1 })
            $best = $null
            foreach ($candidateName in $candidateNames) {
                $candidateProperty = $Plan.points.PSObject.Properties[$candidateName]
                if ($null -eq $candidateProperty) { continue }
                $candidate = $candidateProperty.Value
                $gameplay = Get-PropertyValue $candidate 'gameplay'
                if ($null -eq $gameplay) { continue }
                $minimumDistance = [double]::PositiveInfinity
                foreach ($squad in $aliveSquads) {
                    $dx = [double]$gameplay.x - [double]$squad.position2D.x
                    $dy = [double]$gameplay.y - [double]$squad.position2D.y
                    $distance = [Math]::Sqrt($dx * $dx + $dy * $dy)
                    if ($distance -lt $minimumDistance) { $minimumDistance = $distance }
                }
                if ($null -eq $best -or $minimumDistance -gt [double]$best.minimumDistance) {
                    $best = [pscustomobject]@{
                        pointName = $candidateName
                        point = $candidate
                        minimumDistance = $minimumDistance
                        snapshotTick = [long]$snapshot.tick
                    }
                }
            }
            $lastBest = $best
            if ($null -ne $best -and [double]$best.minimumDistance -ge $requiredClearance) {
                return $best
            }
        }
        catch { $script:LastObservationError = $_.Exception.Message }
        Start-Sleep -Milliseconds 150
    } while ((Get-Date) -lt $deadline)

    $lastDistance = if ($null -eq $lastBest) { '<none>' } else { [string]$lastBest.minimumDistance }
    throw "No calibrated deployment point remained safely clear within 10 seconds. preferred=$PreferredName bestDistance=$lastDistance"
}

function Test-Plan($Plan, [switch]$ForExecution) {
    $errors = New-Object System.Collections.Generic.List[string]
    if ([string]$Plan.schemaVersion -ne '1.0.0') { $errors.Add('schemaVersion must be 1.0.0.') }
    $allowedTasks = @(
        'V1_NO328_BREAKTHROUGH_MAP_RULES_PROOF',
        'V1_NO328_TACTICAL_CHOICE_AND_READABILITY_CHECK',
        'V1_NO328_COMBAT_FRONTAGE_AND_READABILITY_REPAIR'
    )
    if ($allowedTasks -notcontains [string]$Plan.task) { $errors.Add('Unexpected task identifier.') }
    if ([string]$Plan.modeId -ne 'NO328_BREAKTHROUGH_PROTOTYPE_V0') { $errors.Add('Unexpected modeId.') }
    if ([string]$Plan.evidenceClassification -ne 'TOOL_SIMULATED_POINTER') {
        $errors.Add('evidenceClassification must be TOOL_SIMULATED_POINTER.')
    }
    if ([string]$Plan.inputContract -ne 'OS_SETCURSORPOS_SENDINPUT_ONLY') {
        $errors.Add('inputContract must be OS_SETCURSORPOS_SENDINPUT_ONLY.')
    }
    if ([string]$Plan.bridgeContract -ne 'GET_OBSERVATION_ONLY_NO_POST') {
        $errors.Add('bridgeContract must be GET_OBSERVATION_ONLY_NO_POST.')
    }
    if ([int]$Plan.requiredClient.width -ne 1280 -or [int]$Plan.requiredClient.height -ne 720) {
        $errors.Add('The evidence client contract must be 1280x720.')
    }
    $expectedIdentity = Get-PropertyValue $Plan 'expectedIdentity'
    foreach ($identityName in @('configId', 'configVersion', 'rulesBuildId', 'rulesBuildHash', 'bundleId', 'bundleHash')) {
        $identityValue = Get-PropertyValue $expectedIdentity $identityName
        if ([string]::IsNullOrWhiteSpace([string]$identityValue)) {
            $errors.Add("expectedIdentity.$identityName is required.")
        }
    }
    if ([string]::IsNullOrWhiteSpace([string](Get-PropertyValue $Plan.expectedLayout 'mapHash'))) {
        $errors.Add('expectedLayout.mapHash is required.')
    }
    if ($null -eq $Plan.points -or @($Plan.points.PSObject.Properties).Count -eq 0) {
        $errors.Add('At least one pointer point is required.')
    }
    else {
        foreach ($property in $Plan.points.PSObject.Properties) {
            $point = $property.Value
            if ($null -eq $point.x -or $null -eq $point.y) {
                if ($ForExecution) { $errors.Add("Point '$($property.Name)' has not been calibrated.") }
                continue
            }
            $x = [int]$point.x
            $y = [int]$point.y
            if ($x -lt 0 -or $x -ge [int]$Plan.requiredClient.width -or
                $y -lt 0 -or $y -ge [int]$Plan.requiredClient.height) {
                $errors.Add("Point '$($property.Name)' lies outside the 1280x720 client area.")
            }
        }
    }
    if ($null -eq $Plan.paths -or @($Plan.paths).Count -lt 3) {
        $errors.Add('The plan must contain the three required runtime paths.')
    }
    $gestureKinds = @($Plan.paths | ForEach-Object { $_.actions } | ForEach-Object { [string]$_.kind })
    foreach ($kind in @('click', 'drag', 'wheel')) {
        if ($gestureKinds -notcontains $kind) { $errors.Add("The plan must exercise '$kind'.") }
    }
    $usedPoints = @($Plan.paths | ForEach-Object { $_.actions } | ForEach-Object {
        $value = Get-PropertyValue $_ 'point'
        if ($null -ne $value) { [string]$value }
    })
    foreach ($requiredPoint in @(
        'infantryCard', 'spearmanCard', 'archerCard', 'shieldCard',
        'deployMain', 'deployFlank', 'cancelButton', 'rallyButton',
        'moreButton', 'restartButton', 'returnHomeButton', 'coreTarget')) {
        if ($usedPoints -notcontains $requiredPoint) {
            $errors.Add("The plan must use required real-pointer point '$requiredPoint'.")
        }
    }
    foreach ($forbiddenKind in @('post', 'api', 'buttonOnClick')) {
        if ($gestureKinds -contains $forbiddenKind) {
            $errors.Add("Forbidden direct-mutation action kind '$forbiddenKind' is present.")
        }
    }
    if ([string]$Plan.task -in @(
            'V1_NO328_TACTICAL_CHOICE_AND_READABILITY_CHECK',
            'V1_NO328_COMBAT_FRONTAGE_AND_READABILITY_REPAIR')) {
        $allActions = @($Plan.paths | ForEach-Object { $_.actions })
        $screenOnlyActions = @($allActions | Where-Object { [string]$_.kind -ceq 'screenOnlyClick' })
        $screenOnlyProfile = Get-PropertyValue $Plan 'screenOnlyDeploymentCheck'
        $screenOnlyPathId = [string](Get-PropertyValue $screenOnlyProfile 'pathId')
        $screenOnlyPath = @($Plan.paths | Where-Object { [string]$_.id -ceq $screenOnlyPathId }) | Select-Object -First 1
        if ($null -eq $screenOnlyPath) {
            $errors.Add('screenOnlyDeploymentCheck.pathId must name an existing path.')
        }
        else {
            $screenGroundActions = @($screenOnlyPath.actions | Where-Object {
                $pointName = [string](Get-PropertyValue $_ 'point')
                $pointName.StartsWith('deployMain', [StringComparison]::Ordinal) -or
                    $pointName.StartsWith('deployFlank', [StringComparison]::Ordinal)
            })
            if ($screenGroundActions.Count -eq 0) {
                $errors.Add('The screen-only path must contain fixed ground deployment clicks.')
            }
            foreach ($groundAction in $screenGroundActions) {
                if ([string]$groundAction.kind -cne 'screenOnlyClick') {
                    $errors.Add('Every ground deployment click in the screen-only path must be screenOnlyClick.')
                }
            }
            $firstGroundIndex = -1
            $lastGroundIndex = -1
            for ($actionIndex = 0; $actionIndex -lt @($screenOnlyPath.actions).Count; $actionIndex += 1) {
                $candidateAction = $screenOnlyPath.actions[$actionIndex]
                $candidatePoint = [string](Get-PropertyValue $candidateAction 'point')
                if ($candidatePoint.StartsWith('deployMain', [StringComparison]::Ordinal) -or
                    $candidatePoint.StartsWith('deployFlank', [StringComparison]::Ordinal)) {
                    if ($firstGroundIndex -lt 0) { $firstGroundIndex = $actionIndex }
                    $lastGroundIndex = $actionIndex
                }
            }
            if ($firstGroundIndex -ge 0 -and $lastGroundIndex -gt $firstGroundIndex) {
                for ($actionIndex = $firstGroundIndex + 1; $actionIndex -lt $lastGroundIndex; $actionIndex += 1) {
                    $betweenKind = [string]$screenOnlyPath.actions[$actionIndex].kind
                    if ($betweenKind -in @('waitSnapshot', 'waitEvent', 'drainEvents', 'saveSnapshot')) {
                        $errors.Add('The screen-only deployment sequence must use fixed coordinates and timing; observation is allowed only after its final ground click.')
                        break
                    }
                }
            }
        }
        if ($screenOnlyActions.Count -eq 0) {
            $errors.Add('The tactical-readability plan must contain screenOnlyClick actions.')
        }
        foreach ($screenOnlyAction in $screenOnlyActions) {
            if ([string](Get-PropertyValue $screenOnlyAction 'pointSelectionMode') `
                    -cne 'FIXED_VISUAL_CALIBRATION_NO_SNAPSHOT' -or
                [string](Get-PropertyValue $screenOnlyAction 'postObservation') `
                    -cne 'RUNTIME_EVENT_LOG_ONLY') {
                $errors.Add('Every screenOnlyClick must freeze fixed visual coordinates and use post-event-log observation only.')
            }
        }
        foreach ($requiredPathId in @(
            'PATH_A_MAIN_SHIELD_ARCHER',
            'PATH_B_MAIN_FEINT_FLANK',
            'PATH_C_RALLY_DIRECT_CORE')) {
            $requiredPath = @($Plan.paths | Where-Object { [string]$_.id -ceq $requiredPathId }) | Select-Object -First 1
            if ($null -eq $requiredPath) {
                $errors.Add("Missing required tactical path '$requiredPathId'.")
                continue
            }
            $hasPreparationStart = @($requiredPath.actions | Where-Object {
                [string]$_.kind -ceq 'waitSnapshot' -and
                [string]$_.condition.path -ceq 'phase' -and
                [string]$_.condition.operator -ceq 'equals' -and
                [string]$_.condition.value -ceq 'PREPARATION'
            }).Count -gt 0
            $hasNaturalResult = @($requiredPath.actions | Where-Object {
                [string]$_.kind -ceq 'waitSnapshot' -and
                [string]$_.condition.path -ceq 'phase' -and
                [string]$_.condition.operator -ceq 'equals' -and
                [string]$_.condition.value -ceq 'RESULT'
            }).Count -gt 0
            $hasResultEvent = @($requiredPath.actions | Where-Object {
                [string]$_.kind -ceq 'waitEvent' -and [string]$_.eventKind -ceq 'RESULT'
            }).Count -gt 0
            if (-not $hasPreparationStart) { $errors.Add("$requiredPathId does not assert PREPARATION before play.") }
            if (-not $hasNaturalResult -or -not $hasResultEvent) {
                $errors.Add("$requiredPathId must reach an authoritative natural RESULT and observe its event.")
            }
            $expectedFinalSnapshot = @{
                PATH_A_MAIN_SHIELD_ARCHER = 'FINAL_SNAPSHOT_A.json'
                PATH_B_MAIN_FEINT_FLANK = 'FINAL_SNAPSHOT_B.json'
                PATH_C_RALLY_DIRECT_CORE = 'FINAL_SNAPSHOT_C.json'
            }[$requiredPathId]
            $hasFinalSnapshot = @($requiredPath.actions | Where-Object {
                [string]$_.kind -ceq 'saveSnapshot' -and [string]$_.file -ceq $expectedFinalSnapshot
            }).Count -eq 1
            if (-not $hasFinalSnapshot) {
                $errors.Add("$requiredPathId must save $expectedFinalSnapshot after its natural result.")
            }
            $expectedCoreSnapshot = @{
                PATH_A_MAIN_SHIELD_ARCHER = 'CORE_ENGAGEMENT_SNAPSHOT_A.json'
                PATH_B_MAIN_FEINT_FLANK = 'CORE_ENGAGEMENT_SNAPSHOT_B.json'
                PATH_C_RALLY_DIRECT_CORE = 'CORE_ENGAGEMENT_SNAPSHOT_C.json'
            }[$requiredPathId]
            $hasCoreSnapshot = @($requiredPath.actions | Where-Object {
                [string]$_.kind -ceq 'saveSnapshot' -and [string]$_.file -ceq $expectedCoreSnapshot
            }).Count -eq 1
            if (-not $hasCoreSnapshot) {
                $errors.Add("$requiredPathId must save $expectedCoreSnapshot at first CORE_01 engagement.")
            }
        }
        $hasScreenOnlyPostSnapshot = @($allActions | Where-Object {
            [string]$_.kind -ceq 'saveSnapshot' -and [string]$_.file -ceq 'SCREEN_ONLY_POST_SNAPSHOT.json'
        }).Count -eq 1
        if (-not $hasScreenOnlyPostSnapshot) {
            $errors.Add('The screen-only deployment check must save SCREEN_ONLY_POST_SNAPSHOT.json after input.')
        }

        if ([string]$Plan.task -ceq 'V1_NO328_COMBAT_FRONTAGE_AND_READABILITY_REPAIR') {
            $pathA = @($Plan.paths | Where-Object { [string]$_.id -ceq 'PATH_A_MAIN_SHIELD_ARCHER' }) | Select-Object -First 1
            $pathB = @($Plan.paths | Where-Object { [string]$_.id -ceq 'PATH_B_MAIN_FEINT_FLANK' }) | Select-Object -First 1
            $pathC = @($Plan.paths | Where-Object { [string]$_.id -ceq 'PATH_C_RALLY_DIRECT_CORE' }) | Select-Object -First 1

            if ($null -ne $pathA) {
                $aGroundActions = @($pathA.actions | Where-Object {
                    $pointName = [string](Get-PropertyValue $_ 'point')
                    $pointName.StartsWith('deployMain', [StringComparison]::Ordinal) -or
                        $pointName.StartsWith('deployFlank', [StringComparison]::Ordinal)
                })
                $repeatIndex = -1
                for ($groundIndex = 1; $groundIndex -lt $aGroundActions.Count; $groundIndex += 1) {
                    if ([string]$aGroundActions[$groundIndex - 1].point -ceq [string]$aGroundActions[$groundIndex].point) {
                        $repeatIndex = $groundIndex
                        break
                    }
                }
                $hasLaterDifferentPoint = $false
                if ($repeatIndex -ge 1) {
                    $repeatedPoint = [string]$aGroundActions[$repeatIndex].point
                    for ($groundIndex = $repeatIndex + 1; $groundIndex -lt $aGroundActions.Count; $groundIndex += 1) {
                        if ([string]$aGroundActions[$groundIndex].point -cne $repeatedPoint) {
                            $hasLaterDifferentPoint = $true
                            break
                        }
                    }
                }
                if ($aGroundActions.Count -lt 3 -or $repeatIndex -lt 1 -or -not $hasLaterDifferentPoint) {
                    $errors.Add('Path A must contain consecutive clicks on one identical fixed deployment point to prove POSITION_BLOCKED, then continue at another highlighted point.')
                }
                $aHasBlockedObservation = @($pathA.actions | Where-Object {
                    [string]$_.kind -ceq 'waitEvent' -and [string]$_.eventKind -ceq 'COMMAND_REJECTED'
                }).Count -gt 0
                if (-not $aHasBlockedObservation) {
                    $errors.Add('Path A must observe the blocked deployment through the read-only COMMAND_REJECTED event stream after fixed pointer input.')
                }
            }

            if ($null -ne $pathB -and $null -ne $pathC) {
                $comparisonPoints = @(
                    'shieldCard', 'archerCard', 'infantryCard', 'spearmanCard',
                    'deployMain', 'deployMainEast', 'deployMainNorthWest',
                    'deployFlank', 'deployFlankEast', 'deployFlankNorthEast'
                )
                $bInputs = @($pathB.actions | Where-Object {
                    $comparisonPoints -contains [string](Get-PropertyValue $_ 'point')
                } | Select-Object -First 12 | ForEach-Object {
                    [ordered]@{
                        kind = [string]$_.kind
                        point = [string]$_.point
                        afterMilliseconds = [int](Get-PropertyValue $_ 'afterMilliseconds')
                    }
                }) | ConvertTo-Json -Depth 5 -Compress
                $cInputs = @($pathC.actions | Where-Object {
                    $comparisonPoints -contains [string](Get-PropertyValue $_ 'point')
                } | Select-Object -First 12 | ForEach-Object {
                    [ordered]@{
                        kind = [string]$_.kind
                        point = [string]$_.point
                        afterMilliseconds = [int](Get-PropertyValue $_ 'afterMilliseconds')
                    }
                }) | ConvertTo-Json -Depth 5 -Compress
                if ($bInputs -cne $cInputs) {
                    $errors.Add('Paths B and C must use the same six-squad card, coordinate, and timing sequence before C uses rally.')
                }
                $bRallyUses = @($pathB.actions | Where-Object {
                    [string]$_.kind -ceq 'waitEvent' -and [string]$_.eventKind -ceq 'RALLY_USED'
                }).Count
                $cCoreRallyUses = @($pathC.actions | Where-Object {
                    [string]$_.kind -ceq 'waitEvent' -and
                    [string]$_.eventKind -ceq 'RALLY_USED' -and
                    [string]$_.structureId -ceq 'CORE_01'
                }).Count
                if ($bRallyUses -ne 0 -or $cCoreRallyUses -ne 1) {
                    $errors.Add('The B/C comparison contract requires no rally in B and exactly one accepted CORE_01 rally in C.')
                }
            }

            foreach ($requiredPath in @($pathA, $pathB, $pathC)) {
                if ($null -eq $requiredPath) { continue }
                $pathSuffix = @{
                    PATH_A_MAIN_SHIELD_ARCHER = 'A'
                    PATH_B_MAIN_FEINT_FLANK = 'B'
                    PATH_C_RALLY_DIRECT_CORE = 'C'
                }[[string]$requiredPath.id]
                $hasTowerAliveSnapshot = @($requiredPath.actions | Where-Object {
                    [string]$_.kind -ceq 'saveSnapshot' -and [string]$_.file -ceq "TOWER_ALIVE_SNAPSHOT_$pathSuffix.json"
                }).Count -eq 1
                if (-not $hasTowerAliveSnapshot) {
                    $errors.Add("$($requiredPath.id) must save TOWER_ALIVE_SNAPSHOT_$pathSuffix.json for station and exposure analysis.")
                }

                $actions = @($requiredPath.actions)
                $resultIndex = -1
                $restartIndex = -1
                for ($actionIndex = 0; $actionIndex -lt $actions.Count; $actionIndex += 1) {
                    $candidate = $actions[$actionIndex]
                    if ($resultIndex -lt 0 -and [string]$candidate.kind -ceq 'waitSnapshot' -and
                        [string]$candidate.condition.path -ceq 'phase' -and
                        [string]$candidate.condition.value -ceq 'RESULT') {
                        $resultIndex = $actionIndex
                    }
                    if ([string](Get-PropertyValue $candidate 'point') -ceq 'restartButton') {
                        $restartIndex = $actionIndex
                        break
                    }
                }
                $hasResultHold = $false
                if ($resultIndex -ge 0 -and $restartIndex -gt $resultIndex) {
                    for ($actionIndex = $resultIndex + 1; $actionIndex -lt $restartIndex; $actionIndex += 1) {
                        if ([string]$actions[$actionIndex].kind -ceq 'sleep' -and
                            [int](Get-PropertyValue $actions[$actionIndex] 'milliseconds') -ge 3000) {
                            $hasResultHold = $true
                            break
                        }
                    }
                }
                if (-not $hasResultHold) {
                    $errors.Add("$($requiredPath.id) must hold the real result page for at least 3000 ms before restart.")
                }
            }

            foreach ($towerDestroyedPath in @($pathA, $pathB)) {
                if ($null -eq $towerDestroyedPath) { continue }
                $suffix = if ([string]$towerDestroyedPath.id -ceq 'PATH_A_MAIN_SHIELD_ARCHER') { 'A' } else { 'B' }
                $hasTowerDestroyedSnapshot = @($towerDestroyedPath.actions | Where-Object {
                    [string]$_.kind -ceq 'saveSnapshot' -and [string]$_.file -ceq "TOWER_DESTROYED_SNAPSHOT_$suffix.json"
                }).Count -eq 1
                if (-not $hasTowerDestroyedSnapshot) {
                    $errors.Add("$($towerDestroyedPath.id) must save TOWER_DESTROYED_SNAPSHOT_$suffix.json.")
                }
            }
        }
    }
    if ($ForExecution -and -not [bool]$Plan.calibrated) {
        $errors.Add('calibrated must be true before execution.')
    }
    if ($errors.Count -gt 0) { throw ($errors -join [Environment]::NewLine) }
}

function Get-TargetProcess([string]$Name, [int]$ExplicitId) {
    if ($ExplicitId -gt 0) {
        $candidate = Get-Process -Id $ExplicitId -ErrorAction Stop
        if ($candidate.MainWindowHandle -eq [IntPtr]::Zero) {
            throw "Process $ExplicitId does not expose a main window."
        }
        return $candidate
    }
    $candidates = @(Get-Process -Name $Name -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
    if ($candidates.Count -eq 0) { throw "No running Player window was found for process '$Name'." }
    if ($candidates.Count -gt 1) {
        throw "More than one '$Name' Player is running. Pass -TargetProcessId explicitly."
    }
    return $candidates[0]
}

function Get-ClientGeometry([IntPtr]$WindowHandle) {
    $rect = New-Object StrategyDefense.Tools.BreakthroughNativeInput+RECT
    if (-not [StrategyDefense.Tools.BreakthroughNativeInput]::GetClientRect($WindowHandle, [ref]$rect)) {
        throw 'GetClientRect failed.'
    }
    $origin = New-Object StrategyDefense.Tools.BreakthroughNativeInput+POINT
    $origin.X = 0
    $origin.Y = 0
    if (-not [StrategyDefense.Tools.BreakthroughNativeInput]::ClientToScreen($WindowHandle, [ref]$origin)) {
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
    if (-not [StrategyDefense.Tools.BreakthroughNativeInput]::FocusWindow($WindowHandle)) {
        Start-Sleep -Milliseconds 200
    }
    if ([StrategyDefense.Tools.BreakthroughNativeInput]::GetForegroundWindow() -ne $WindowHandle) {
        throw 'The Player could not be made the foreground window; refusing to inject input.'
    }
}

function Move-ToClientPoint($Geometry, $Point) {
    $screenX = [int]$Geometry.left + [int]$Point.x
    $screenY = [int]$Geometry.top + [int]$Point.y
    if (-not [StrategyDefense.Tools.BreakthroughNativeInput]::SetCursorPos($screenX, $screenY)) {
        throw "SetCursorPos failed for client point ($($Point.x),$($Point.y))."
    }
    # Leave the pointer stationary for more than one render frame before the
    # press. The Player can briefly spend a frame importing a presentation
    # snapshot; a 70 ms hover was occasionally too short on this workstation.
    Start-Sleep -Milliseconds 140
    return [pscustomobject]@{ clientX = [int]$Point.x; clientY = [int]$Point.y; screenX = $screenX; screenY = $screenY }
}

function Invoke-PointerClick([IntPtr]$WindowHandle, $Geometry, $Point, [string]$Button = 'left') {
    Assert-Foreground $WindowHandle
    $position = Move-ToClientPoint $Geometry $Point
    if ($Button -eq 'right') {
        [StrategyDefense.Tools.BreakthroughNativeInput]::SendRightDown()
        Start-Sleep -Milliseconds 120
        [StrategyDefense.Tools.BreakthroughNativeInput]::SendRightUp()
    }
    else {
        [StrategyDefense.Tools.BreakthroughNativeInput]::SendLeftDown()
        Start-Sleep -Milliseconds 120
        [StrategyDefense.Tools.BreakthroughNativeInput]::SendLeftUp()
    }
    return $position
}

function Invoke-PointerDrag([IntPtr]$WindowHandle, $Geometry, $From, $To, [int]$DurationMs, [int]$Steps) {
    Assert-Foreground $WindowHandle
    $start = Move-ToClientPoint $Geometry $From
    [StrategyDefense.Tools.BreakthroughNativeInput]::SendLeftDown()
    try {
        $actualSteps = [Math]::Max(2, $Steps)
        $delay = [Math]::Max(8, [int]($DurationMs / $actualSteps))
        for ($index = 1; $index -le $actualSteps; $index += 1) {
            $ratio = $index / [double]$actualSteps
            $point = [pscustomobject]@{
                x = [int][Math]::Round([double]$From.x + ([double]$To.x - [double]$From.x) * $ratio)
                y = [int][Math]::Round([double]$From.y + ([double]$To.y - [double]$From.y) * $ratio)
            }
            [void](Move-ToClientPoint $Geometry $point)
            Start-Sleep -Milliseconds $delay
        }
    }
    finally {
        [StrategyDefense.Tools.BreakthroughNativeInput]::SendLeftUp()
    }
    return [pscustomobject]@{
        from = $start
        to = [pscustomobject]@{ clientX = [int]$To.x; clientY = [int]$To.y }
        durationMs = $DurationMs
        steps = [Math]::Max(2, $Steps)
    }
}

function Invoke-PointerWheel([IntPtr]$WindowHandle, $Geometry, $Point, [int]$Delta, [int]$Notches) {
    Assert-Foreground $WindowHandle
    $position = Move-ToClientPoint $Geometry $Point
    $count = [Math]::Max(1, [Math]::Abs($Notches))
    $signedDelta = if ($Notches -lt 0) { -[Math]::Abs($Delta) } else { [Math]::Abs($Delta) }
    for ($index = 0; $index -lt $count; $index += 1) {
        [StrategyDefense.Tools.BreakthroughNativeInput]::SendWheel($signedDelta)
        Start-Sleep -Milliseconds 90
    }
    return [pscustomobject]@{ point = $position; delta = $signedDelta; notches = $count }
}

function Capture-ClientScreenshot([IntPtr]$WindowHandle, $Geometry, [string]$Path) {
    Assert-Foreground $WindowHandle
    Add-Type -AssemblyName System.Drawing
    $bitmap = [System.Drawing.Bitmap]::new(
        [int]$Geometry.width,
        [int]$Geometry.height,
        [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.CopyFromScreen(
                $Geometry.left,
                $Geometry.top,
                0,
                0,
                ([System.Drawing.Size]::new([int]$Geometry.width, [int]$Geometry.height)),
                [System.Drawing.CopyPixelOperation]::SourceCopy)
        }
        finally { $graphics.Dispose() }
        $directory = Split-Path -Parent $Path
        if (-not (Test-Path -LiteralPath $directory)) {
            [void](New-Item -ItemType Directory -Path $directory -Force)
        }
        $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    finally { $bitmap.Dispose() }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-BridgePayload([string]$BridgeBaseUrl, [string]$RelativePath) {
    $uri = $BridgeBaseUrl.TrimEnd('/') + $RelativePath
    if ($null -eq $script:ObservationClient) {
        Add-Type -AssemblyName System.Net.Http
        $handler = [System.Net.Http.HttpClientHandler]::new()
        $handler.UseProxy = $false
        $handler.Proxy = $null
        $script:ObservationClient = [System.Net.Http.HttpClient]::new($handler, $true)
        # Rendering, AVI capture and the Node fixed-step host can briefly
        # contend on this workstation. Observation is read-only, so tolerate a
        # bounded slow response instead of invalidating an otherwise live match.
        $script:ObservationClient.Timeout = [TimeSpan]::FromSeconds(15)
        $script:ObservationClient.DefaultRequestHeaders.CacheControl =
            [System.Net.Http.Headers.CacheControlHeaderValue]::new()
        $script:ObservationClient.DefaultRequestHeaders.CacheControl.NoStore = $true
    }
    $json = $script:ObservationClient.GetStringAsync($uri).GetAwaiter().GetResult()
    return ($json | ConvertFrom-Json)
}

function Get-Snapshot([string]$BridgeBaseUrl) {
    $payload = Get-BridgePayload $BridgeBaseUrl '/snapshot'
    if ($null -eq $payload -or -not [bool]$payload.ok -or $null -eq $payload.snapshot) {
        throw 'The read-only /snapshot endpoint did not return a valid snapshot.'
    }
    Sync-ObservedMatch $payload.snapshot
    return $payload.snapshot
}

function Sync-ObservedMatch($Snapshot) {
    if ($null -eq $Snapshot) { return }
    $matchId = [string](Get-PropertyValue $Snapshot 'matchId')
    if ([string]::IsNullOrWhiteSpace($matchId)) { return }
    if ([string]::IsNullOrWhiteSpace([string]$script:ObservedMatchId)) {
        $script:ObservedMatchId = $matchId
        $script:EventCursor = 0L
        $script:BufferedRuntimeEvents.Clear()
        if (-not [string]::IsNullOrWhiteSpace([string]$script:ActionLogPath)) {
            Write-EvidenceRecord 'MATCH_ATTACHED' $script:CurrentPathId $script:CurrentActionIndex `
                'Attached event cursor to authoritative match.' ([ordered]@{
                    previousMatchId = $null
                    matchId = $matchId
                    eventCursorResetTo = 0
                })
        }
        return
    }
    if ([string]$script:ObservedMatchId -ceq $matchId) { return }
    $previous = [string]$script:ObservedMatchId
    $script:ObservedMatchId = $matchId
    $script:EventCursor = 0L
    $script:BufferedRuntimeEvents.Clear()
    if (-not [string]::IsNullOrWhiteSpace([string]$script:ActionLogPath)) {
        Write-EvidenceRecord 'MATCH_CHANGED' $script:CurrentPathId $script:CurrentActionIndex `
            'Authoritative restart created a new match; event cursor reset before further polling.' ([ordered]@{
                previousMatchId = $previous
                matchId = $matchId
                eventCursorResetTo = 0
            })
    }
}

function Append-Utf8JsonLine([string]$Path, $Value) {
    $json = $Value | ConvertTo-Json -Depth 30 -Compress
    [System.IO.File]::AppendAllText($Path, $json + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
}

function Write-EvidenceRecord([string]$Kind, [string]$PathId, [int]$ActionIndex, [string]$Label, $Details) {
    $record = [ordered]@{
        recordedAt = (Get-Date).ToString('o')
        task = $script:EvidenceTask
        modeId = $script:EvidenceModeId
        evidenceClassification = 'TOOL_SIMULATED_POINTER'
        mutationChannel = 'OS_SETCURSORPOS_SENDINPUT_ONLY'
        bridgeChannel = 'GET_OBSERVATION_ONLY_NO_POST'
        pathId = $PathId
        actionIndex = $ActionIndex
        kind = $Kind
        label = $Label
        details = $Details
    }
    Append-Utf8JsonLine $script:ActionLogPath $record
}

function Wait-ForSnapshotCondition([string]$BridgeBaseUrl, $Condition, [int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $lastSnapshot = $null
    do {
        try {
            $lastSnapshot = Get-Snapshot $BridgeBaseUrl
            if (Test-SnapshotCondition $lastSnapshot $Condition) { return $lastSnapshot }
        }
        catch {
            $script:LastObservationError = $_.Exception.Message
        }
        Start-Sleep -Milliseconds 200
    } while ((Get-Date) -lt $deadline)
    $actual = if ($null -eq $lastSnapshot) { $script:LastObservationError } else {
        $resolved = Resolve-ValuePath $lastSnapshot ([string]$Condition.path)
        if ($null -eq $resolved) { '<null>' }
        elseif ($resolved -is [string] -or $resolved -is [ValueType]) { [string]$resolved }
        else { $resolved | ConvertTo-Json -Depth 20 -Compress }
    }
    throw "Snapshot wait timed out after $TimeoutSeconds seconds. path=$($Condition.path), actual=$actual"
}

function Get-MatchingBufferedEvent($Action) {
    $structureFilter = Get-PropertyValue $Action 'structureId'
    $squadFilter = Get-PropertyValue $Action 'squadId'
    for ($index = 0; $index -lt $script:BufferedRuntimeEvents.Count; $index += 1) {
        $event = $script:BufferedRuntimeEvents[$index]
        $matches = [string]$event.kind -ceq [string]$Action.eventKind
        if ($matches -and $null -ne $structureFilter) {
            $matches = [string](Get-PropertyValue $event 'structureId') -ceq [string]$structureFilter
        }
        if ($matches -and $null -ne $squadFilter) {
            $matches = [string](Get-PropertyValue $event 'squadId') -ceq [string]$squadFilter
        }
        if (-not $matches) { continue }
        $script:BufferedRuntimeEvents.RemoveAt($index)
        return $event
    }
    return $null
}

function Receive-NewRuntimeEvents([string]$BridgeBaseUrl) {
    $payload = Get-BridgePayload $BridgeBaseUrl ("/events?after=" + $script:EventCursor)
    $eventBatchValue = Get-PropertyValue $payload 'eventBatch'
    $batch = if ($null -ne $eventBatchValue) { $eventBatchValue } else { Get-PropertyValue $payload 'events' }
    if ($null -eq $batch) { throw 'The read-only /events endpoint did not return an event batch.' }
    $batchMatchId = [string](Get-PropertyValue $batch 'matchId')
    if ((-not [string]::IsNullOrWhiteSpace($batchMatchId)) -and
        (-not [string]::IsNullOrWhiteSpace([string]$script:ObservedMatchId)) -and
        ($batchMatchId -cne [string]$script:ObservedMatchId)) {
        [void](Get-Snapshot $BridgeBaseUrl)
        return 0
    }
    $received = 0
    foreach ($event in @((Get-PropertyValue $batch 'events'))) {
        Append-Utf8JsonLine $script:RuntimeEventLogPath $event
        $script:BufferedRuntimeEvents.Add($event)
        $received += 1
        $sequence = Get-PropertyValue $event 'sequence'
        if ($null -ne $sequence -and [long]$sequence -gt $script:EventCursor) {
            $script:EventCursor = [long]$sequence
        }
    }
    $latestSequence = Get-PropertyValue $batch 'latestSequence'
    if ($null -ne $latestSequence -and [long]$latestSequence -gt $script:EventCursor) {
        $script:EventCursor = [long]$latestSequence
    }
    return $received
}

function Wait-ForEvent([string]$BridgeBaseUrl, $Action, [int]$TimeoutSeconds) {
    $structureFilter = Get-PropertyValue $Action 'structureId'
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $match = Get-MatchingBufferedEvent $Action
        if ($null -ne $match) { return $match }
        try { [void](Receive-NewRuntimeEvents $BridgeBaseUrl) }
        catch { $script:LastObservationError = $_.Exception.Message }
        $match = Get-MatchingBufferedEvent $Action
        if ($null -ne $match) { return $match }
        Start-Sleep -Milliseconds 150
    } while ((Get-Date) -lt $deadline)
    throw "Event wait timed out after $TimeoutSeconds seconds: $($Action.eventKind) / $structureFilter"
}

$resolvedPlanPath = (Resolve-Path -LiteralPath $PlanPath).Path
$plan = Read-JsonFile $resolvedPlanPath
$script:EvidenceTask = [string]$plan.task
$script:EvidenceModeId = [string]$plan.modeId
Test-Plan $plan -ForExecution:$false

if ($ValidateOnly) {
    [pscustomobject]@{
        status = if ([bool]$plan.calibrated) { 'PLAN_SCHEMA_VALID_AND_CALIBRATED' } else { 'PLAN_SCHEMA_VALID_CALIBRATION_PENDING' }
        plan = $resolvedPlanPath
        task = $plan.task
        modeId = $plan.modeId
        paths = @($plan.paths).Count
        points = @($plan.points.PSObject.Properties).Count
        inputContract = $plan.inputContract
        bridgeContract = $plan.bridgeContract
    } | ConvertTo-Json -Depth 6
    exit 0
}

Test-Plan $plan -ForExecution
Add-NativeInputType
[StrategyDefense.Tools.BreakthroughNativeInput]::EnablePerMonitorDpiAwareness()

$effectiveProcessName = if (-not [string]::IsNullOrWhiteSpace($ProcessName)) { $ProcessName } else { [string]$plan.processName }
$target = Get-TargetProcess $effectiveProcessName $TargetProcessId
$windowHandle = [IntPtr]$target.MainWindowHandle
$geometry = Get-ClientGeometry $windowHandle
$tolerance = [int]$plan.requiredClient.tolerancePixels
if ([Math]::Abs($geometry.width - [int]$plan.requiredClient.width) -gt $tolerance -or
    [Math]::Abs($geometry.height - [int]$plan.requiredClient.height) -gt $tolerance) {
    throw "Player client is $($geometry.width)x$($geometry.height), expected 1280x720 (+/- $tolerance)."
}

$effectiveEvidenceDirectory = if (-not [string]::IsNullOrWhiteSpace($EvidenceDirectory)) {
    [System.IO.Path]::GetFullPath($EvidenceDirectory)
} else {
    [System.IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $resolvedPlanPath) ([string]$plan.defaultEvidenceFolder)))
}
if ((Test-Path -LiteralPath $effectiveEvidenceDirectory) -and -not $AllowExistingEvidence) {
    $existing = @(Get-ChildItem -LiteralPath $effectiveEvidenceDirectory -Force -ErrorAction SilentlyContinue)
    if ($existing.Count -gt 0) {
        throw "Evidence directory is not empty. Use a new directory or pass -AllowExistingEvidence: $effectiveEvidenceDirectory"
    }
}
[void](New-Item -ItemType Directory -Path $effectiveEvidenceDirectory -Force)

$script:ActionLogPath = Join-Path $effectiveEvidenceDirectory 'BREAKTHROUGH_POINTER_ACTIONS.jsonl'
$script:RuntimeEventLogPath = Join-Path $effectiveEvidenceDirectory 'BREAKTHROUGH_RUNTIME_EVENTS.jsonl'
$script:EventCursor = 0L
$script:ObservedMatchId = ''
$script:CurrentPathId = ''
$script:CurrentActionIndex = 0
$script:ObservationClient = $null
$script:BufferedRuntimeEvents = New-Object System.Collections.Generic.List[object]
$script:LastObservationError = ''
$runStartedAt = Get-Date
$screenshots = New-Object System.Collections.Generic.List[object]
$actionCount = 0
$gestureCounts = [ordered]@{ click = 0; drag = 0; wheel = 0; key = 0 }
$runStatus = 'RUNNING'
$failure = $null

try {
    Assert-Foreground $windowHandle
    $initialSnapshot = Get-Snapshot ([string]$plan.bridgeBaseUrl)
    if ([string]$initialSnapshot.modeId -ne [string]$plan.modeId) {
        throw "Connected runtime mode '$($initialSnapshot.modeId)' does not match '$($plan.modeId)'."
    }
    if ([string]$initialSnapshot.layoutId -ne [string]$plan.expectedLayout.layoutId) {
        throw "Connected runtime layout '$($initialSnapshot.layoutId)' does not match '$($plan.expectedLayout.layoutId)'."
    }
    foreach ($identityName in @('configId', 'configVersion', 'rulesBuildId', 'rulesBuildHash', 'bundleId', 'bundleHash')) {
        $actualIdentity = [string](Get-PropertyValue $initialSnapshot $identityName)
        $expectedIdentity = [string](Get-PropertyValue $plan.expectedIdentity $identityName)
        if ($actualIdentity -cne $expectedIdentity) {
            throw "Connected runtime $identityName '$actualIdentity' does not match '$expectedIdentity'."
        }
    }
    if ([string]$initialSnapshot.mapHash -cne [string]$plan.expectedLayout.mapHash) {
        throw "Connected runtime mapHash '$($initialSnapshot.mapHash)' does not match '$($plan.expectedLayout.mapHash)'."
    }
    $phaseElapsed = [double](Resolve-ValuePath $initialSnapshot 'phaseTimer.elapsedSeconds')
    $preparationRemaining = [double](Get-PropertyValue $initialSnapshot 'preparationRemainingSeconds')
    # The standalone Player needs several seconds to create its native window,
    # start the owned sidecar and complete the strict identity handshake.  That
    # startup time is part of the authoritative 15 s preparation clock, so an
    # "elapsed <= 2" requirement rejects a genuinely fresh process on this
    # machine.  Require PREPARATION with enough time left for the first capture
    # and real pointer click instead.
    if ([string]$initialSnapshot.phase -cne 'PREPARATION' -or $preparationRemaining -lt 5.0) {
        throw ('Formal acceptance requires a fresh PREPARATION snapshot with at least 5 seconds remaining. ' +
            "Observed phase=$($initialSnapshot.phase), elapsed=$phaseElapsed, remaining=$preparationRemaining. " +
            'Close the Player and its owned sidecar after calibration, then launch both as fresh processes before retrying.')
    }
    Write-EvidenceRecord 'RUN_STARTED' '' 0 'Attached to real Windows Player without launching or mutating through API.' ([ordered]@{
        processId = $target.Id
        processName = $target.ProcessName
        windowTitle = $target.MainWindowTitle
        client = $geometry
        initialMatchId = $initialSnapshot.matchId
        initialPhase = $initialSnapshot.phase
        mapLayoutVersion = $initialSnapshot.mapLayoutVersion
        contentHash = $initialSnapshot.contentHash
        mapHash = $initialSnapshot.mapHash
        configId = $initialSnapshot.configId
        configVersion = $initialSnapshot.configVersion
        rulesBuildId = $initialSnapshot.rulesBuildId
        rulesBuildHash = $initialSnapshot.rulesBuildHash
        bundleId = $initialSnapshot.bundleId
        bundleHash = $initialSnapshot.bundleHash
        preparationElapsedSeconds = $phaseElapsed
        preparationRemainingSeconds = $preparationRemaining
    })

    foreach ($path in @($plan.paths)) {
        $pathId = [string]$path.id
        $script:CurrentPathId = $pathId
        $script:CurrentActionIndex = 0
        Write-EvidenceRecord 'PATH_STARTED' $pathId 0 ([string]$path.description) $null
        $index = 0
        foreach ($action in @($path.actions)) {
            $index += 1
            $script:CurrentActionIndex = $index
            $actionCount += 1
            $kind = [string]$action.kind
            $label = [string]$action.label
            switch ($kind) {
                'screenOnlyClick' {
                    # Deliberately bypass Select-SafeDeploymentPoint. This action
                    # proves that a fixed, visually calibrated screen coordinate
                    # can deploy through the real Player UI without consulting a
                    # gameplay snapshot to choose or alter that coordinate.
                    $pointName = [string]$action.point
                    $point = Get-PointProperty $plan $pointName
                    $buttonValue = [string](Get-PropertyValue $action 'button')
                    $position = Invoke-PointerClick $windowHandle $geometry $point $buttonValue
                    $gestureCounts.click += 1
                    Write-EvidenceRecord 'SCREEN_ONLY_POINTER_CLICK' $pathId $index $label ([ordered]@{
                        pointName = $pointName
                        pointSelectionMode = [string](Get-PropertyValue $action 'pointSelectionMode')
                        snapshotUsedForCoordinateSelection = $false
                        postObservation = [string](Get-PropertyValue $action 'postObservation')
                        position = $position
                        button = if ([string]::IsNullOrWhiteSpace($buttonValue)) { 'left' } else { $buttonValue }
                    })
                }
                'click' {
                    $plannedPointName = [string]$action.point
                    $safeSelection = Select-SafeDeploymentPoint $plan $plannedPointName ([string]$plan.bridgeBaseUrl)
                    $actualPointName = if ($null -eq $safeSelection) { $plannedPointName } else { [string]$safeSelection.pointName }
                    $point = if ($null -eq $safeSelection) {
                        Get-PointProperty $plan $plannedPointName
                    } else { $safeSelection.point }
                    $buttonValue = [string](Get-PropertyValue $action 'button')
                    $position = Invoke-PointerClick $windowHandle $geometry $point $buttonValue
                    $gestureCounts.click += 1
                    Write-EvidenceRecord 'POINTER_CLICK' $pathId $index $label ([ordered]@{
                        plannedPointName = $plannedPointName
                        pointName = $actualPointName
                        safeSelection = if ($null -eq $safeSelection) { $null } else { [ordered]@{
                            minimumGameplayDistance = [double]$safeSelection.minimumDistance
                            snapshotTick = [long]$safeSelection.snapshotTick
                            threshold = 36.0
                        } }
                        position = $position
                        button = if ([string]::IsNullOrWhiteSpace($buttonValue)) { 'left' } else { $buttonValue }
                    })
                }
                'drag' {
                    $from = Get-PointProperty $plan ([string]$action.from)
                    $to = Get-PointProperty $plan ([string]$action.to)
                    $durationValue = Get-PropertyValue $action 'durationMs'
                    $stepsValue = Get-PropertyValue $action 'steps'
                    $durationMs = if ($null -eq $durationValue) { 700 } else { [int]$durationValue }
                    $steps = if ($null -eq $stepsValue) { 18 } else { [int]$stepsValue }
                    $details = Invoke-PointerDrag $windowHandle $geometry $from $to $durationMs $steps
                    $gestureCounts.drag += 1
                    Write-EvidenceRecord 'POINTER_DRAG' $pathId $index $label $details
                }
                'wheel' {
                    $point = Get-PointProperty $plan ([string]$action.point)
                    $deltaValue = Get-PropertyValue $action 'delta'
                    $notchesValue = Get-PropertyValue $action 'notches'
                    $delta = if ($null -eq $deltaValue) { 120 } else { [int]$deltaValue }
                    $notches = if ($null -eq $notchesValue) { 1 } else { [int]$notchesValue }
                    $details = Invoke-PointerWheel $windowHandle $geometry $point $delta $notches
                    $gestureCounts.wheel += 1
                    Write-EvidenceRecord 'POINTER_WHEEL' $pathId $index $label $details
                }
                'key' {
                    Assert-Foreground $windowHandle
                    [StrategyDefense.Tools.BreakthroughNativeInput]::SendVirtualKey([ushort]$action.virtualKey)
                    $gestureCounts.key += 1
                    Write-EvidenceRecord 'KEYBOARD_SENDINPUT' $pathId $index $label ([ordered]@{ virtualKey = [int]$action.virtualKey })
                }
                'sleep' {
                    Start-Sleep -Milliseconds ([int]$action.milliseconds)
                    Write-EvidenceRecord 'WAIT_REALTIME' $pathId $index $label ([ordered]@{ milliseconds = [int]$action.milliseconds })
                }
                'waitSnapshot' {
                    $timeoutValue = Get-PropertyValue $action 'timeoutSeconds'
                    $timeout = if ($null -eq $timeoutValue) { 15 } else { [int]$timeoutValue }
                    $snapshot = Wait-ForSnapshotCondition ([string]$plan.bridgeBaseUrl) $action.condition $timeout
                    Write-EvidenceRecord 'SNAPSHOT_CONDITION_PASS' $pathId $index $label ([ordered]@{
                        matchId = $snapshot.matchId
                        tick = $snapshot.tick
                        phase = $snapshot.phase
                        condition = $action.condition
                    })
                }
                'waitEvent' {
                    $timeoutValue = Get-PropertyValue $action 'timeoutSeconds'
                    $timeout = if ($null -eq $timeoutValue) { 30 } else { [int]$timeoutValue }
                    $event = Wait-ForEvent ([string]$plan.bridgeBaseUrl) $action $timeout
                    Write-EvidenceRecord 'RUNTIME_EVENT_OBSERVED' $pathId $index $label $event
                }
                'drainEvents' {
                    $received = Receive-NewRuntimeEvents ([string]$plan.bridgeBaseUrl)
                    Write-EvidenceRecord 'RUNTIME_EVENTS_DRAINED' $pathId $index $label ([ordered]@{
                        received = $received
                        cursor = $script:EventCursor
                        bufferedForLaterAssertions = $script:BufferedRuntimeEvents.Count
                    })
                }
                'saveSnapshot' {
                    $fileName = [System.IO.Path]::GetFileName([string]$action.file)
                    if ($fileName -ne [string]$action.file -or
                        -not $fileName.EndsWith('.json', [StringComparison]::OrdinalIgnoreCase)) {
                        throw "Snapshot file must be a simple JSON file name: $($action.file)"
                    }
                    $savedSnapshot = Get-Snapshot ([string]$plan.bridgeBaseUrl)
                    $snapshotPath = Join-Path $effectiveEvidenceDirectory $fileName
                    [System.IO.File]::WriteAllText(
                        $snapshotPath,
                        ($savedSnapshot | ConvertTo-Json -Depth 40),
                        (New-Object System.Text.UTF8Encoding($false)))
                    $snapshotHash = (Get-FileHash -LiteralPath $snapshotPath -Algorithm SHA256).Hash.ToLowerInvariant()
                    Write-EvidenceRecord 'SNAPSHOT_SAVED' $pathId $index $label ([ordered]@{
                        file = $fileName
                        sha256 = $snapshotHash
                        matchId = $savedSnapshot.matchId
                        tick = $savedSnapshot.tick
                        phase = $savedSnapshot.phase
                    })
                }
                'capture' {
                    Start-Sleep -Milliseconds 180
                    $fileName = [System.IO.Path]::GetFileName([string]$action.file)
                    if ($fileName -ne [string]$action.file -or -not $fileName.EndsWith('.png', [StringComparison]::OrdinalIgnoreCase)) {
                        throw "Capture file must be a simple PNG file name: $($action.file)"
                    }
                    $pathName = Join-Path $effectiveEvidenceDirectory $fileName
                    $hash = Capture-ClientScreenshot $windowHandle $geometry $pathName
                    $captureRecord = [pscustomobject]@{ file = $fileName; sha256 = $hash; width = $geometry.width; height = $geometry.height }
                    $screenshots.Add($captureRecord)
                    Write-EvidenceRecord 'CLIENT_SCREENSHOT' $pathId $index $label $captureRecord
                }
                'note' {
                    Write-EvidenceRecord 'NOTE' $pathId $index $label ([ordered]@{ text = [string]$action.text })
                }
                default { throw "Unsupported action kind: $kind" }
            }
            $afterValue = Get-PropertyValue $action 'afterMilliseconds'
            $afterMs = if ($null -eq $afterValue) { 120 } else { [int]$afterValue }
            if ($afterMs -gt 0) { Start-Sleep -Milliseconds $afterMs }
        }
        Write-EvidenceRecord 'PATH_COMPLETED' $pathId $index ([string]$path.description) $null
    }
    $runStatus = 'PASS'
}
catch {
    $runStatus = 'FAIL'
    $failure = $_.Exception.ToString()
    try { [void](Receive-NewRuntimeEvents ([string]$plan.bridgeBaseUrl)) } catch { }
    try {
        $failureSnapshot = Get-Snapshot ([string]$plan.bridgeBaseUrl)
        [System.IO.File]::WriteAllText(
            (Join-Path $effectiveEvidenceDirectory 'DEBUG_FAILURE_SNAPSHOT.json'),
            ($failureSnapshot | ConvertTo-Json -Depth 40),
            (New-Object System.Text.UTF8Encoding($false)))
    } catch { }
    try {
        if ($null -ne $windowHandle -and $null -ne $geometry) {
            [void](Capture-ClientScreenshot $windowHandle $geometry `
                (Join-Path $effectiveEvidenceDirectory 'DEBUG_FAILURE_SCREEN.png'))
        }
    } catch { }
    try { Write-EvidenceRecord 'RUN_FAILED' '' $actionCount $_.Exception.Message ([ordered]@{ exception = $failure }) } catch { }
    throw
}
finally {
    # PowerShell 7.5 can throw a dynamic-binder "Argument types do not match"
    # when a Process object is dereferenced inside an inline conditional in an
    # ordered hashtable. Resolve the scalar first so failure evidence is always
    # serializable, including preflight failures.
    $manifestProcessId = 0
    if ($null -ne $target) { $manifestProcessId = [int]$target.Id }
    $manifestScreenshots = [object[]]$screenshots.ToArray()
    $manifest = [ordered]@{
        task = [string]$plan.task
        modeId = [string]$plan.modeId
        evidenceClassification = 'TOOL_SIMULATED_POINTER'
        disclaimer = 'Tool-simulated real Windows pointer input. This is not USER_MANUAL_PLAYTEST.'
        inputContract = 'OS SetCursorPos + SendInput; no Button.onClick invocation; no gameplay POST/API mutation.'
        observationContract = 'Loopback bridge GET /snapshot and GET /events only.'
        startedAt = $runStartedAt.ToString('o')
        completedAt = (Get-Date).ToString('o')
        status = $runStatus
        failure = $failure
        planPath = $resolvedPlanPath
        planSha256 = (Get-FileHash -LiteralPath $resolvedPlanPath -Algorithm SHA256).Hash.ToLowerInvariant()
        processId = $manifestProcessId
        processName = $effectiveProcessName
        client = $geometry
        bridgeBaseUrl = [string]$plan.bridgeBaseUrl
        actionCount = $actionCount
        gestureCounts = $gestureCounts
        screenshots = $manifestScreenshots
        pointerActionLog = [System.IO.Path]::GetFileName($script:ActionLogPath)
        runtimeEventLog = [System.IO.Path]::GetFileName($script:RuntimeEventLogPath)
        directGameplayApiMutationUsed = $false
        directButtonOnClickUsed = $false
        screenOnlyDeploymentCheck = Get-PropertyValue $plan 'screenOnlyDeploymentCheck'
    }
    $manifestPath = Join-Path $effectiveEvidenceDirectory 'BREAKTHROUGH_POINTER_ACCEPTANCE.json'
    [System.IO.File]::WriteAllText(
        $manifestPath,
        ($manifest | ConvertTo-Json -Depth 30),
        (New-Object System.Text.UTF8Encoding($false)))
    if ($null -ne $script:ObservationClient) {
        $script:ObservationClient.Dispose()
        $script:ObservationClient = $null
    }
}

