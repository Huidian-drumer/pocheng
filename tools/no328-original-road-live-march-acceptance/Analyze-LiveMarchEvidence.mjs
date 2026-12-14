#!/usr/bin/env node

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const args = parseArgs(process.argv.slice(2));
const planPath = resolve(args.plan ?? join(import.meta.dirname, 'LIVE_MARCH_POINTER_PLAN.template.json'));
const contractPath = resolve(args.contract ?? join(import.meta.dirname, '..', '..', 'config', 'maps', 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json'));
const identityManifestPath = resolve(args['identity-manifest'] ?? join(import.meta.dirname, '..', '..', 'dist-road-live-march-bridge', 'no328-original-road-live-march-identity.json'));
const plan = readJson(planPath);
const contract = readJson(contractPath);
const identityManifest = readJson(identityManifestPath);
const staticIssues = validatePlanAndContract(plan, contract, identityManifest);
if (staticIssues.length > 0) fail(`PLAN_OR_CONTRACT_INVALID\n${staticIssues.join('\n')}`);

if (args['validate-plan']) {
  process.stdout.write('PLAN_AND_CONTRACT_VALID\n');
  process.stdout.write(`contract=${contract.contractId} version=${contract.contractVersion} routes=${contract.routes.length} bridgePort=${identityManifest.defaultPort}\n`);
  process.exit(0);
}

if (!args.evidence) fail('Usage: Analyze-LiveMarchEvidence.mjs --evidence <directory> [--plan <json>] [--contract <json>]');
const evidenceDir = resolve(args.evidence);
const inputManifest = requireJson(join(evidenceDir, 'LIVE_MARCH_INPUT_MANIFEST.json'));
const evidenceManifest = requireJson(join(evidenceDir, 'LIVE_MARCH_EVIDENCE_MANIFEST.json'));
const actionRecords = readJsonLines(join(evidenceDir, 'LIVE_MARCH_POINTER_ACTIONS.jsonl'));
const eventWrappers = readJsonLines(join(evidenceDir, 'LIVE_MARCH_EVENTS.jsonl'));
const traceRecords = readJsonLines(join(evidenceDir, 'LIVE_MARCH_ROUTE_TRACE.jsonl'));
const snapshotWrappers = readJsonLines(join(evidenceDir, 'LIVE_MARCH_SNAPSHOTS.jsonl'));
const visualDiagnosticsPath = join(evidenceDir, 'Diagnostics', 'NO328_ORIGINAL_ROAD_LIVE_MARCH_VISUAL_DIAGNOSTICS.json');
const visualDiagnostics = existsSync(visualDiagnosticsPath) ? readJson(visualDiagnosticsPath) : null;
const events = eventWrappers.map((record) => {
  const event = record.event ?? record;
  return event ? { ...event, _evidenceCaseId: record.caseId ?? event._evidenceCaseId ?? '' } : null;
}).filter(Boolean);
const snapshots = snapshotWrappers.map((record) => ({ ...record, snapshot: record.snapshot ?? record })).filter((record) => record.snapshot);

const report = analyze({ plan, contract, evidenceDir, inputManifest, evidenceManifest, actionRecords, events, traceRecords, snapshots, visualDiagnostics });
const outputJson = join(evidenceDir, 'LIVE_MARCH_ANALYSIS.json');
const outputText = join(evidenceDir, 'LIVE_MARCH_ANALYSIS.txt');
writeFileSync(outputJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
writeFileSync(outputText, renderText(report), 'utf8');
process.stdout.write(`${report.overallStatus}\n${outputJson}\n${outputText}\n`);
if (report.overallStatus === 'FAIL') process.exitCode = 2;

function analyze(input) {
  const issues = [];
  const warnings = [];
  if (input.evidenceManifest.status !== 'PASS') issues.push(`Evidence harness status is ${input.evidenceManifest.status ?? 'MISSING'}, not PASS.`);
  if (input.inputManifest.status !== 'PASS') issues.push(`Input manifest status is ${input.inputManifest.status ?? 'MISSING'}, not PASS.`);
  const inputEvidence = analyzeInput(input.inputManifest, input.actionRecords, issues);
  const identityStatus = analyzeIdentity(input.plan.expectedIdentity, input.evidenceManifest.identity, issues);
  const routes = Object.fromEntries(input.plan.routeMappings.map((mapping) => [mapping.playerRouteId, analyzeRoute(mapping, input, issues, warnings)]));
  const exit = analyzeExitOccupancy(input, issues, warnings);
  const multi = analyzeMultiSquad(input, issues, warnings);
  const bridge = analyzeBridgeMembers(input, issues, warnings);
  const video = analyzeVideo(input.evidenceManifest, input.evidenceDir, issues);
  const forbidden = analyzeForbiddenSystems(input.events, issues);
  const requiredImages = input.plan.requiredCaptures.map((file) => ({ file, exists: existsSync(join(input.evidenceDir, file)) }));
  const requiredImagesStatus = requiredImages.every((item) => item.exists) ? 'PASS' : 'FAIL';
  if (requiredImagesStatus === 'FAIL') issues.push('One or more required images are missing.');

  const criticalStatuses = [inputEvidence.status, identityStatus, routes.MAIN.status, routes.FLANK.status, exit.status, multi.status, video.status, forbidden.status, requiredImagesStatus];
  if (bridge.status !== 'NOT_AVAILABLE') criticalStatuses.push(bridge.status);
  if (issues.some((issue) => issue.startsWith('Evidence harness status') || issue.startsWith('Input manifest status'))) criticalStatuses.push('FAIL');
  const overallStatus = criticalStatuses.includes('FAIL') ? 'FAIL'
    : criticalStatuses.includes('PARTIAL') || bridge.status === 'NOT_AVAILABLE' ? 'PARTIAL' : 'PASS';
  return {
    schemaVersion: '1.0.0',
    task: 'NO328_ORIGINAL_ROAD_LIVE_MARCH_INTEGRATION',
    generatedAtUtc: new Date().toISOString(),
    evidenceDirectory: input.evidenceDir,
    evidenceClassification: 'ARTIFICIAL_UI_DRIVEN',
    disclaimer: 'Tool-driven real Windows pointer evidence; not a human manual playtest.',
    overallStatus,
    inputEvidence,
    identity: { status: identityStatus, expected: input.plan.expectedIdentity },
    routes,
    exitOccupancy: exit,
    multiSquad: multi,
    bridgeVisibleMembers: bridge,
    continuousVideo: video,
    forbiddenSystems: forbidden,
    requiredImages: { status: requiredImagesStatus, files: requiredImages },
    issues,
    warnings,
    boundaries: {
      fullGameplay: 'NOT_PROVEN_THIS_ROUND',
      ai: 'NOT_ENABLED',
      damage: 'NOT_ENABLED',
      score: 'NOT_ENABLED',
      result: 'NOT_ENABLED',
      productVisualReview: 'PENDING_USER_REVIEW',
      productExperience: 'PENDING_USER_REVIEW',
    },
  };
}

function analyzeInput(manifest, actions, issues) {
  const expectedClickCount = plan.actions.filter((action) => action.kind === 'click').length;
  const expectedKeyCount = plan.actions.filter((action) => action.kind === 'key').length;
  const observedClicks = actions.filter((record) => record.kind === 'OS_POINTER_CLICK');
  const observedKeys = actions.filter((record) => record.kind === 'OS_SENDINPUT_KEY');
  const expectedHudReadyActionIndexes = plan.actions
    .map((action, index) => ({ action, index }))
    .filter(({ action }) => action.kind === 'waitHudReady')
    .map(({ index }) => index);
  const observedHudReady = actions.filter((record) => record.kind === 'PLAYER_HUD_READY_PASS');
  const observedHudReadyIndexes = observedHudReady.map((record) => Number(record.actionIndex));
  const hudReadyMatchIds = observedHudReady
    .map((record) => String(record.details?.matchId ?? record.matchId ?? ''))
    .filter(Boolean);
  const hudReadyGood = expectedHudReadyActionIndexes.length === 3
    && observedHudReady.length === 3
    && expectedHudReadyActionIndexes.every((index) => observedHudReadyIndexes.includes(index))
    && new Set(hudReadyMatchIds).size === 3
    && observedHudReady.every((record) => {
      const details = record.details ?? {};
      const phaseText = String(details.phaseText ?? '').trim();
      return String(details.status ?? '') === 'HUD_READY'
        && nonEmpty(String(details.matchId ?? ''))
        && String(details.matchId) === String(record.matchId ?? '')
        && details.hudSnapshotApplied === true
        && details.hudSelectionControlsInteractable === true
        && details.hudActiveAndVisible === true
        && details.hudPhaseReady === true
        && phaseText.length > 0
        && phaseText !== '正在连接战斗'
        && phaseText !== '等待战局'
        && nonEmpty(String(details.fileSha256 ?? ''));
    });
  const good = manifest.evidenceClassification === 'ARTIFICIAL_UI_DRIVEN'
    && manifest.directButtonOnClickUsed === false
    && Number(manifest.directGameplayApiWritesByHarness) === 0
    && String(manifest.inputContract).includes('SetCursorPos')
    && Number(manifest.pointerClickCount) === expectedClickCount
    && observedClicks.length === expectedClickCount
    && observedClicks.every((record) => record.inputChannel === 'WINDOWS_OS_POINTER_SETCURSORPOS_SENDINPUT'
      && record.directButtonInvocation === false && Number(record.harnessGameplayWriteRequests) === 0)
    && Number(manifest.presentationDiagnosticsKeyInputCount) === expectedKeyCount
    && observedKeys.length === expectedKeyCount
    && observedKeys.every((record) => record.inputChannel === 'WINDOWS_OS_KEYBOARD_SENDINPUT'
      && record.details?.key === 'F9' && record.details?.gameplayCommand === false)
    && hudReadyGood
    && String(manifest.processSha256 ?? '').toLowerCase() === String(plan.expectedPlayer.executableSha256).toLowerCase()
    && String(manifest.managedAssemblySha256 ?? '').toLowerCase() === String(plan.expectedPlayer.managedAssemblySha256).toLowerCase()
    && String(manifest.globalGameManagersSha256 ?? '').toLowerCase() === String(plan.expectedPlayer.globalGameManagersSha256).toLowerCase()
    && String(manifest.packagedContractSha256 ?? '').toLowerCase() === String(plan.expectedPlayer.packagedContractSha256).toLowerCase();
  if (!good) issues.push('Input provenance does not prove SetCursorPos + SendInput with zero direct button/API writes.');
  if (!hudReadyGood) issues.push('Expected exactly three distinct-match PLAYER_HUD_READY_PASS records with active visible HUD, usable controls, and a non-pending phase.');
  return {
    status: good ? 'PASS' : 'FAIL',
    hudReadiness: {
      status: hudReadyGood ? 'PASS' : 'FAIL',
      expectedPassCount: expectedHudReadyActionIndexes.length,
      observedPassCount: observedHudReady.length,
      distinctMatchCount: new Set(hudReadyMatchIds).size,
      expectedActionIndexes: expectedHudReadyActionIndexes,
      observedActionIndexes: observedHudReadyIndexes,
    },
  };
}

function analyzeIdentity(expected, actual, issues) {
  if (!actual) { issues.push('Evidence manifest has no runtime identity.'); return 'FAIL'; }
  const mismatches = Object.entries(expected).filter(([key, value]) => String(actual[key]) !== String(value));
  if (mismatches.length > 0) {
    issues.push(`Runtime identity mismatch: ${mismatches.map(([key]) => key).join(', ')}`);
    return 'FAIL';
  }
  return 'PASS';
}

function analyzeRoute(mapping, input, issues, warnings) {
  const route = input.contract.routes.find((item) => item.id === mapping.contractRouteId);
  const nodeIds = new Set(route.requiredNodeIds);
  const expectedCaseId = mapping.playerRouteId === 'MAIN' ? 'MAIN_SINGLE' : 'FLANK_SINGLE';
  const relevantEvents = input.events.filter((event) => eventCase(event) === expectedCaseId
    && eventRoute(event) === mapping.playerRouteId);
  const sortie = relevantEvents.find((event) => eventKind(event) === 'SORTIE'
    && eventContractRoute(event) === mapping.contractRouteId);
  const arrived = relevantEvents.find((event) => eventKind(event) === 'CONTRACT_GOAL_REACHED');
  const bridgeLockAcquired = relevantEvents.find((event) => eventKind(event) === 'BRIDGE_LOCK_ACQUIRED'
    && String(event.details?.bridgeGroupId ?? '') === mapping.bridgeGroupId);
  const bridgeLockReleased = relevantEvents.find((event) => eventKind(event) === 'BRIDGE_LOCK_RELEASED'
    && String(event.details?.bridgeGroupId ?? '') === mapping.bridgeGroupId);
  const reachedSequences = [];
  for (const event of relevantEvents) {
    if (eventKind(event) !== 'WAYPOINT_REACHED') continue;
    const sequence = Number(event.details?.sequence);
    if (Number.isSafeInteger(sequence) && sequence >= 0 && !reachedSequences.includes(sequence)) reachedSequences.push(sequence);
  }
  const expectedSequences = Array.from({ length: route.requiredNodeIds.length }, (_, index) => index);
  const ordered = isOrderedSubsequence(reachedSequences, expectedSequences);
  const trace = extractRouteTrace(mapping, input.traceRecords, expectedCaseId);
  const geometry = validateTraceGeometry(trace, mapping, input.contract);
  const motion = validateMotion(trace);
  const nodeEvidence = reachedSequences.length === expectedSequences.length && ordered;
  const tasks = input.traceRecords
    .filter((record) => String(record.caseId ?? '') === expectedCaseId)
    .flatMap((record) => taskArray(record))
    .filter((task) => String(task.routeId ?? '') === mapping.playerRouteId
      && String(task.contractRouteId ?? '') === mapping.contractRouteId);
  const terminalTask = [...tasks].reverse().find((task) => task.status === 'ARRIVED' && task.reachedGoal === true
    && task.reachedContractGoal === true && nonEmpty(task.arrivalSlotId) && nonEmpty(task.terminalSlotId));
  const authoritative = sortie && arrived && bridgeLockAcquired && bridgeLockReleased && nodeEvidence && terminalTask;
  const status = authoritative && geometry.status === 'PASS' && motion.status === 'PASS' ? 'PASS'
    : (!authoritative || geometry.status === 'FAIL' || motion.status === 'FAIL') ? 'FAIL' : 'PARTIAL';
  if (!sortie) issues.push(`${mapping.playerLabel}: no SORTIE event.`);
  if (!arrived) issues.push(`${mapping.playerLabel}: no CONTRACT_GOAL_REACHED event.`);
  if (!bridgeLockAcquired || !bridgeLockReleased) issues.push(`${mapping.playerLabel}: bridge lock acquire/release lifecycle is incomplete.`);
  if (!terminalTask) issues.push(`${mapping.playerLabel}: no ARRIVED task with reachedGoal/reachedContractGoal and stable terminal slots.`);
  if (!nodeEvidence) issues.push(`${mapping.playerLabel}: WAYPOINT_REACHED sequence coverage ${reachedSequences.length}/${route.requiredNodeIds.length}.`);
  return {
    status,
    playerRouteId: mapping.playerRouteId,
    playerLabel: mapping.playerLabel,
    evidenceCaseId: expectedCaseId,
    contractRouteId: mapping.contractRouteId,
    sortieObserved: Boolean(sortie),
    arrivedObserved: Boolean(arrived),
    bridgeLockAcquired: Boolean(bridgeLockAcquired),
    bridgeLockReleased: Boolean(bridgeLockReleased),
    terminalTaskObserved: Boolean(terminalTask),
    requiredNodeCount: route.requiredNodeIds.length,
    visitedRequiredNodeCount: reachedSequences.length,
    requiredNodesOrdered: ordered,
    traceSampleCount: trace.length,
    geometry,
    motion,
  };
}

function extractRouteTrace(mapping, records, expectedCaseId) {
  const output = [];
  for (const record of records) {
    if (String(record.caseId ?? '') !== expectedCaseId) continue;
    const tasks = taskArray(record);
    const squads = array(record.squads);
    for (const task of tasks) {
      const playerRoute = String(task.playerRouteId ?? task.routeId ?? '');
      const contractRoute = String(task.contractRouteId ?? task.roadRouteId ?? '');
      if (playerRoute !== mapping.playerRouteId || contractRoute !== mapping.contractRouteId) continue;
      const squadId = String(task.squadId ?? '');
      const squad = squads.find((item) => String(item.squadId ?? item.id ?? '') === squadId);
      const point = normalizePoint(task.actualPosition ?? task.position2D ?? squad?.position ?? squad?.position2D);
      if (!point) continue;
      output.push({
        matchId: String(record.matchId ?? ''), caseId: String(record.caseId ?? ''),
        tick: numberOrNull(record.tick), squadId, role: String(squad?.role ?? task.role ?? ''),
        segmentId: String(task.segmentId ?? task.currentSegmentId ?? ''), point,
      });
    }
  }
  return output;
}

function validateTraceGeometry(trace, mapping, contract) {
  if (trace.length === 0) return { status: 'NOT_AVAILABLE', checked: 0, outsideCorridor: 0, outsideBridgeDeck: 0 };
  const routeSegmentIds = new Set(contract.routes.find((route) => route.id === mapping.contractRouteId).orderedSegmentIds);
  const segments = new Map(contract.segments.filter((segment) => routeSegmentIds.has(segment.id)).map((segment) => [segment.id, segment]));
  let checked = 0; let outsideCorridor = 0; let outsideBridgeDeck = 0; let unknownSegment = 0;
  for (const sample of trace) {
    const segment = segments.get(sample.segmentId);
    if (!segment) { unknownSegment += 1; continue; }
    checked += 1;
    if (!pointInPolygonInclusive(sample.point, segment.corridorPolygon)) outsideCorridor += 1;
    if (segment.kind === 'BRIDGE' && !pointInPolygonInclusive(sample.point, segment.deckPolygon)) outsideBridgeDeck += 1;
  }
  const status = checked === 0 ? 'NOT_AVAILABLE' : outsideCorridor === 0 && outsideBridgeDeck === 0 ? 'PASS' : 'FAIL';
  return { status, checked, outsideCorridor, outsideBridgeDeck, unknownSegment };
}

function validateMotion(trace) {
  if (trace.length < 2) return { status: 'NOT_AVAILABLE', checkedSteps: 0, teleportViolations: 0 };
  const speeds = { infantry: 64, spearman: 60, archer: 51, shield: 48 };
  let checkedSteps = 0; let teleportViolations = 0; let maxObservedStep = 0;
  const bySquad = groupBy(trace, (item) => `${item.matchId}:${item.squadId}`);
  for (const samples of bySquad.values()) {
    samples.sort((a, b) => (a.tick ?? 0) - (b.tick ?? 0));
    for (let index = 1; index < samples.length; index += 1) {
      const previous = samples[index - 1]; const current = samples[index];
      if (previous.tick == null || current.tick == null || current.tick <= previous.tick) continue;
      const distance = pointDistance(previous.point, current.point);
      const allowance = (speeds[current.role] ?? 64) * 0.05 * (current.tick - previous.tick) + 0.05;
      checkedSteps += 1; maxObservedStep = Math.max(maxObservedStep, distance);
      if (distance > allowance + 1e-6) teleportViolations += 1;
    }
  }
  return { status: teleportViolations === 0 ? 'PASS' : 'FAIL', checkedSteps, teleportViolations, maxObservedStep };
}

function analyzeExitOccupancy(input, issues, warnings) {
  const caseEvents = input.events.filter((event) => eventCase(event) === 'MULTI_SQUAD');
  const rejectionIndex = caseEvents.findIndex((event) => eventKind(event) === 'SORTIE_REJECTED'
    && String(event.details?.reason ?? event.reason ?? '') === 'EXIT_OCCUPIED');
  const rejection = rejectionIndex >= 0 ? caseEvents[rejectionIndex] : null;
  const exitProgress = rejectionIndex >= 0
    ? caseEvents.slice(rejectionIndex + 1).find((event) => eventKind(event) === 'WAYPOINT_REACHED'
      && Number(event.details?.sequence) >= 2)
    : null;
  const retrySucceeded = rejectionIndex >= 0
    && caseEvents.slice(rejectionIndex + 1).some((event) => eventKind(event) === 'SORTIE');
  const promptCapture = existsSync(join(input.evidenceDir, '06_出口占用中文提示.png'));
  if (!rejection) issues.push('No authoritative EXIT_OCCUPIED rejection event.');
  if (!retrySucceeded) warnings.push('No accepted sortie observed after exit-occupied rejection.');
  const status = rejection && retrySucceeded && promptCapture ? 'PASS' : !rejection ? 'FAIL' : 'PARTIAL';
  return { status, rejectionObserved: Boolean(rejection), exitClearInferredFromAuthoritativeRouteProgress: Boolean(exitProgress), retrySucceeded, chinesePromptCapture: promptCapture };
}

function analyzeMultiSquad(input, issues, warnings) {
  const multiTrace = input.traceRecords.filter((record) => record.caseId === 'MULTI_SQUAD');
  let minSeparation = Number.POSITIVE_INFINITY; let overlapViolations = 0; let checkedPairs = 0;
  const radii = { infantry: 12, spearman: 12, archer: 11, shield: 13 };
  const terminal = new Map();
  for (const record of multiTrace) {
    const squads = array(record.squads).filter((squad) => String(squad.faction ?? squad.teamId ?? 'BLUE') === 'BLUE' && squad.alive !== false);
    for (let i = 0; i < squads.length; i += 1) for (let j = i + 1; j < squads.length; j += 1) {
      const leftPoint = normalizePoint(squads[i].position ?? squads[i].position2D); const rightPoint = normalizePoint(squads[j].position ?? squads[j].position2D);
      if (!leftPoint || !rightPoint) continue;
      const separation = pointDistance(leftPoint, rightPoint); minSeparation = Math.min(minSeparation, separation); checkedPairs += 1;
      const required = (radii[squads[i].role] ?? 13) + (radii[squads[j].role] ?? 13) + 4;
      if (separation + 1e-6 < required) overlapViolations += 1;
    }
    for (const task of taskArray(record)) {
      if (['ARRIVED', 'ARRIVED_SAFE_HOLD'].includes(String(task.status ?? '')) && task.reachedGoal === true
        && nonEmpty(task.arrivalSlotId) && nonEmpty(task.terminalSlotId)) {
        const squad = array(record.squads).find((entry) => String(entry.squadId ?? entry.id ?? '') === String(task.squadId ?? ''));
        const point = normalizePoint(task.actualPosition ?? task.position2D ?? squad?.position ?? squad?.position2D ?? task.terminalPosition);
        if (point) terminal.set(String(task.squadId), point);
      }
    }
  }
  const distinctTerminal = [...terminal.values()].every((point, index, values) => values.every((other, otherIndex) => otherIndex === index || pointDistance(point, other) > 0.01));
  const terminalTasks = multiTrace.flatMap((record) => taskArray(record)).filter((task) => terminal.has(String(task.squadId ?? '')));
  const stableTerminalIds = new Set(terminalTasks.map((task) => String(task.terminalSlotId ?? task.arrivalSlotId ?? '')).filter(Boolean));
  const sortieCount = input.events.filter((event) => eventKind(event) === 'SORTIE' && eventCase(event) === 'MULTI_SQUAD').length;
  const safeHoldEventCount = input.events.filter((event) => eventKind(event) === 'SAFE_HOLD_REACHED' && eventCase(event) === 'MULTI_SQUAD').length;
  const inferredSortieCount = Math.max(sortieCount, new Set([...terminal.keys()]).size);
  const status = inferredSortieCount >= 3 && safeHoldEventCount >= 1 && overlapViolations === 0 && terminal.size >= 3 && distinctTerminal && stableTerminalIds.size >= 3 ? 'PASS'
    : inferredSortieCount < 3 || overlapViolations > 0 ? 'FAIL' : 'PARTIAL';
  if (overlapViolations > 0) issues.push(`Multi-squad trace contains ${overlapViolations} overlap sample(s).`);
  if (terminal.size < 3) warnings.push(`Only ${terminal.size}/3 squads have terminal safe-hold evidence.`);
  if (safeHoldEventCount < 1) warnings.push('No SAFE_HOLD_REACHED event was recorded for the multi-squad case.');
  return { status, sortieCount: inferredSortieCount, safeHoldEventCount, checkedPairs, minimumSeparation: Number.isFinite(minSeparation) ? minSeparation : null, overlapViolations, terminalSquadCount: terminal.size, distinctTerminal, distinctTerminalSlotCount: stableTerminalIds.size };
}

function analyzeBridgeMembers(input, issues, warnings) {
  const schemaVersion = String(input.visualDiagnostics?.schemaVersion ?? '');
  const evidenceCaseId = String(input.visualDiagnostics?.evidenceCaseId ?? '');
  const allSamples = array(input.visualDiagnostics?.bridgeMembers);
  const allSquadSummaries = array(input.visualDiagnostics?.bridgeSquadMembers);
  const diagnosticTasks = array(input.visualDiagnostics?.tasks);
  const byRoute = {};
  for (const mapping of input.plan.routeMappings) {
    const relatedSamples = allSamples.filter((sample) => {
      const routeId = String(sample.publicRouteId ?? sample.playerRouteId ?? sample.routeId ?? '');
      const contractRouteId = String(sample.contractRouteId ?? sample.roadRouteId ?? '');
      const segmentId = String(sample.segmentId ?? '');
      return routeId === mapping.playerRouteId
        || contractRouteId === mapping.contractRouteId
        || mapping.bridgeSegmentIds.includes(segmentId);
    });
    const samples = relatedSamples.filter((sample) => {
      const routeId = String(sample.publicRouteId ?? sample.playerRouteId ?? sample.routeId ?? '');
      const contractRouteId = String(sample.contractRouteId ?? sample.roadRouteId ?? '');
      const segmentId = String(sample.segmentId ?? '');
      return routeId === mapping.playerRouteId
        && contractRouteId === mapping.contractRouteId
        && mapping.bridgeSegmentIds.includes(segmentId);
    });
    const identityMismatchCount = relatedSamples.length - samples.length;
    const relatedSquadSummaries = allSquadSummaries.filter((summary) => {
      const routeId = String(summary.publicRouteId ?? summary.playerRouteId ?? summary.routeId ?? '');
      const contractRouteId = String(summary.contractRouteId ?? summary.roadRouteId ?? '');
      const segmentIds = array(summary.segmentIds).map(String);
      return routeId === mapping.playerRouteId || contractRouteId === mapping.contractRouteId
        || segmentIds.some((segmentId) => mapping.bridgeSegmentIds.includes(segmentId));
    });
    const squadSummaries = relatedSquadSummaries.filter((summary) => {
      const routeId = String(summary.publicRouteId ?? summary.playerRouteId ?? summary.routeId ?? '');
      const contractRouteId = String(summary.contractRouteId ?? summary.roadRouteId ?? '');
      const segmentIds = array(summary.segmentIds).map(String);
      return routeId === mapping.playerRouteId && contractRouteId === mapping.contractRouteId
        && segmentIds.length > 0
        && segmentIds.every((segmentId) => mapping.bridgeSegmentIds.includes(segmentId));
    });
    const squadIdentityMismatchCount = relatedSquadSummaries.length - squadSummaries.length;
    let outsideDeckCount = 0; let invisibleCount = 0; let malformedCount = 0;
    let expectedSampleCount = 0; let presentedSampleCount = 0; let missingPresentationCount = 0;
    for (const sample of samples) {
      const sampleCount = Number(sample.samples);
      const expectedSamples = Number(sample.expectedSamples);
      const presentedSamples = Number(sample.presentedSamples);
      const missingSamples = Number(sample.missingPresentationSamples);
      const rootOutside = Number(sample.rootOutsideDeckSamples);
      const boundsOutside = Number(sample.rendererBoundsOutsideDeckSamples);
      if (!Number.isSafeInteger(sampleCount) || sampleCount < 0
        || !Number.isSafeInteger(expectedSamples) || expectedSamples <= 0
        || !Number.isSafeInteger(presentedSamples) || presentedSamples < 0
        || !Number.isSafeInteger(missingSamples) || missingSamples < 0
        || presentedSamples + missingSamples !== expectedSamples
        || sampleCount !== presentedSamples || !Number.isSafeInteger(rootOutside)
        || rootOutside < 0 || !Number.isSafeInteger(boundsOutside) || boundsOutside < 0) malformedCount += 1;
      else {
        expectedSampleCount += expectedSamples;
        presentedSampleCount += presentedSamples;
        missingPresentationCount += missingSamples;
        outsideDeckCount += rootOutside + boundsOutside;
        if (!nonEmpty(sample.unitId) || !nonEmpty(sample.squadId)
          || missingSamples > 0 || presentedSamples === 0) invisibleCount += 1;
      }
    }
    const expectedTaskSquadIds = [...new Set(diagnosticTasks
      .filter((task) => String(task.publicRouteId ?? task.playerRouteId ?? task.routeId ?? '') === mapping.playerRouteId
        && String(task.contractRouteId ?? task.roadRouteId ?? '') === mapping.contractRouteId)
      .map((task) => String(task.squadId ?? ''))
      .filter(Boolean))].sort();
    const summarizedSquadIds = new Set(squadSummaries.map((summary) => String(summary.squadId ?? '')).filter(Boolean));
    const missingSquadSummaries = expectedTaskSquadIds.filter((squadId) => !summarizedSquadIds.has(squadId));
    const sampleIdsBySquad = groupBy(samples, (sample) => String(sample.squadId ?? ''));
    let malformedSquadCount = 0; let incompleteSquadCount = 0;
    const squadResults = [];
    for (const summary of squadSummaries) {
      const squadId = String(summary.squadId ?? '');
      const rawExpectedIds = array(summary.expectedMemberIds).map(String).filter(Boolean);
      const rawPresentedIds = array(summary.presentedDistinctIds).map(String).filter(Boolean);
      const rawMissingIds = array(summary.missingDistinctIds).map(String).filter(Boolean);
      const expectedIds = [...new Set(rawExpectedIds)].sort();
      const presentedIds = [...new Set(rawPresentedIds)].sort();
      const missingIds = [...new Set(rawMissingIds)].sort();
      const presentedSet = new Set(presentedIds);
      const computedMissingIds = expectedIds.filter((unitId) => !presentedSet.has(unitId));
      const unexpectedPresentedIds = presentedIds.filter((unitId) => !expectedIds.includes(unitId));
      const sampledUnitIds = new Set(array(sampleIdsBySquad.get(squadId)).map((sample) => String(sample.unitId ?? '')).filter(Boolean));
      const expectedWithoutSample = expectedIds.filter((unitId) => !sampledUnitIds.has(unitId));
      const malformed = !nonEmpty(squadId) || expectedIds.length === 0
        || rawExpectedIds.length !== expectedIds.length
        || rawPresentedIds.length !== presentedIds.length
        || rawMissingIds.length !== missingIds.length
        || Number(summary.expectedMemberCount) !== expectedIds.length
        || Number(summary.presentedDistinctCount) !== presentedIds.length
        || Number(summary.missingDistinctCount) !== missingIds.length
        || !sameStringSet(missingIds, computedMissingIds)
        || unexpectedPresentedIds.length > 0;
      const incomplete = computedMissingIds.length > 0 || expectedWithoutSample.length > 0
        || presentedIds.length !== expectedIds.length;
      if (malformed) malformedSquadCount += 1;
      if (incomplete) incompleteSquadCount += 1;
      squadResults.push({
        squadId,
        expectedMemberCount: expectedIds.length,
        presentedDistinctCount: presentedIds.length,
        missingDistinctIds: computedMissingIds,
        expectedWithoutPerMemberSample: expectedWithoutSample,
        malformed,
        complete: !malformed && !incomplete,
      });
    }
    const noEvidence = samples.length === 0 && squadSummaries.length === 0;
    const identityFailure = identityMismatchCount > 0 || squadIdentityMismatchCount > 0
      || (evidenceCaseId.length > 0 && evidenceCaseId !== 'MULTI_SQUAD');
    const memberFailure = outsideDeckCount > 0 || invisibleCount > 0
      || missingPresentationCount > 0 || incompleteSquadCount > 0
      || missingSquadSummaries.length > 0;
    const legacyOrMalformed = schemaVersion !== '2.0.0' || evidenceCaseId.length === 0
      || malformedCount > 0 || malformedSquadCount > 0 || squadSummaries.length === 0;
    const status = noEvidence ? 'NOT_AVAILABLE'
      : identityFailure || memberFailure ? 'FAIL'
        : legacyOrMalformed ? 'PARTIAL' : 'PASS';
    byRoute[mapping.playerRouteId] = { status, evidenceCaseId: 'MULTI_SQUAD', sampleCount: samples.length,
      expectedSampleCount, presentedSampleCount, missingPresentationCount,
      outsideDeckCount, invisibleCount, malformedCount, identityMismatchCount,
      squadIdentityMismatchCount, expectedSquadCount: expectedTaskSquadIds.length,
      summarizedSquadCount: squadSummaries.length, missingSquadSummaries,
      malformedSquadCount, incompleteSquadCount, squads: squadResults };
    if (status === 'NOT_AVAILABLE') warnings.push(`${mapping.playerLabel}: no Player-side visual-diagnostics bridge samples; squad-center trace cannot substitute.`);
    if (status === 'PARTIAL') warnings.push(`${mapping.playerLabel}: visible-member bridge samples are incomplete or malformed.`);
    if (identityMismatchCount > 0 || squadIdentityMismatchCount > 0) issues.push(`${mapping.playerLabel}: bridge evidence has ${identityMismatchCount} member and ${squadIdentityMismatchCount} squad route-identity mismatch(es); routeId, contractRouteId, and segment must all match.`);
    if (outsideDeckCount > 0) issues.push(`${mapping.playerLabel}: ${outsideDeckCount} visible-member bridge sample(s) are outside the physical deck.`);
    if (invisibleCount > 0) issues.push(`${mapping.playerLabel}: ${invisibleCount} bridge member sample(s) are not visibly rendered.`);
    if (missingPresentationCount > 0) issues.push(`${mapping.playerLabel}: ${missingPresentationCount} expected bridge presentation sample(s) are missing.`);
    if (missingSquadSummaries.length > 0) issues.push(`${mapping.playerLabel}: no authoritative full-member bridge summary for squad(s): ${missingSquadSummaries.join(', ')}.`);
    if (incompleteSquadCount > 0) issues.push(`${mapping.playerLabel}: ${incompleteSquadCount} squad(s) do not present every authoritative expected member on the bridge.`);
  }
  if (schemaVersion !== '2.0.0') warnings.push(`Visual diagnostics schema '${schemaVersion || 'MISSING'}' is legacy; schema 2.0.0 full-squad bridge evidence is required for PASS.`);
  if (evidenceCaseId && evidenceCaseId !== 'MULTI_SQUAD') issues.push(`Final visual diagnostics belong to '${evidenceCaseId}', not MULTI_SQUAD.`);
  if (!evidenceCaseId) warnings.push('Final visual diagnostics have no evidenceCaseId; legacy JSON remains readable but cannot PASS.');
  const statuses = Object.values(byRoute).map((entry) => entry.status);
  const status = statuses.includes('FAIL') ? 'FAIL'
    : statuses.includes('NOT_AVAILABLE') ? 'NOT_AVAILABLE'
      : statuses.includes('PARTIAL') ? 'PARTIAL' : 'PASS';
  return {
    status,
    schemaVersion: schemaVersion || 'MISSING',
    evidenceCaseId: evidenceCaseId || 'MISSING',
    sampleCount: Object.values(byRoute).reduce((sum, entry) => sum + entry.sampleCount, 0),
    routes: byRoute,
  };
}

function analyzeVideo(manifest, evidenceDir, issues) {
  const recorderFiles = array(manifest.recorderFiles);
  const videos = recorderFiles.filter((item) => item.kind === 'VIDEO');
  const metadata = recorderFiles.filter((item) => item.kind === 'RECORDER_METADATA');
  const filesExist = [...videos, ...metadata].every((item) => existsSync(join(evidenceDir, item.file)));
  const status = videos.length > 0 && metadata.length > 0 && filesExist ? 'PASS' : 'FAIL';
  if (status === 'FAIL') issues.push('Fresh completed Player AVI and recorder metadata are required.');
  return { status, videos, metadata, filesExist };
}

function analyzeForbiddenSystems(events, issues) {
  const forbiddenKinds = new Set(['ATTACK_STARTED','HIT','SQUAD_HIT','SQUAD_DIED','STRUCTURE_HIT','STRUCTURE_DESTROYED','TOWER_PROJECTILE_LAUNCHED','TOWER_PROJECTILE_HIT','RESULT','SCORE_CHANGED']);
  const observed = [...new Set(events.map(eventKind).filter((kind) => forbiddenKinds.has(kind)))];
  if (observed.length > 0) issues.push(`Out-of-scope combat/result events observed: ${observed.join(', ')}`);
  return { status: observed.length === 0 ? 'PASS' : 'FAIL', observed };
}

function validatePlanAndContract(plan, contract, identityManifest) {
  const issues = [];
  if (plan.task !== 'NO328_ORIGINAL_ROAD_LIVE_MARCH_INTEGRATION') issues.push('Unexpected plan task.');
  if (plan.evidenceClassification !== 'ARTIFICIAL_UI_DRIVEN') issues.push('Invalid evidence classification.');
  if (plan.inputContract !== 'OS_SETCURSORPOS_SENDINPUT_ONLY') issues.push('Unsafe input contract.');
  if (plan.observationContract !== 'GET_ONLY_HEALTH_SNAPSHOT_EVENTS_NO_WRITES') issues.push('Unsafe observation contract.');
  if (contract.contractId !== 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1' || contract.contractVersion !== '1.1.0') issues.push('Unexpected road contract identity.');
  if (plan.bridgeBaseUrl !== 'http://127.0.0.1:4322') issues.push('Bridge must use the frozen loopback port 4322.');
  const expectedPlayer = {
    executableFileName: 'StrategyDefenseNO328OriginalRoadLiveMarch.exe',
    executableSha256: 'dd1e0cb3707d7d23f495c88a8c32bc7701ec00f69cd37560860feacf85294623',
    managedAssemblyRelativePath: 'StrategyDefenseNO328OriginalRoadLiveMarch_Data/Managed/Assembly-CSharp.dll',
    managedAssemblySha256: '8e0c6a0ce66a6cc2eed38a4566830336ee23ab32373400955a471056062fc8ab',
    globalGameManagersRelativePath: 'StrategyDefenseNO328OriginalRoadLiveMarch_Data/globalgamemanagers',
    globalGameManagersSha256: 'd81e61cee277f13ffb086f8cc36bf6cd402f392473635b9787a57b157d3aa9b6',
    packagedContractRelativePath: 'StrategyDefenseNO328OriginalRoadLiveMarch_Data/StreamingAssets/config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json',
    packagedContractSha256: '45928ce2de287b9247f369cb53b326c36eac5c1ab642df6e775c1da1b0fd3f4f',
  };
  for (const [field, value] of Object.entries(expectedPlayer)) {
    if (String(plan.expectedPlayer?.[field] ?? '') !== value) issues.push(`Frozen Player mismatch: ${field}.`);
  }
  if (contract.contractHash !== plan.expectedIdentity.contractHash) issues.push('Road contract hash mismatch.');
  if (Number(identityManifest.defaultPort) !== 4322) issues.push('Identity manifest does not freeze bridge port 4322.');
  const manifestIdentityFields = ['modeId','mapId','layoutId','mapLayoutVersion','contentHash','mapHash','contractId','contractVersion','contractHash','configId','configVersion','rulesBuildId','rulesBuildHash','bundleId','bundleHash'];
  for (const field of manifestIdentityFields) {
    if (String(plan.expectedIdentity[field] ?? '') !== String(identityManifest[field] ?? '')) issues.push(`Identity manifest mismatch: ${field}.`);
  }
  const routeById = new Map(contract.routes.map((route) => [route.id, route]));
  for (const mapping of plan.routeMappings) {
    const route = routeById.get(mapping.contractRouteId);
    if (!route) issues.push(`Missing contract route ${mapping.contractRouteId}.`);
    else if (route.requiredNodeIds.length !== mapping.requiredNodeCount || route.orderedSegmentIds.length !== mapping.segmentCount) issues.push(`Route count mismatch for ${mapping.playerRouteId}.`);
  }
  const expectedBridgeGroups = {
    MAIN: 'BLUE:BRIDGE:BLUE_S04..BLUE_S05',
    FLANK: 'YELLOW:BRIDGE:YELLOW_S19..YELLOW_S20',
  };
  for (const mapping of plan.routeMappings) {
    if (mapping.bridgeGroupId !== expectedBridgeGroups[mapping.playerRouteId]) issues.push(`Bridge group mismatch for ${mapping.playerRouteId}.`);
  }
  const taskPaths = array(plan.runtimeSchema?.routeTaskCollectionPaths);
  if (taskPaths[0] !== 'tasks' || !taskPaths.includes('routeTasks')) issues.push('Snapshot tasks must prefer tasks and retain routeTasks compatibility.');
  const eventKinds = new Set(plan.actions.flatMap((action) => array(action.eventKinds ?? action.eventKind)).filter(Boolean));
  for (const required of ['SORTIE_REJECTED','BRIDGE_LOCK_ACQUIRED','BRIDGE_LOCK_RELEASED','CONTRACT_GOAL_REACHED','SAFE_HOLD_REACHED','WAYPOINT_REACHED']) {
    if (!eventKinds.has(required)) issues.push(`Plan does not observe final Runtime event ${required}.`);
  }
  const retiredEvents = ['BRIDGE_ENTERED','ROUTE_SEGMENT_ENTERED','ROUTE_ARRIVED','ROUTE_TASK_COMPLETED','BASE_EXIT_CLEARED','SORTIE_EXIT_CLEARED'];
  for (const retired of retiredEvents) if (eventKinds.has(retired)) issues.push(`Plan still references retired event ${retired}.`);
  const serializedPlan = JSON.stringify(plan);
  if (!serializedPlan.includes('ARRIVED_SAFE_HOLD') || !serializedPlan.includes('reachedContractGoal')
    || !serializedPlan.includes('arrivalSlotId') || !serializedPlan.includes('terminalSlotId')) {
    issues.push('Plan does not validate final terminal status/slot/goal fields.');
  }
  const allowedKinds = new Set(['waitHealth','waitSnapshot','waitHudReady','waitEvent','waitMatchChange','waitCollection','waitMilliseconds','click','key','capture','collectArtifact','collectRecorder','saveFinalSnapshot','caseStart','caseEnd']);
  const unsupportedKinds = [...new Set(plan.actions.map((action) => action.kind).filter((kind) => !allowedKinds.has(kind)))];
  if (unsupportedKinds.length) issues.push(`Plan contains unsupported action kind(s): ${unsupportedKinds.join(', ')}.`);
  const unsafeKinds = new Set(['post','api','buttonOnClick','invokeButton','writeState']);
  if (plan.actions.some((action) => unsafeKinds.has(action.kind))) issues.push('Plan contains direct state mutation action.');
  const hudReadyActions = plan.actions.filter((action) => action.kind === 'waitHudReady');
  if (hudReadyActions.length !== 3 || hudReadyActions.some((action) => action.runtimeEvidenceFile !== 'NO328_ORIGINAL_ROAD_LIVE_MARCH_BRIDGE_RUNTIME.json')) {
    issues.push('Plan must contain exactly three waits for the frozen Player HUD_READY runtime evidence, one for each match before pointer input.');
  }
  const keyActions = plan.actions.map((action, index) => ({ action, index })).filter(({ action }) => action.kind === 'key');
  if (keyActions.length !== 2 || keyActions.some(({ action }) => action.key !== 'F9')) issues.push('Plan must contain exactly two allowlisted F9 diagnostics toggles.');
  const debugCaptures = plan.actions.map((action, index) => ({ action, index }))
    .filter(({ action }) => action.kind === 'capture' && action.file === '08_合同与实际轨迹调试对照.png');
  if (debugCaptures.length !== 1 || debugCaptures[0].action.debugOnly !== true) issues.push('Evidence 08 must be a debug-only direct client capture.');
  else if (keyActions.length === 2 && !(keyActions[0].index < debugCaptures[0].index && debugCaptures[0].index < keyActions[1].index)) {
    issues.push('Evidence 08 must be captured between the two F9 diagnostics toggles.');
  }
  if (plan.actions.some((action) => action.kind === 'collectArtifact' && String(action.sourcePattern ?? '').includes('TRACE_CONTRACT_DEBUG'))) {
    issues.push('Plan may not wait for a nonexistent TRACE_CONTRACT_DEBUG Runtime screenshot.');
  }
  for (const image of ['02_主路真实过桥.png','04_侧路真实过桥.png']) {
    const captureIndex = plan.actions.findIndex((action) => action.kind === 'capture' && action.file === image);
    const previous = captureIndex > 0 ? plan.actions[captureIndex - 1] : null;
    if (!previous || previous.kind !== 'waitMilliseconds' || Number(previous.milliseconds) < 500) {
      issues.push(`${image} must follow a presenter settle wait of at least 500ms.`);
    }
  }
  const exitCaptureIndex = plan.actions.findIndex((action) => action.kind === 'capture' && action.file === '06_出口占用中文提示.png');
  const beforeExitCapture = exitCaptureIndex > 0 ? plan.actions[exitCaptureIndex - 1] : null;
  if (!beforeExitCapture || beforeExitCapture.kind !== 'waitMilliseconds' || Number(beforeExitCapture.milliseconds) < 250) {
    issues.push('Exit-occupied feedback capture must wait at least 250ms for the Player HUD.');
  }
  return issues;
}

function renderText(report) {
  const lines = [
    'NO328_ORIGINAL_ROAD_LIVE_MARCH_INTEGRATION',
    `OVERALL = ${report.overallStatus}`,
    `INPUT = ${report.inputEvidence.status} / ARTIFICIAL_UI_DRIVEN`,
    `IDENTITY = ${report.identity.status}`,
    `MAIN_ROUTE_WINDOWS_MARCH = ${report.routes.MAIN.status}`,
    `FLANK_ROUTE_WINDOWS_MARCH = ${report.routes.FLANK.status}`,
    `EXIT_OCCUPANCY_FEEDBACK = ${report.exitOccupancy.status}`,
    `MULTI_SQUAD_SORTIE = ${report.multiSquad.status}`,
    `BRIDGE_VISIBLE_MEMBER_CONTAINMENT = ${report.bridgeVisibleMembers.status}`,
    `WINDOWS_CONTINUOUS_VIDEO = ${report.continuousVideo.status}`,
    `FORBIDDEN_SYSTEMS_ABSENT = ${report.forbiddenSystems.status}`,
    `REQUIRED_IMAGES = ${report.requiredImages.status}`,
    'FULL_GAMEPLAY = NOT_PROVEN_THIS_ROUND',
    'PRODUCT_VISUAL_REVIEW = PENDING_USER_REVIEW',
    'PRODUCT_EXPERIENCE = PENDING_USER_REVIEW',
  ];
  if (report.issues.length) lines.push('', 'ISSUES', ...report.issues.map((item) => `- ${item}`));
  if (report.warnings.length) lines.push('', 'WARNINGS', ...report.warnings.map((item) => `- ${item}`));
  return `${lines.join('\n')}\n`;
}

function eventKind(event) { return String(event?.kind ?? event?.type ?? ''); }
function eventRoute(event) { return String(event?.routeId ?? event?.details?.routeId ?? event?.details?.playerRouteId ?? ''); }
function eventContractRoute(event) { return String(event?.contractRouteId ?? event?.details?.contractRouteId ?? event?.details?.roadRouteId ?? ''); }
function eventCase(event) { return String(event?._evidenceCaseId ?? ''); }
function array(value) { return value == null ? [] : Array.isArray(value) ? value : [value]; }
function taskArray(record) { return array(record?.tasks ?? record?.routeTasks); }
function nonEmpty(value) { return typeof value === 'string' && value.length > 0; }
function sameStringSet(left, right) {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((value) => rightSet.has(value));
}
function numberOrNull(value) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null; }
function normalizePoint(value) {
  if (!value || !Number.isFinite(Number(value.x)) || !Number.isFinite(Number(value.y))) return null;
  return { x: Number(value.x), y: Number(value.y) };
}
function pointDistance(left, right) { return Math.hypot(left.x - right.x, left.y - right.y); }
function pointInPolygonInclusive(point, polygon) {
  if (!point || !Array.isArray(polygon) || polygon.length < 3) return false;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]; const b = polygon[(index + 1) % polygon.length];
    if (pointOnSegment(point, a, b)) return true;
  }
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]; const b = polygon[j];
    if (((a.y > point.y) !== (b.y > point.y)) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function pointOnSegment(point, a, b) {
  const cross = (point.y - a.y) * (b.x - a.x) - (point.x - a.x) * (b.y - a.y);
  if (Math.abs(cross) > 1e-6) return false;
  return point.x >= Math.min(a.x, b.x) - 1e-6 && point.x <= Math.max(a.x, b.x) + 1e-6
    && point.y >= Math.min(a.y, b.y) - 1e-6 && point.y <= Math.max(a.y, b.y) + 1e-6;
}
function isOrderedSubsequence(observed, expected) {
  let index = 0;
  for (const value of observed) if (value === expected[index]) index += 1;
  return index === expected.length;
}
function groupBy(items, keyOf) {
  const result = new Map();
  for (const item of items) { const key = keyOf(item); const group = result.get(key) ?? []; group.push(item); result.set(key, group); }
  return result;
}
function readJson(path) { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); }
function requireJson(path) { if (!existsSync(path)) fail(`Required file missing: ${path}`); return readJson(path); }
function readJsonLines(path) {
  if (!existsSync(path)) fail(`Required JSONL missing: ${path}`);
  return readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); } catch (error) { fail(`${basename(path)} line ${index + 1}: ${error.message}`); }
  });
}
function parseArgs(values) {
  const output = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith('--')) continue;
    const key = value.slice(2);
    if (index + 1 < values.length && !values[index + 1].startsWith('--')) output[key] = values[++index];
    else output[key] = true;
  }
  return output;
}
function fail(message) { process.stderr.write(`${message}\n`); process.exit(1); }

