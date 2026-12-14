[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$EvidenceDirectory,

    [Parameter(Mandatory = $false)]
    [string]$OutputRoot = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'ReviewPackages'),

    [Parameter(Mandatory = $false)]
    [string]$PackageName = ("SIDE_ASSAULT_REVIEW_" + (Get-Date).ToString('yyyyMMdd_HHmmss')),

    [Parameter(Mandatory = $false)]
    [string]$TemplatePath = (Join-Path $PSScriptRoot 'review-index.template.html'),

    [Parameter(Mandatory = $false)]
    [string]$ReportPath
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

function Read-Json([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Required JSON file is missing: $Path" }
    return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json)
}

function Read-JsonLines([string]$Path, [string]$Description) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Required JSONL file is missing: $Path" }
    $records = [System.Collections.Generic.List[object]]::new()
    $lineNumber = 0
    foreach ($line in [System.IO.File]::ReadLines($Path, [System.Text.Encoding]::UTF8)) {
        $lineNumber += 1
        if ([string]::IsNullOrWhiteSpace($line)) {
            throw "$Description contains a blank JSONL record at line $lineNumber."
        }
        try { $record = $line | ConvertFrom-Json }
        catch { throw "$Description contains invalid JSON at line $lineNumber. $($_.Exception.Message)" }
        if ($null -eq $record -or $record -is [string] -or $record -is [ValueType] -or
            $record -is [System.Array]) {
            throw "$Description line $lineNumber is not a JSON object."
        }
        $records.Add($record)
    }
    return $records.ToArray()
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
    $current = $Root
    foreach ($segment in $Path.Split('.')) {
        if ($null -eq $current) { return $null }
        $current = Get-PropertyValue $current $segment
    }
    return $current
}

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-Sha256Bytes([byte[]]$Bytes) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        return -join ($sha.ComputeHash($Bytes) | ForEach-Object { $_.ToString('x2') })
    }
    finally { $sha.Dispose() }
}

function Test-EvidenceCondition($Root, $Condition) {
    if ($null -eq $Condition) { return $false }
    $actualValue = Resolve-ValuePath $Root ([string](Get-PropertyValue $Condition 'path'))
    switch ([string](Get-PropertyValue $Condition 'operator')) {
        'equals' { return [string]$actualValue -ceq [string](Get-PropertyValue $Condition 'value') }
        'containsText' {
            return $null -ne $actualValue -and
                ([string]$actualValue).IndexOf(
                    [string](Get-PropertyValue $Condition 'value'),
                    [StringComparison]::OrdinalIgnoreCase) -ge 0
        }
        default { return $false }
    }
}

function Assert-RuntimeFormalIdentity($Document, [string]$Source) {
    foreach ($identityField in $script:RuntimeIdentityFields) {
        $expected = [string]$script:ExpectedFormalIdentity[$identityField]
        $actual = [string](Get-PropertyValue $Document $identityField)
        if ($actual -cne $expected) {
            throw "$Source identity mismatch for $identityField. expected='$expected' actual='$actual'"
        }
    }
}

function Assert-ExactMatchId($Document, [string]$Source, [string]$ExpectedMatchId) {
    $actualMatchId = [string](Get-PropertyValue $Document 'matchId')
    if ([string]::IsNullOrWhiteSpace($actualMatchId)) {
        throw "$Source is missing a nonempty matchId."
    }
    if ($actualMatchId -cne $ExpectedMatchId) {
        throw "$Source matchId mismatch. expected='$ExpectedMatchId' actual='$actualMatchId'"
    }
}

function Assert-FormalInteractionPlan($Plan) {
    $actions = @($Plan.actions)
    $declaredRequiredCaptures = @((Get-PropertyValue $Plan 'requiredCaptures') | ForEach-Object { [string]$_ })
    if ($declaredRequiredCaptures.Count -ne $script:RequiredCaptures.Count) {
        throw 'Executed plan requiredCaptures must be the exact canonical seven-file set.'
    }
    for ($captureIndex = 0; $captureIndex -lt $script:RequiredCaptures.Count; $captureIndex += 1) {
        if ($declaredRequiredCaptures[$captureIndex] -cne $script:RequiredCaptures[$captureIndex]) {
            throw 'Executed plan requiredCaptures must remain in exact canonical 01-through-07 order.'
        }
    }
    $captureActions = @($actions | Where-Object { [string]$_.kind -ceq 'capture' } |
        ForEach-Object { [string]$_.file })
    if ($captureActions.Count -ne $script:RequiredCaptures.Count) {
        throw 'Executed plan must contain exactly the seven canonical capture actions.'
    }
    for ($captureIndex = 0; $captureIndex -lt $script:RequiredCaptures.Count; $captureIndex += 1) {
        if ($captureActions[$captureIndex] -cne $script:RequiredCaptures[$captureIndex]) {
            throw 'Executed plan capture actions must remain in exact canonical 01-through-07 order.'
        }
    }
    $saveSnapshotIndices = @(for ($index = 0; $index -lt $actions.Count; $index += 1) {
        if ([string]$actions[$index].kind -ceq 'saveSnapshot') { $index }
    })
    if ($saveSnapshotIndices.Count -ne 1 -or $saveSnapshotIndices[0] -ne $actions.Count - 1 -or
        [string]$actions[$saveSnapshotIndices[0]].file -cne 'SIDE_ASSAULT_FINAL_SNAPSHOT.json') {
        throw 'Executed plan must end with exactly one canonical SIDE_ASSAULT_FINAL_SNAPSHOT.json saveSnapshot action.'
    }
    $drainEventIndices = @(for ($index = 0; $index -lt $actions.Count; $index += 1) {
        if ([string]$actions[$index].kind -ceq 'drainEvents') { $index }
    })
    if ($drainEventIndices.Count -ne 1 -or $drainEventIndices[0] -ne $saveSnapshotIndices[0] - 1) {
        throw 'Executed plan must drain runtime events immediately before its final canonical snapshot.'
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
        $indices = @(for ($index = 0; $index -lt $actions.Count; $index += 1) {
            if ([string]$actions[$index].kind -ceq 'click' -and
                [string]$actions[$index].point -ceq [string]$selectionRequirement.point) { $index }
        })
        if ($indices.Count -ne 1 -or $indices[0] + 1 -ge $actions.Count) {
            throw "Executed plan must click $($selectionRequirement.point) exactly once and immediately confirm it."
        }
        $selectionIndex = [int]$indices[0]
        $selectionIndexByPoint[[string]$selectionRequirement.point] = $selectionIndex
        $confirmation = $actions[$selectionIndex + 1]
        $condition = Get-PropertyValue $confirmation 'condition'
        if ([string]$confirmation.kind -cne 'waitSnapshot' -or $null -eq $condition -or
            [string](Get-PropertyValue $condition 'path') -cne [string]$selectionRequirement.path -or
            [string](Get-PropertyValue $condition 'operator') -cne 'equals' -or
            [string](Get-PropertyValue $condition 'value') -cne [string]$selectionRequirement.value) {
            throw "Executed plan does not immediately confirm $($selectionRequirement.path)=$($selectionRequirement.value) after $($selectionRequirement.point)."
        }
    }

    $requiredSortieSquads = @(
        'blue-shield-1', 'blue-infantry-1', 'blue-infantry-2',
        'blue-spearman-1', 'blue-archer-1', 'blue-archer-2'
    )
    $sortieClickIndices = @(for ($index = 0; $index -lt $actions.Count; $index += 1) {
        if ([string]$actions[$index].kind -ceq 'click' -and [string]$actions[$index].point -ceq 'BTN_SORTIE') { $index }
    })
    if ($sortieClickIndices.Count -ne $requiredSortieSquads.Count) {
        throw "Executed plan must contain exactly $($requiredSortieSquads.Count) BTN_SORTIE clicks."
    }
    for ($sortieIndex = 0; $sortieIndex -lt $requiredSortieSquads.Count; $sortieIndex += 1) {
        $actionIndex = [int]$sortieClickIndices[$sortieIndex]
        if ($actionIndex + 1 -ge $actions.Count) {
            throw "Executed plan BTN_SORTIE for $($requiredSortieSquads[$sortieIndex]) has no event confirmation."
        }
        $confirmation = $actions[$actionIndex + 1]
        $expectedSquadId = $requiredSortieSquads[$sortieIndex]
        $squadConditions = @((Get-PropertyValue $confirmation 'conditions') | Where-Object {
            [string](Get-PropertyValue $_ 'path') -ceq 'squadId' -and
            [string](Get-PropertyValue $_ 'operator') -ceq 'equals' -and
            [string](Get-PropertyValue $_ 'value') -ceq $expectedSquadId
        })
        if ([string]$confirmation.kind -cne 'waitEvent' -or
            [string](Get-PropertyValue $confirmation 'eventKind') -cne 'SORTIE' -or
            $squadConditions.Count -ne 1) {
            throw "Executed plan BTN_SORTIE for $expectedSquadId is not immediately confirmed by its exact SORTIE event."
        }
    }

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
            throw 'Executed plan rapid deployment selections and sorties are not in the required authoritative order.'
        }
    }
}

