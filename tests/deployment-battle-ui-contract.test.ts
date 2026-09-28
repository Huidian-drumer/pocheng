/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import mainSource from '../src/main.ts?raw';
import packageSource from '../package.json?raw';
import appSource from '../src/deployment-battle-zh/DeploymentBattleZhApp.ts?raw';
import rendererSource from '../src/deployment-battle-zh/DeploymentBattleZhRenderer.ts?raw';
import { G3_ATTACKER_ROSTER } from '../src/game/g3/G3DefenseFixture';
import {
  accumulateG42PointerMovement,
  classifyG42PointerRelease,
} from '../src/game/g4/G42InteractionController';
import { DeploymentBattleSession } from '../src/game/g4/DeploymentBattleSession';
import {
  OBJECTIVE_COPY,
  ORDER_COPY,
  PLAYER_COPY,
  RALLY_COPY,
  ROLE_COPY,
} from '../src/deployment-battle-zh/zhCopy';

const forbiddenPlayerTerms = /\b(?:Squad|Rally|Primary|Secondary|Debug|QA|Candidate|PASS|FAIL|Command\s+Mode)\b/i;
const han = /[\u3400-\u9fff]/;

function flattenStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value as Record<string, unknown>).flatMap(flattenStrings);
}

function templateSource(): string {
  const match = appSource.match(/private template\(\): string \{([\s\S]*?)\n  \}\n\}/);
  if (!match) throw new Error('Unable to locate deployment prototype template source.');
  return match[1];
}

function templateVisibleLiteralText(): string {
  const markup = templateSource().match(/return `(<section[\s\S]*?)`;/)?.[1] ?? '';
  return markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/\$\{[^}]*\}/g, ' ');
}

describe('deployment battle Chinese prototype entry contract', () => {
  it('uses an explicit opt-in route while preserving the existing G4 RTS route as default', () => {
    const prototypeBranch = mainSource.indexOf("query.get('prototype') === 'deployment-zh'");
    const defaultRtsBranch = mainSource.indexOf("import('./g4-playtest/G4PlaytestApp')");

    expect(prototypeBranch).toBeGreaterThanOrEqual(0);
    expect(defaultRtsBranch).toBeGreaterThan(prototypeBranch);
    expect(mainSource.slice(prototypeBranch, defaultRtsBranch)).toContain('return;');
    expect(mainSource).toContain('startG4PlaytestApp(document.body');
    expect(JSON.parse(packageSource).scripts['dev:deployment-zh']).toContain('4176');
  });

  it('keeps the exposed browser API read-only and rebuilds a clean match for restart actions', () => {
    const api = appSource.match(/export interface DeploymentBattleZhReadOnlyApi \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(api).toContain('getSnapshot()');
    expect(api).toContain('getObservation()');
    expect(api).toContain('getEvidenceState()');
    expect(api).not.toMatch(/\b(?:set|mutate|deploy|select|advance|step|restart|reset)\w*\s*\(/i);
    expect(appSource).toContain('const api: DeploymentBattleZhReadOnlyApi = Object.freeze({');
    expect(appSource).toContain("querySelectorAll<HTMLButtonElement>('[data-dbz-restart]')");
    expect(appSource).toContain("button.addEventListener('click', () => this.createMatch(false))");
    expect(appSource).toContain("'[data-dbz-play-again]').addEventListener('click', () => this.createMatch(true))");
    expect(appSource).toContain('this.session = new DeploymentBattleSession({');
    expect(appSource).toContain('this.session.step(FIXED_STEP_SECONDS)');

    const snapshot = new DeploymentBattleSession().getSnapshot();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.runtime)).toBe(true);
    expect(() => {
      (snapshot as { phase: string }).phase = 'RESULT';
    }).toThrow();
  });
});

