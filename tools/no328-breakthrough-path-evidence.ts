import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildBreakthroughPathEvidence } from '../src/game/breakthrough/BreakthroughPathEvidence';

const output = resolve(
  process.cwd(),
  process.argv[2]
    ?? 'ProductionEvidence/NO328_BREAKTHROUGH_MAP_RULES_PROOF/NO328_BREAKTHROUGH_PATH_EVIDENCE.json',
);
const evidence = buildBreakthroughPathEvidence();
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ output, ...evidence.routes, routeRelationship: evidence.routeRelationship }, null, 2)}\n`);