function Write-Json([string]$Path, $Value) {
    $json = $Value | ConvertTo-Json -Depth 50
    [System.IO.File]::WriteAllText($Path, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

function Html([AllowNull()]$Value) {
    return [System.Net.WebUtility]::HtmlEncode([string]$Value)
}

function Assert-SafeRelativePath([string]$RelativePath) {
    if ([string]::IsNullOrWhiteSpace($RelativePath)) { throw 'Empty relative package path.' }
    $normalized = $RelativePath.Replace('\', '/')
    if ($normalized.StartsWith('/') -or $normalized.StartsWith('//') -or $normalized.Contains(':') -or
        @($normalized.Split('/')) -contains '..') {
        throw "Unsafe or non-relative package path: $RelativePath"
    }
    $forbiddenSegments = @(
        '.git', 'Assets', 'ProjectSettings', 'Packages', 'Library', 'Temp', 'obj',
        'source_assets', 'sources', 'node_modules'
    )
    foreach ($segment in $normalized.Split('/')) {
        if ($forbiddenSegments -contains $segment) { throw "Project/source segment is forbidden in review package: $RelativePath" }
    }
    $extension = [System.IO.Path]::GetExtension($normalized).ToLowerInvariant()
    $allowedExtensions = @('.png', '.avi', '.json', '.jsonl', '.html', '.md', '.txt', '.pdf')
    if ($allowedExtensions -notcontains $extension) { throw "File type is not review-package allowlisted: $RelativePath" }
    return $normalized
}

function Get-ContainedPath([string]$Root, [string]$RelativePath) {
    $fullRoot = [System.IO.Path]::GetFullPath($Root).TrimEnd([System.IO.Path]::DirectorySeparatorChar) +
        [System.IO.Path]::DirectorySeparatorChar
    $candidate = [System.IO.Path]::GetFullPath((Join-Path $Root $RelativePath))
    if (-not $candidate.StartsWith($fullRoot, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Path escapes its evidence/package root: $RelativePath"
    }
    return $candidate
}

function Assert-NoReparsePoint([string]$Root, [string]$RelativePath) {
    $current = [System.IO.Path]::GetFullPath($Root).TrimEnd(
        [System.IO.Path]::DirectorySeparatorChar,
        [System.IO.Path]::AltDirectorySeparatorChar)
    $segments = if ([string]::IsNullOrWhiteSpace($RelativePath)) {
        @()
    }
    else {
        @($RelativePath.Replace('\', '/').Split('/') | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    }
    foreach ($segment in @('') + $segments) {
        if (-not [string]::IsNullOrEmpty($segment)) { $current = Join-Path $current $segment }
        $item = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
        if ($null -ne $item -and
            (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0 -or
             -not [string]::IsNullOrWhiteSpace([string]$item.LinkType))) {
            throw "Reparse points are forbidden in evidence/package paths: $current"
        }
    }
}

function Get-SafeContainedPath([string]$Root, [string]$RelativePath) {
    $safeRelative = Assert-SafeRelativePath $RelativePath
    $candidate = Get-ContainedPath $Root $safeRelative
    Assert-NoReparsePoint $Root $safeRelative
    return $candidate
}

$resolvedEvidence = (Resolve-Path -LiteralPath $EvidenceDirectory).Path
$resolvedTemplate = (Resolve-Path -LiteralPath $TemplatePath).Path
Assert-NoReparsePoint $resolvedEvidence ''
if ($PackageName -notmatch '^[A-Za-z0-9_\-]+$') {
    throw 'PackageName may contain only letters, digits, underscore, and hyphen.'
}
$resolvedOutputRoot = [System.IO.Path]::GetFullPath($OutputRoot)
$packageDirectory = Join-Path $resolvedOutputRoot $PackageName
$zipPath = Join-Path $resolvedOutputRoot ($PackageName + '.zip')
if (Test-Path -LiteralPath $packageDirectory) { throw "Package directory already exists: $packageDirectory" }
if (Test-Path -LiteralPath $zipPath) { throw "Package zip already exists: $zipPath" }

$acceptance = Read-Json (Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_ACCEPTANCE.json')
$hashManifestPath = Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_HASH_MANIFEST.json'
$hashManifestRawBytes = [System.IO.File]::ReadAllBytes($hashManifestPath)
$parsedHashManifestBytes = [long]$hashManifestRawBytes.Length
$parsedHashManifestSha256 = Get-Sha256Bytes $hashManifestRawBytes
try {
    $hashManifestText = [System.Text.UTF8Encoding]::new($false, $true).GetString($hashManifestRawBytes)
    $hashManifest = $hashManifestText | ConvertFrom-Json
}
catch { throw "Evidence hash manifest is not valid UTF-8 JSON. $($_.Exception.Message)" }
$actionManifest = Read-Json (Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_ACTION_MANIFEST.json')
$eventManifest = Read-Json (Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_EVENT_MANIFEST.json')
$executedPlan = Read-Json (Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_POINTER_PLAN.executed.json')
$executedCalibration = Read-Json (Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_POINTER_CALIBRATION.executed.json')
$health = Read-Json (Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_HEALTH.json')
$finalSnapshot = Read-Json (Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_FINAL_SNAPSHOT.json')
$actionTimelinePath = Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_POINTER_ACTIONS.jsonl'
$eventTimelinePath = Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_RUNTIME_EVENTS.jsonl'
$snapshotTimelinePath = Get-SafeContainedPath $resolvedEvidence 'SIDE_ASSAULT_SNAPSHOTS.jsonl'
$actionRecords = @(Read-JsonLines $actionTimelinePath 'Pointer action timeline')
$runtimeEvents = @(Read-JsonLines $eventTimelinePath 'Runtime event timeline')
$snapshotRecords = @(Read-JsonLines $snapshotTimelinePath 'Snapshot timeline')

if ([string]$executedPlan.schemaVersion -cne '1.0.0') { throw 'Executed plan schemaVersion is not 1.0.0.' }
foreach ($identityEntry in $script:ExpectedFormalIdentity.GetEnumerator()) {
    $identityField = [string]$identityEntry.Key
    $expectedIdentityValue = $identityEntry.Value
    foreach ($identitySource in @(
        @{ document = $executedPlan; name = 'Executed plan' },
        @{ document = (Get-PropertyValue $acceptance 'formalIdentity'); name = 'Acceptance formal identity' }
    )) {
        $actualIdentityValue = Get-PropertyValue $identitySource.document $identityField
        $matches = if ($identityField -ceq 'bundleBytes') {
            (Test-FiniteNumber $actualIdentityValue) -and
                [double]$actualIdentityValue -eq [double]$expectedIdentityValue
        }
        else { [string]$actualIdentityValue -ceq [string]$expectedIdentityValue }
        if (-not $matches) {
            throw "$($identitySource.name) identity mismatch for $identityField. expected='$expectedIdentityValue' actual='$actualIdentityValue'"
        }
    }
}
Assert-FormalInteractionPlan $executedPlan
Assert-RuntimeFormalIdentity $health 'Health'
Assert-RuntimeFormalIdentity $acceptance.identity 'Acceptance'
Assert-RuntimeFormalIdentity $finalSnapshot 'Final snapshot'
if (-not (Test-ExactBoolean (Get-PropertyValue $health 'ok') $true)) {
    throw 'Health must contain the JSON boolean ok=true.'
}

if ([string]$acceptance.modeId -cne [string]$script:ExpectedFormalIdentity.modeId) {
    throw "Acceptance modeId is not $($script:ExpectedFormalIdentity.modeId)."
}
foreach ($value in @($acceptance.evidenceClassification, $hashManifest.evidenceClassification,
    $actionManifest.evidenceClassification, $eventManifest.evidenceClassification)) {
    if ([string]$value -cne 'ARTIFICIAL_UI_DRIVEN') {
        throw 'Every package manifest must be labeled ARTIFICIAL_UI_DRIVEN.'
    }
}
if ([string]$acceptance.status -cne 'PASS') { throw "Acceptance status is '$($acceptance.status)'; only PASS evidence can be packaged." }
if ([int]$acceptance.resultHoldMilliseconds -lt 2000) { throw 'Acceptance does not prove a two-second result hold.' }
if ([string](Get-PropertyValue $executedPlan 'identityHandshake') -cne 'EXPECTED_VALUES_VALIDATED' -or
    [string](Get-PropertyValue $health 'identityHandshake') -cne 'EXPECTED_VALUES_VALIDATED' -or
    [string](Get-PropertyValue $acceptance.identity 'identityHandshake') -cne 'EXPECTED_VALUES_VALIDATED') {
    throw 'Evidence does not prove the strict EXPECTED_VALUES_VALIDATED identity handshake.'
}
if ([string]$executedPlan.inputContract -cne 'OS_SETCURSORPOS_SENDINPUT_ONLY' -or
    [string]$executedPlan.observationContract -cne 'GET_HEALTH_SNAPSHOT_EVENTS_ONLY_NO_WRITES' -or
    ([string]$executedPlan.bridgeBaseUrl).TrimEnd('/') -cne 'http://127.0.0.1:4321') {
    throw 'Executed plan violates the formal pointer-only / GET-only bridge contract.'
}
if (-not (Test-ExactBoolean (Get-PropertyValue $executedPlan.recorder 'harnessMayCreateVideo') $false) -or
    [string]$executedPlan.recorder.producer -cne 'PLAYER_RUNTIME_RECORDER' -or
    -not (Test-ExactBoolean (Get-PropertyValue $executedPlan.recorder 'requireCompletedMetadata') $true)) {
    throw 'Executed plan violates the Player-runtime-recorder evidence contract.'
}
if (-not (Test-ExactBoolean (Get-PropertyValue $acceptance 'playerLaunchedByHarness') $false) -or
    -not (Test-ExactBoolean (Get-PropertyValue $acceptance 'playerTerminatedByHarness') $false) -or
    -not (Test-ExactBoolean (Get-PropertyValue $acceptance 'preservedExistingEvidence') $true)) {
    throw 'Acceptance metadata violates the no-launch/no-termination/preserve-evidence boundary.'
}
if ([string]$acceptance.planFile -cne 'SIDE_ASSAULT_POINTER_PLAN.executed.json' -or
    [string]$acceptance.calibrationFile -cne 'SIDE_ASSAULT_POINTER_CALIBRATION.executed.json') {
    throw 'Acceptance does not point to the canonical executed plan and calibration files.'
}
if ([string]$executedCalibration.schemaVersion -cne '1.0.0' -or
    [string]$executedCalibration.modeId -cne [string]$script:ExpectedFormalIdentity.modeId -or
    -not (Test-ExactBoolean (Get-PropertyValue $executedCalibration 'calibrated') $true) -or
    [int]$executedCalibration.client.width -le 0 -or [int]$executedCalibration.client.height -le 0) {
    throw 'Executed pointer calibration is not a calibrated SIDE_ASSAULT_MODE_V1 document with positive client dimensions.'
}
foreach ($pointName in @($executedPlan.actions | Where-Object { [string]$_.kind -ceq 'click' } |
    ForEach-Object { [string]$_.point } | Select-Object -Unique)) {
    $point = Get-PropertyValue $executedCalibration.points $pointName
    if ($null -eq $point -or $null -eq (Get-PropertyValue $point 'x') -or $null -eq (Get-PropertyValue $point 'y') -or
        [int]$point.x -lt 0 -or [int]$point.x -ge [int]$executedCalibration.client.width -or
        [int]$point.y -lt 0 -or [int]$point.y -ge [int]$executedCalibration.client.height) {
        throw "Executed calibration does not contain an in-bounds point for '$pointName'."
    }
}
$expectedResult = $executedPlan.expectedResult
$expectedCoreRemainingHp = Get-PropertyValue $expectedResult 'coreRemainingHp'
if ([string]$expectedResult.winnerId -cne 'BLUE' -or
    [string]$expectedResult.reason -cne 'CORE_DESTROYED' -or
    -not (Test-FiniteNumber $expectedCoreRemainingHp) -or
    [double]$expectedCoreRemainingHp -ne 0 -or
    [string]$expectedResult.towerStatus -cne 'ACTIVE') {
    throw 'Executed plan does not require the formal BLUE core victory with an active tower.'
}
foreach ($resultSource in @(
    @{ name = 'acceptance'; winnerId = [string]$acceptance.winnerId; result = $acceptance.result },
    @{ name = 'final snapshot'; winnerId = [string]$finalSnapshot.winnerId; result = $finalSnapshot.result }
)) {
    $coreRemainingHp = Get-PropertyValue $resultSource.result 'coreRemainingHp'
    if ($resultSource.winnerId -cne 'BLUE' -or
        [string]$resultSource.result.reason -cne 'CORE_DESTROYED' -or
        -not (Test-FiniteNumber $coreRemainingHp) -or
        [Math]::Abs([double]$coreRemainingHp) -gt 0.000001 -or
        [string]$resultSource.result.towerStatus -cne 'ACTIVE') {
        throw "$($resultSource.name) does not prove BLUE / CORE_DESTROYED / coreRemainingHp=0 / towerStatus=ACTIVE."
    }
}
$finalCore = @($finalSnapshot.structures | Where-Object { [string]$_.structureId -ceq 'CORE_01' }) | Select-Object -First 1
$finalTower = @($finalSnapshot.structures | Where-Object { [string]$_.structureId -ceq 'TOWER_01' }) | Select-Object -First 1
$finalCoreHp = Get-PropertyValue $finalCore 'hp'
if ($null -eq $finalCore -or [string]$finalCore.status -cne 'DESTROYED' -or
    -not (Test-FiniteNumber $finalCoreHp) -or [Math]::Abs([double]$finalCoreHp) -gt 0.000001) {
    throw 'Final snapshot does not prove CORE_01 destroyed at zero HP.'
}
if ($null -eq $finalTower -or [string]$finalTower.status -cne 'ACTIVE') {
    throw 'Final snapshot does not prove TOWER_01 remained active at core victory.'
}

if ([int]$actionManifest.schemaVersion -ne 1 -or [int]$eventManifest.schemaVersion -ne 1 -or
    [string]$actionManifest.task -cne [string]$executedPlan.task -or
    [string]$eventManifest.task -cne [string]$executedPlan.task -or
    [string]$actionManifest.modeId -cne [string]$script:ExpectedFormalIdentity.modeId -or
    [string]$eventManifest.modeId -cne [string]$script:ExpectedFormalIdentity.modeId) {
    throw 'Action/event manifests do not match the formal task, mode, and schema.'
}
if ([string]$actionManifest.inputContract -cne
    'SetCursorPos + SendInput mouse only; no Button.onClick; no gameplay API mutation.') {
    throw 'Action manifest does not preserve the OS-pointer-only input boundary.'
}
if ([string]$actionManifest.timelineFile -cne 'SIDE_ASSAULT_POINTER_ACTIONS.jsonl' -or
    [string]$eventManifest.timelineFile -cne 'SIDE_ASSAULT_RUNTIME_EVENTS.jsonl' -or
    [string]$eventManifest.snapshotTimelineFile -cne 'SIDE_ASSAULT_SNAPSHOTS.jsonl') {
    throw 'Action/event manifests do not name the canonical timeline files.'
}
$allowedObservationEndpoints = @($eventManifest.observationContract.allowed | ForEach-Object { [string]$_ })
if ([int]$eventManifest.observationContract.writes -ne 0 -or
    [int]$eventManifest.observationContract.postRequests -ne 0 -or
    $allowedObservationEndpoints.Count -ne 3 -or
    $allowedObservationEndpoints -cnotcontains 'GET /health' -or
    $allowedObservationEndpoints -cnotcontains 'GET /snapshot' -or
    $allowedObservationEndpoints -cnotcontains 'GET /events?after=<sequence>') {
    throw 'Event manifest does not prove the exact GET-only, zero-write observation boundary.'
}

$canonicalMatchId = [string](Get-PropertyValue $acceptance 'matchId')
if ([string]::IsNullOrWhiteSpace($canonicalMatchId)) {
    throw 'Acceptance is missing a nonempty canonical matchId.'
}
foreach ($matchSource in @(
    @{ document = $acceptance; name = 'Acceptance' },
    @{ document = $health; name = 'Health' },
    @{ document = $actionManifest; name = 'Action manifest' },
    @{ document = $eventManifest; name = 'Event manifest' },
    @{ document = $hashManifest; name = 'Hash manifest' },
    @{ document = $finalSnapshot; name = 'Final snapshot' }
)) {
    Assert-ExactMatchId $matchSource.document $matchSource.name $canonicalMatchId
}

$actualActionHash = Get-Sha256 $actionTimelinePath
$actualEventHash = Get-Sha256 $eventTimelinePath
$actualSnapshotHash = Get-Sha256 $snapshotTimelinePath
$expectedActionRecordCount = @($executedPlan.actions).Count + 2
if ($actionRecords.Count -ne $expectedActionRecordCount -or
    [int]$actionManifest.recordCount -ne $actionRecords.Count -or
    ([string]$actionManifest.timelineSha256).ToLowerInvariant() -cne $actualActionHash) {
    throw 'Action manifest recordCount/timelineSha256 does not match the parsed pointer action timeline.'
}
$actualPointerClickCount = @($actionRecords | Where-Object { [string]$_.kind -ceq 'OS_POINTER_CLICK' }).Count
if ($actualPointerClickCount -le 0 -or [int]$actionManifest.pointerClickCount -ne $actualPointerClickCount) {
    throw 'Action manifest pointerClickCount does not match the parsed pointer action timeline.'
}
if ($runtimeEvents.Count -le 0 -or [int]$eventManifest.eventCount -ne $runtimeEvents.Count -or
    ([string]$eventManifest.timelineSha256).ToLowerInvariant() -cne $actualEventHash) {
    throw 'Event manifest eventCount/timelineSha256 does not match the parsed runtime event timeline.'
}
if ($snapshotRecords.Count -le 0 -or [int]$eventManifest.snapshotCount -ne $snapshotRecords.Count -or
    ([string]$eventManifest.snapshotTimelineSha256).ToLowerInvariant() -cne $actualSnapshotHash) {
    throw 'Event manifest snapshotCount/snapshotTimelineSha256 does not match the parsed snapshot timeline.'
}

$computedEventKindCounts = [ordered]@{}
foreach ($group in @($runtimeEvents | Group-Object { [string](Get-PropertyValue $_ 'kind') } | Sort-Object Name)) {
    if ([string]::IsNullOrWhiteSpace([string]$group.Name)) { throw 'Runtime event timeline contains an event without a kind.' }
    $computedEventKindCounts[[string]$group.Name] = [int]$group.Count
}
$declaredEventKindProperties = @($eventManifest.eventKindCounts.PSObject.Properties)
if ($declaredEventKindProperties.Count -ne $computedEventKindCounts.Count) {
    throw 'Event manifest eventKindCounts has missing or extra kinds.'
}
foreach ($kindEntry in $computedEventKindCounts.GetEnumerator()) {
    $declaredKindProperty = $eventManifest.eventKindCounts.PSObject.Properties[[string]$kindEntry.Key]
    if ($null -eq $declaredKindProperty -or [int]$declaredKindProperty.Value -ne [int]$kindEntry.Value) {
        throw "Event manifest count for kind '$($kindEntry.Key)' does not match the parsed runtime event timeline."
    }
}

for ($recordIndex = 0; $recordIndex -lt $actionRecords.Count; $recordIndex += 1) {
    $record = $actionRecords[$recordIndex]
    $sourceName = "Pointer action record $($recordIndex + 1)"
    Assert-ExactMatchId $record $sourceName $canonicalMatchId
    if ([string]$record.task -cne [string]$executedPlan.task -or
        [string]$record.modeId -cne [string]$script:ExpectedFormalIdentity.modeId -or
        [string]$record.evidenceClassification -cne 'ARTIFICIAL_UI_DRIVEN' -or
        [string]$record.inputChannel -cne 'WINDOWS_OS_POINTER_SETCURSORPOS_SENDINPUT' -or
        [string]$record.observationChannel -cne 'GET_ONLY_HEALTH_SNAPSHOT_EVENTS') {
        throw "$sourceName violates the formal mode or no-state-write channels."
    }
    $details = Get-PropertyValue $record 'details'
    if ($null -ne $details -and $null -ne $details.PSObject.Properties['matchId']) {
        Assert-ExactMatchId $details "$sourceName details" $canonicalMatchId
    }
    if ($recordIndex -eq 0) {
        if ([int]$record.actionIndex -ne 0 -or [string]$record.kind -cne 'RUN_STARTED') {
            throw 'Pointer action timeline must begin with RUN_STARTED at actionIndex 0.'
        }
        continue
    }
    if ($recordIndex -eq $actionRecords.Count - 1) {
        if ([int]$record.actionIndex -ne (@($executedPlan.actions).Count + 1) -or
            [string]$record.kind -cne 'RUN_COMPLETED') {
            throw 'Pointer action timeline must end with RUN_COMPLETED after every planned action.'
        }
        continue
    }

    $plannedAction = @($executedPlan.actions)[$recordIndex - 1]
    $expectedRecordKinds = @{
        click = 'OS_POINTER_CLICK'
        capture = 'CLIENT_SCREENSHOT'
        waitSnapshot = 'SNAPSHOT_CONDITION_PASS'
        waitEvent = 'RUNTIME_EVENT_OBSERVED'
        waitResult = 'AUTHORITATIVE_RESULT_OBSERVED'
        holdResult = 'RESULT_HELD'
        waitRecorderStarted = 'RUNTIME_RECORDER_STARTED'
        finalizeRecorder = 'RUNTIME_RECORDER_FINALIZED'
        saveSnapshot = 'SNAPSHOT_SAVED'
        drainEvents = 'RUNTIME_EVENTS_DRAINED'
        sleep = 'REALTIME_WAIT'
        note = 'NOTE'
    }
    $expectedRecordKind = [string]$expectedRecordKinds[[string]$plannedAction.kind]
    if ([string]::IsNullOrWhiteSpace($expectedRecordKind) -or
        [int]$record.actionIndex -ne $recordIndex -or [string]$record.kind -cne $expectedRecordKind) {
        throw "$sourceName does not correspond to executed plan action $recordIndex ($($plannedAction.kind))."
    }
    if ([string]$plannedAction.kind -ceq 'click') {
        if ([string](Get-PropertyValue $details 'pointName') -cne [string]$plannedAction.point) {
            throw "$sourceName clicked a different calibration point than the executed plan."
        }
        if (-not (Test-ExactBoolean (Get-PropertyValue $details 'stateWriteApiUsed') $false)) {
            throw "$sourceName must prove stateWriteApiUsed is the JSON boolean false."
        }
    }
    if ([string]$plannedAction.kind -ceq 'waitSnapshot') {
        $plannedCondition = Get-PropertyValue $plannedAction 'condition'
        $recordedCondition = Get-PropertyValue $details 'condition'
        if ($null -eq $plannedCondition -or $null -eq $recordedCondition -or
            [string](Get-PropertyValue $recordedCondition 'path') -cne
                [string](Get-PropertyValue $plannedCondition 'path') -or
            [string](Get-PropertyValue $recordedCondition 'operator') -cne
                [string](Get-PropertyValue $plannedCondition 'operator') -or
            [string](Get-PropertyValue $recordedCondition 'value') -cne
                [string](Get-PropertyValue $plannedCondition 'value')) {
            throw "$sourceName does not record the exact executed-plan snapshot condition."
        }
        Assert-ExactMatchId $details "$sourceName details" $canonicalMatchId
        $observedTick = Get-PropertyValue $details 'tick'
        if ($null -eq $observedTick) { throw "$sourceName is missing its authoritative snapshot tick." }
        $matchingSnapshots = @($snapshotRecords | Where-Object {
            $candidateSnapshot = Get-PropertyValue $_ 'snapshot'
            [string](Get-PropertyValue $_ 'reason') -ceq 'waitSnapshot' -and
                $null -ne $candidateSnapshot -and
                [string](Get-PropertyValue $candidateSnapshot 'matchId') -ceq $canonicalMatchId -and
                [string](Get-PropertyValue $candidateSnapshot 'tick') -ceq [string]$observedTick -and
                (Test-EvidenceCondition $candidateSnapshot $plannedCondition)
        })
        if ($matchingSnapshots.Count -eq 0) {
            throw "$sourceName is not backed by a same-match, same-tick snapshot that satisfies the executed-plan condition."
        }
    }
    if ([string]$plannedAction.kind -ceq 'waitEvent') {
        $actualEventKind = [string](Get-PropertyValue $details 'kind')
        if ([string]::IsNullOrWhiteSpace($actualEventKind)) { $actualEventKind = [string](Get-PropertyValue $details 'type') }
        $expectedEventKinds = if ($null -ne (Get-PropertyValue $plannedAction 'eventKinds')) {
            @($plannedAction.eventKinds | ForEach-Object { [string]$_ })
        } else { @([string]$plannedAction.eventKind) }
        if ($expectedEventKinds -cnotcontains $actualEventKind) {
            throw "$sourceName observed event '$actualEventKind' instead of the executed plan event kind."
        }
        foreach ($condition in @((Get-PropertyValue $plannedAction 'conditions'))) {
            $actualValue = Resolve-ValuePath $details ([string]$condition.path)
            $conditionPasses = switch ([string]$condition.operator) {
                'equals' { [string]$actualValue -ceq [string]$condition.value; break }
                'containsText' {
                    $null -ne $actualValue -and
                        ([string]$actualValue).IndexOf([string]$condition.value, [StringComparison]::OrdinalIgnoreCase) -ge 0
                    break
                }
                default { $false }
            }
            if (-not $conditionPasses) {
                throw "$sourceName does not satisfy executed plan event condition '$($condition.path)'."
            }
        }
        $observedSequence = Get-PropertyValue $details 'sequence'
        $matchingTimelineEvents = @($runtimeEvents | Where-Object {
            $null -ne $observedSequence -and [long](Get-PropertyValue $_ 'sequence') -eq [long]$observedSequence
        })
        if ($null -eq $observedSequence -or $matchingTimelineEvents.Count -ne 1) {
            throw "$sourceName is not backed by exactly one runtime event timeline record."
        }
        $timelineEvent = $matchingTimelineEvents[0]
        $timelineEventKind = [string](Get-PropertyValue $timelineEvent 'kind')
        if ([string]::IsNullOrWhiteSpace($timelineEventKind)) {
            $timelineEventKind = [string](Get-PropertyValue $timelineEvent 'type')
        }
        if ($expectedEventKinds -cnotcontains $timelineEventKind) {
            throw "$sourceName timeline event has kind '$timelineEventKind' instead of the executed-plan event kind."
        }
        foreach ($condition in @((Get-PropertyValue $plannedAction 'conditions'))) {
            if (-not (Test-EvidenceCondition $timelineEvent $condition)) {
                throw "$sourceName timeline event does not satisfy executed plan condition '$($condition.path)'."
            }
        }
    }
}

$expectedEventSequence = 1L
for ($eventIndex = 0; $eventIndex -lt $runtimeEvents.Count; $eventIndex += 1) {
    $runtimeEvent = $runtimeEvents[$eventIndex]
    Assert-ExactMatchId $runtimeEvent "Runtime event record $($eventIndex + 1)" $canonicalMatchId
    $sequenceValue = Get-PropertyValue $runtimeEvent 'sequence'
    if ($null -eq $sequenceValue -or [long]$sequenceValue -ne $expectedEventSequence) {
        throw "Runtime event record $($eventIndex + 1) is noncontiguous. expected sequence=$expectedEventSequence actual='$sequenceValue'"
    }
    $expectedEventSequence += 1L
}
$maximumEventSequence = $expectedEventSequence - 1L
if ([long]$eventManifest.finalCursor -ne $maximumEventSequence -or
    [long]$runtimeEvents.Count -ne $maximumEventSequence) {
    throw 'Event manifest finalCursor and eventCount must exactly cover contiguous sequences 1..N.'
}

for ($snapshotIndex = 0; $snapshotIndex -lt $snapshotRecords.Count; $snapshotIndex += 1) {
    $snapshotRecord = $snapshotRecords[$snapshotIndex]
    $sourceName = "Snapshot timeline record $($snapshotIndex + 1)"
    Assert-ExactMatchId $snapshotRecord $sourceName $canonicalMatchId
    $innerSnapshot = Get-PropertyValue $snapshotRecord 'snapshot'
    if ($null -eq $innerSnapshot -or $innerSnapshot -is [string] -or $innerSnapshot -is [ValueType] -or
        $innerSnapshot -is [System.Array]) {
        throw "$sourceName does not contain a snapshot object."
    }
    Assert-ExactMatchId $innerSnapshot "$sourceName snapshot" $canonicalMatchId
    Assert-RuntimeFormalIdentity $innerSnapshot "$sourceName snapshot"
    $nestedEvents = Get-PropertyValue $innerSnapshot 'events'
    if ($null -eq $nestedEvents) { throw "$sourceName snapshot is missing its runtime events array." }
    $nestedEventIndex = 0
    foreach ($nestedEvent in @($nestedEvents)) {
        $nestedEventIndex += 1
        if ($null -eq $nestedEvent -or $nestedEvent -is [string] -or $nestedEvent -is [ValueType] -or
            $nestedEvent -is [System.Array]) {
            throw "$sourceName snapshot contains an invalid nested event at index $nestedEventIndex."
        }
        Assert-ExactMatchId $nestedEvent "$sourceName snapshot event $nestedEventIndex" $canonicalMatchId
    }
}

if ($null -eq $acceptance.runtimeRecorder -or
    [string]$acceptance.runtimeRecorder.producer -cne 'PLAYER_RUNTIME_RECORDER' -or
    -not (Test-ExactBoolean (Get-PropertyValue $acceptance.runtimeRecorder 'harnessCreatedVideo') $false) -or
    -not (Test-ExactBoolean (Get-PropertyValue $acceptance.runtimeRecorder 'observedBeforeResult') $true) -or
    -not (Test-ExactBoolean (Get-PropertyValue $acceptance.runtimeRecorder 'updatedThroughMinimumResultHold') $true) -or
    [long]$acceptance.runtimeRecorder.bytes -le 0 -or
    [string]$acceptance.runtimeRecorder.sha256 -cnotmatch '^[0-9a-fA-F]{64}$') {
    throw 'Acceptance does not prove a complete Player runtime recorder AVI spanning the authoritative result hold.'
}
$completedRecorderMetadata = @($acceptance.runtimeRecorder.metadata | Where-Object {
    (Test-ExactBoolean (Get-PropertyValue $_ 'videoMatches') $true) -and
        (Test-ExactBoolean (Get-PropertyValue $_ 'continuousVideoCompleted') $true) -and
        [int]$_.continuousVideoFrames -gt 0
})
if ($completedRecorderMetadata.Count -eq 0) {
    throw 'Acceptance has no runtime metrics JSON proving a completed, non-empty continuous AVI.'
}

$requiredCaptures = $script:RequiredCaptures
if ([int]$hashManifest.schemaVersion -ne 1 -or [string]$hashManifest.algorithm -cne 'SHA-256') {
    throw 'Evidence hash manifest must use schemaVersion=1 and algorithm=SHA-256.'
}
$hashByPath = [System.Collections.Generic.Dictionary[string, object]]::new([StringComparer]::Ordinal)
foreach ($entry in @($hashManifest.files)) {
    $relative = Assert-SafeRelativePath ([string]$entry.path)
    if ($relative -ceq 'SIDE_ASSAULT_HASH_MANIFEST.json') {
        throw 'Evidence hash manifest must not recursively list itself.'
    }
    if ($hashByPath.ContainsKey($relative)) { throw "Duplicate hash-manifest path: $relative" }
    if ([string]$entry.sha256 -cnotmatch '^[0-9a-fA-F]{64}$' -or
        $null -eq (Get-PropertyValue $entry 'bytes') -or [long]$entry.bytes -lt 0) {
        throw "Invalid hash-manifest digest or byte count: $relative"
    }
    $hashByPath.Add($relative, $entry)
}
foreach ($capture in $requiredCaptures) {
    if (-not $hashByPath.ContainsKey($capture)) { throw "Required screenshot is absent from hash manifest: $capture" }
}
foreach ($requiredMetadata in @(
    'SIDE_ASSAULT_POINTER_PLAN.executed.json',
    'SIDE_ASSAULT_POINTER_CALIBRATION.executed.json',
    'SIDE_ASSAULT_HEALTH.json',
    'SIDE_ASSAULT_FINAL_SNAPSHOT.json',
    'SIDE_ASSAULT_ACCEPTANCE.json',
    'SIDE_ASSAULT_ACTION_MANIFEST.json',
    'SIDE_ASSAULT_EVENT_MANIFEST.json',
    'SIDE_ASSAULT_POINTER_ACTIONS.jsonl',
    'SIDE_ASSAULT_RUNTIME_EVENTS.jsonl',
    'SIDE_ASSAULT_SNAPSHOTS.jsonl'
)) {
    if (-not $hashByPath.ContainsKey($requiredMetadata)) {
        throw "Required formal evidence is absent from hash manifest: $requiredMetadata"
    }
}
foreach ($timeline in @(
    @{ path = 'SIDE_ASSAULT_POINTER_ACTIONS.jsonl'; sha256 = $actualActionHash },
    @{ path = 'SIDE_ASSAULT_RUNTIME_EVENTS.jsonl'; sha256 = $actualEventHash },
    @{ path = 'SIDE_ASSAULT_SNAPSHOTS.jsonl'; sha256 = $actualSnapshotHash }
)) {
    if (([string]$hashByPath[[string]$timeline.path].sha256).ToLowerInvariant() -cne [string]$timeline.sha256) {
        throw "Timeline hash does not match the evidence hash manifest: $($timeline.path)"
    }
}
$videoRelative = Assert-SafeRelativePath ([string]$acceptance.runtimeRecorder.file)
if (-not $videoRelative.EndsWith('.avi', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Runtime recorder evidence is not an AVI path.'
}
if (-not $hashByPath.ContainsKey($videoRelative)) { throw 'Runtime AVI is absent from hash manifest.' }
$videoManifestEntry = $hashByPath[$videoRelative]
if ([long]$videoManifestEntry.bytes -ne [long]$acceptance.runtimeRecorder.bytes -or
    ([string]$videoManifestEntry.sha256).ToLowerInvariant() -cne
        ([string]$acceptance.runtimeRecorder.sha256).ToLowerInvariant()) {
    throw 'Runtime recorder AVI size/hash does not match the evidence hash manifest.'
}
foreach ($metadataRecord in $completedRecorderMetadata) {
    $metadataRelative = Assert-SafeRelativePath ([string]$metadataRecord.file)
    if (-not $hashByPath.ContainsKey($metadataRelative)) {
        throw "Completed recorder metadata is absent from hash manifest: $metadataRelative"
    }
    $metadataManifestEntry = $hashByPath[$metadataRelative]
    if ([long]$metadataManifestEntry.bytes -ne [long]$metadataRecord.bytes -or
        ([string]$metadataManifestEntry.sha256).ToLowerInvariant() -cne
            ([string]$metadataRecord.sha256).ToLowerInvariant()) {
        throw "Recorder metadata size/hash does not match the evidence hash manifest: $metadataRelative"
    }
    $metadataSource = Get-SafeContainedPath $resolvedEvidence $metadataRelative
    $metadataDocument = Read-Json $metadataSource
    if (-not (Test-ExactBoolean (Get-PropertyValue $metadataDocument 'continuousVideoCompleted') $true) -or
        [int]$metadataDocument.continuousVideoFrames -le 0 -or
        [System.IO.Path]::GetFileName([string]$metadataDocument.continuousVideo) -cne
            [System.IO.Path]::GetFileName($videoRelative)) {
        throw "Recorder metadata does not prove the packaged AVI is complete: $metadataRelative"
    }
}

[void](New-Item -ItemType Directory -Path $packageDirectory -Force)
$packageEvidenceDirectory = Join-Path $packageDirectory 'Evidence'
[void](New-Item -ItemType Directory -Path $packageEvidenceDirectory -Force)

foreach ($entry in @($hashManifest.files)) {
    $relative = Assert-SafeRelativePath ([string]$entry.path)
    $source = Get-SafeContainedPath $resolvedEvidence $relative
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Hashed evidence file is missing: $relative" }
    $actualBytes = [long](Get-Item -LiteralPath $source).Length
    if ($actualBytes -ne [long]$entry.bytes) {
        throw "Evidence byte-count mismatch: $relative"
    }
    $actualHash = Get-Sha256 $source
    if ($actualHash -cne ([string]$entry.sha256).ToLowerInvariant()) {
        throw "Evidence hash mismatch: $relative"
    }
    $destination = Get-SafeContainedPath $packageEvidenceDirectory $relative
    $parent = Split-Path -Parent $destination
    if (-not (Test-Path -LiteralPath $parent)) { [void](New-Item -ItemType Directory -Path $parent -Force) }
    Assert-NoReparsePoint $packageEvidenceDirectory $relative
    Copy-Item -LiteralPath $source -Destination $destination
    $destinationBytes = [long](Get-Item -LiteralPath $destination).Length
    $destinationHash = Get-Sha256 $destination
    if ($destinationBytes -ne [long]$entry.bytes -or
        $destinationHash -cne ([string]$entry.sha256).ToLowerInvariant()) {
        throw "Copied evidence does not match the parsed hash manifest: $relative"
    }
}

# The hash manifest intentionally excludes its own recursive hash. Write the
# exact bytes that were parsed above, then verify the packaged copy so a source
# mutation cannot swap the manifest between validation and packaging.
$packagedHashManifestPath = Get-SafeContainedPath $packageEvidenceDirectory 'SIDE_ASSAULT_HASH_MANIFEST.json'
[System.IO.File]::WriteAllBytes($packagedHashManifestPath, $hashManifestRawBytes)
if ([long](Get-Item -LiteralPath $packagedHashManifestPath).Length -ne $parsedHashManifestBytes -or
    (Get-Sha256 $packagedHashManifestPath) -cne $parsedHashManifestSha256) {
    throw 'Packaged hash manifest does not match the exact manifest bytes that were parsed.'
}

$reportPackageRelative = $null
if (-not [string]::IsNullOrWhiteSpace($ReportPath)) {
    $resolvedReport = (Resolve-Path -LiteralPath $ReportPath).Path
    $reportName = [System.IO.Path]::GetFileName($resolvedReport)
    [void](Assert-SafeRelativePath $reportName)
    $reportDirectory = Join-Path $packageDirectory 'Report'
    [void](New-Item -ItemType Directory -Path $reportDirectory -Force)
    Copy-Item -LiteralPath $resolvedReport -Destination (Join-Path $reportDirectory $reportName)
    $reportPackageRelative = 'Report/' + $reportName
}

$cards = [System.Collections.Generic.List[string]]::new()
foreach ($capture in $requiredCaptures) {
    $relative = 'Evidence/' + $capture
    $caption = [System.IO.Path]::GetFileNameWithoutExtension($capture)
    $cards.Add(('<figure><a href="{0}"><img src="{0}" alt="{1}"></a><figcaption>{1}</figcaption></figure>' -f
        (Html $relative), (Html $caption)))
}
$links = [System.Collections.Generic.List[string]]::new()
$links.Add(('<li><a href="{0}">Player 运行时连续 AVI（同局）</a></li>' -f (Html ('Evidence/' + $videoRelative))))
foreach ($metadataRecord in $completedRecorderMetadata) {
    $metadataRelative = Assert-SafeRelativePath ([string]$metadataRecord.file)
    $links.Add(('<li><a href="{0}">Player 运行时录像指标：{1}</a></li>' -f
        (Html ('Evidence/' + $metadataRelative)), (Html ([System.IO.Path]::GetFileName($metadataRelative)))))
}
foreach ($name in @(
    'SIDE_ASSAULT_ACCEPTANCE.json',
    'SIDE_ASSAULT_POINTER_PLAN.executed.json',
    'SIDE_ASSAULT_POINTER_CALIBRATION.executed.json',
    'SIDE_ASSAULT_HEALTH.json',
    'SIDE_ASSAULT_ACTION_MANIFEST.json',
    'SIDE_ASSAULT_EVENT_MANIFEST.json',
    'SIDE_ASSAULT_HASH_MANIFEST.json',
    'SIDE_ASSAULT_POINTER_ACTIONS.jsonl',
    'SIDE_ASSAULT_RUNTIME_EVENTS.jsonl',
    'SIDE_ASSAULT_SNAPSHOTS.jsonl',
    'SIDE_ASSAULT_FINAL_SNAPSHOT.json'
)) {
    $links.Add(('<li><a href="{0}">{1}</a></li>' -f (Html ('Evidence/' + $name)), (Html $name)))
}
if ($null -ne $reportPackageRelative) {
    $links.Add(('<li><a href="{0}">验收报告</a></li>' -f (Html $reportPackageRelative)))
}

$template = Get-Content -LiteralPath $resolvedTemplate -Raw -Encoding UTF8
$title = 'SIDE_ASSAULT_MODE_V1 Windows 验收审阅包'
$statusHtml = Html ([string]$acceptance.status)
$generatedHtml = Html ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz'))
$html = $template.Replace('{{TITLE}}', (Html $title))
$html = $html.Replace('{{CLASSIFICATION}}', 'ARTIFICIAL_UI_DRIVEN')
$html = $html.Replace('{{STATUS}}', $statusHtml)
$html = $html.Replace('{{GENERATED_AT}}', $generatedHtml)
$html = $html.Replace('{{MEDIA_CARDS}}', ($cards -join [Environment]::NewLine))
$html = $html.Replace('{{EVIDENCE_LINKS}}', ($links -join [Environment]::NewLine))
if ($html -match '\{\{[A-Z_]+\}\}') { throw 'Review HTML template contains an unresolved placeholder.' }
$indexPath = Join-Path $packageDirectory 'ReviewIndex.html'
[System.IO.File]::WriteAllText($indexPath, $html, [System.Text.UTF8Encoding]::new($false))

foreach ($match in [regex]::Matches($html, '(?:href|src)="([^"]+)"')) {
    $link = [System.Net.WebUtility]::HtmlDecode($match.Groups[1].Value)
    $safeLink = Assert-SafeRelativePath $link
    $target = Get-SafeContainedPath $packageDirectory $safeLink
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "ReviewIndex has a broken relative link: $link" }
}

$packageEntries = [System.Collections.Generic.List[object]]::new()
foreach ($file in @(Get-ChildItem -LiteralPath $packageDirectory -File -Recurse | Sort-Object FullName)) {
    if ($file.Name -ceq 'REVIEW_PACKAGE_MANIFEST.json') { continue }
    $relative = [System.IO.Path]::GetRelativePath($packageDirectory, $file.FullName).Replace('\', '/')
    [void](Assert-SafeRelativePath $relative)
    $packageEntries.Add([ordered]@{
        path = $relative
        bytes = [long]$file.Length
        sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    })
}
Write-Json (Join-Path $packageDirectory 'REVIEW_PACKAGE_MANIFEST.json') ([ordered]@{
    schemaVersion = 1
    packageName = $PackageName
    modeId = 'SIDE_ASSAULT_MODE_V1'
    matchId = $canonicalMatchId
    formalIdentity = $script:ExpectedFormalIdentity
    evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
    acceptanceStatus = [string]$acceptance.status
    generatedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
    linksAreRelative = $true
    includesProjectOrAssets = $false
    sourceEvidenceHashManifest = 'Evidence/SIDE_ASSAULT_HASH_MANIFEST.json'
    files = @($packageEntries)
})

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $packageDirectory,
    $zipPath,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false)

[pscustomobject]@{
    status = 'PACKAGED'
    matchId = $canonicalMatchId
    packageDirectory = $packageDirectory
    zip = $zipPath
    zipBytes = [long](Get-Item -LiteralPath $zipPath).Length
    zipSha256 = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    reviewIndex = (Join-Path $packageDirectory 'ReviewIndex.html')
    evidenceClassification = 'ARTIFICIAL_UI_DRIVEN'
    linksAreRelative = $true
    includesProjectOrAssets = $false
} | ConvertTo-Json -Depth 10
