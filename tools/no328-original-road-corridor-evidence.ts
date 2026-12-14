import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import {
  buildRoadCorridorEvidence,
  summarizeContractIssues,
  type RoadCorridorCanonicalMapInput,
  type RoadCorridorEvidenceIdentity,
} from '../src/game/no328-road-corridor/RoadCorridorEvidence';
import {
  loadRoadCorridorContract,
  validateRoadCorridorContract,
  type RoadCorridorContractV1,
} from '../src/game/no328-road-corridor/RoadCorridorContract';

const projectRoot = process.cwd();
const contractPath = resolve(
  projectRoot,
  process.argv[2] ?? 'config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json',
);
const outputPath = resolve(
  projectRoot,
  process.argv[3]
    ?? 'ProductionEvidence/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_CALIBRATION/NO328_ORIGINAL_ROAD_CORRIDOR_EVIDENCE.json',
);

try {
  const contractBytes = readFileSync(contractPath);
  const contractRaw = JSON.parse(contractBytes.toString('utf8')) as unknown;
  const contractValidation = validateRoadCorridorContract(contractRaw);
  if (!contractValidation.valid) {
    writeJson(outputPath, {
      taskName: 'NO328_ORIGINAL_ENVIRONMENT_RESTORE_AND_GAMEPLAY_BINDING',
      evidenceKind: 'ROAD_CORRIDOR_ROUTE_CHECK',
      result: 'CONTRACT_INVALID',
      contractPath,
      contractValidation,
      issueCounts: summarizeContractIssues(contractValidation.issues),
    });
    process.exitCode = 1;
  } else {
    const contract = loadRoadCorridorContract(contractRaw);
    const canonicalMapPath = resolveDeclaredPath(contract.canonicalMapPath);
    const canonicalMapBytes = readFileSync(canonicalMapPath);
    const canonicalMap = parseCanonicalMap(canonicalMapBytes.toString('utf8'));
    const sourceSceneResolvedPath = resolveDeclaredPath(contract.sourceScenePath);
    const protectedSceneResolvedPath = resolveDeclaredPath(contract.protectedScenePath);
    const identity: RoadCorridorEvidenceIdentity = {
      contractPath,
      contractFileHash: sha256Bytes(contractBytes),
      computedContractHash: computeContractHash(contract),
      canonicalMapPath,
      canonicalMapFileHash: sha256Bytes(canonicalMapBytes),
      sourceSceneResolvedPath,
      sourceSceneFileHash: sha256FileOrNotFound(sourceSceneResolvedPath),
      protectedSceneResolvedPath,
      protectedSceneFileHash: sha256FileOrNotFound(protectedSceneResolvedPath),
    };
    // Use the widest current V1 role so a pass proves the narrow bridge
    // corridor is not relying on the smaller infantry footprint.
    const evidence = buildRoadCorridorEvidence(contract, canonicalMap, identity, { role: 'shield' });
    writeJson(outputPath, evidence);
    process.stdout.write(`${JSON.stringify({
      outputPath,
      contractPath,
      summary: evidence.summary,
      identityChecks: evidence.identityChecks,
      routeResults: evidence.movementProofs.map((proof) => ({
        routeId: proof.routeId,
        executionStatus: proof.executionStatus,
        pass: proof.pass,
        reachedGoalEndpoint: proof.reachedGoalEndpoint,
        outsideCorridorSampleCount: proof.outsideCorridorSampleCount,
        navigationRejectedSampleCount: proof.navigationRejectedSampleCount,
        waterCenterIntersections: proof.waterCenterIntersections,
        failureReasons: proof.failureReasons,
      })),
    }, null, 2)}\n`);
    if (!evidence.summary.allDeclaredValidRoutesPass) process.exitCode = 1;
  }
} catch (error) {
  const failure = {
    taskName: 'NO328_ORIGINAL_ENVIRONMENT_RESTORE_AND_GAMEPLAY_BINDING',
    evidenceKind: 'ROAD_CORRIDOR_ROUTE_CHECK',
    result: 'TOOL_FAILURE',
    contractPath,
    error: error instanceof Error ? error.stack ?? error.message : String(error),
  };
  writeJson(outputPath, failure);
  process.stderr.write(`${JSON.stringify(failure, null, 2)}\n`);
  process.exitCode = 1;
}

function parseCanonicalMap(json: string): RoadCorridorCanonicalMapInput {
  const value = JSON.parse(json) as Partial<RoadCorridorCanonicalMapInput>;
  if (typeof value.contentHash !== 'string' || !value.groundNavigation) {
    throw new Error('Canonical map must contain contentHash and groundNavigation.');
  }
  return value as RoadCorridorCanonicalMapInput;
}

function resolveDeclaredPath(declaredPath: string): string {
  if (isAbsolute(declaredPath)) return declaredPath;
  const workspacePath = resolve(projectRoot, declaredPath);
  try {
    readFileSync(workspacePath);
    return workspacePath;
  } catch {
    return resolve(projectRoot, 'tuanjie-no328-environment-integration', declaredPath);
  }
}

function computeContractHash(contract: RoadCorridorContractV1): string {
  const withoutHash = { ...contract } as Partial<RoadCorridorContractV1>;
  delete withoutHash.contractHash;
  return `sha256:${createHash('sha256').update(canonicalJson(withoutHash), 'utf8').digest('hex')}`;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) =>
      `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256FileOrNotFound(path: string): string {
  try {
    return sha256Bytes(readFileSync(path));
  } catch {
    return 'NOT_FOUND';
  }
}

function sha256Bytes(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