describe('deployment battle player-facing Chinese copy contract', () => {
  it('uses Chinese names for roles, directions, objectives, orders, and normal HUD copy', () => {
    const copy = flattenStrings({ ROLE_COPY, RALLY_COPY, OBJECTIVE_COPY, ORDER_COPY, PLAYER_COPY });
    expect(copy.length).toBeGreaterThan(20);
    for (const text of copy) {
      expect(
        han.test(text) || !/[A-Za-z]/.test(text),
        `copy should be Chinese text or a non-letter icon: ${text}`,
      ).toBe(true);
      expect(text, `forbidden normal-UI term: ${text}`).not.toMatch(forbiddenPlayerTerms);
    }
  });

  it('keeps the page title and accessibility labels in Simplified Chinese', () => {
    const title = appSource.match(/document\.title\s*=\s*'([^']+)'/)?.[1] ?? '';
    const ariaLabels = [...templateSource().matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1]);

    expect(title).toMatch(han);
    expect(title).not.toMatch(/[A-Za-z]/);
    expect(ariaLabels.length).toBeGreaterThanOrEqual(3);
    for (const label of ariaLabels) {
      expect(label).toMatch(han);
      expect(label).not.toMatch(/[A-Za-z]/);
    }
  });

  it('does not expose forbidden engineering terms or internal reason codes in the normal template', () => {
    const template = templateSource();
    const visibleText = templateVisibleLiteralText();
    expect(visibleText).not.toMatch(forbiddenPlayerTerms);
    expect(visibleText).not.toMatch(/(?:reasonCode|authorityReason|accepted|rejected|tick|milliseconds?)/i);
    expect(visibleText).not.toMatch(/(?:mini[-_ ]?map|debug[-_ ]?panel|engineering[-_ ]?panel|command[-_ ]?panel|damage[-_ ]?stats?)/i);
    expect(template).not.toMatch(/data-dbz-(?:cp|command|debug|minimap)/i);
    expect(appSource).not.toMatch(/(?:toast|status(?:Title|Output))\.textContent\s*=\s*(?:reason|authorityReason)/);
  });

  it('renders Chinese map labels instead of internal objective, role, order, or rally ids', () => {
    expect(rendererSource).toContain('RALLY_COPY[rallyState.id].zone');
    expect(rendererSource).toContain('OBJECTIVE_COPY[objective.id]');
    expect(rendererSource).toContain('ROLE_COPY[squad.role].short');
    expect(rendererSource).toContain('ORDER_COPY[squad.order]');
    expect(rendererSource).not.toMatch(/fillText\(\s*(?:squadId|objective\.id|rallyState\.id|squad\.order|squad\.role)\s*,/);
  });
});

describe('deployment battle HUD and input contract', () => {
  it('has four cards backed by the frozen 2/1/2/1 reserve', () => {
    const counts = Object.fromEntries(
      ['infantry', 'spearman', 'archer', 'shield'].map((role) => [
        role,
        G3_ATTACKER_ROSTER.filter((entry) => entry.role === role).length,
      ]),
    );
    expect(counts).toEqual({ infantry: 2, spearman: 1, archer: 2, shield: 1 });
    expect(templateSource()).toContain('ROLE_ORDER.map((role)');
    expect(templateSource()).toContain('data-dbz-role="${role}"');
    expect(templateSource()).toContain('剩余 0 队');
  });

  it('keeps help to exactly three player steps', () => {
    const steps = templateSource().match(/class="dbz-help-step"/g) ?? [];
    expect(steps).toHaveLength(3);
    expect(templateSource()).toContain('三步发起进攻');
    expect(templateSource()).toContain('选择兵种，点击高亮区域出兵');
    expect(templateSource()).toContain('部队会自动推进、交战和占领');
    expect(templateSource()).toContain('保留后备兵力，关键时刻使用集结');
  });

  it('locks the playable surface to 1280x720 without a side panel', () => {
    expect(templateSource()).toContain('width="1280" height="720"');
    expect(rendererSource).toContain('const WIDTH = 1280;');
    expect(rendererSource).toContain('const HEIGHT = 720;');
    expect(templateSource()).not.toMatch(/(?:sidebar|mini[-_ ]?map|legend|telemetry|debug)/i);
  });

  it('keeps the objective and reserve count player-readable and reports an asynchronous Rally rejection', () => {
    expect(templateSource()).toContain('占领指挥所 · ${PLAYER_COPY.preparation}');
    expect(templateSource()).toContain('${PLAYER_COPY.reserve}：<span data-dbz-reserve>6 队</span>');
    expect(appSource).toContain('全部部队未能接收集结指令，次数没有消耗。');
    expect(appSource).toContain("state.lastReason === 'COMMAND_REJECTED'");
  });

  it('uses peak pointer travel so a drag returning to its origin never becomes a world tap', () => {
    const origin = { x: 100, y: 100 };
    let peak = accumulateG42PointerMovement(0, origin, { x: 120, y: 100 });
    peak = accumulateG42PointerMovement(peak, origin, { x: 101, y: 100 });

    expect(peak).toBe(20);
    expect(classifyG42PointerRelease(peak, false)).toBe('CAMERA_DRAG');
    expect(classifyG42PointerRelease(0, true)).toBe('UI');
    expect(appSource).toContain('this.pointerPeakTravel = accumulateG42PointerMovement(');
    expect(appSource).toContain('classifyG42PointerRelease(this.pointerPeakTravel, false)');
  });
});
