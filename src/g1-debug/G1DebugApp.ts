import './g1-debug.css';
import { ControlSimulation } from '../game/g1/ControlSimulation';
import {
  normalizeWorldTapIntent,
  type PlayerCommandMode,
  type PlayerIntent,
} from '../game/g1/inputIntents';
import { PlayerController } from '../game/g1/PlayerController';
import { VILLAGE_CONTROL_FIXTURE } from '../game/g1/VillageControlFixture';
import type { CommandResult, VillageControlState } from '../game/g1/types';
import {
  G1DebugRenderer,
  type G1DebugSceneView,
} from './G1DebugRenderer';

const MAX_FRAME_MS = 250;
const MAX_LOG_ENTRIES = 24;

interface G1DebugApi {
  getSnapshot(): Readonly<VillageControlState>;
  getInteractionState(): ReturnType<PlayerController['getInteractionState']>;
  getTrace(): readonly RuntimeTraceEntry[];
  sendIntent(intent: PlayerIntent): void;
}

interface RuntimeTraceEntry {
  tick: number;
  selectedSquadId: string | null;
  order: string | null;
  position: { x: number; y: number } | null;
  hp: number | null;
  targetSquadId: string | null;
  targetHp: number | null;
  targetAlive: boolean | null;
  lastResultCode: string | null;
}

declare global {
  interface Window {
    __G1_DEBUG__?: Readonly<G1DebugApi>;
  }
}

export function startG1DebugApp(host: HTMLElement): () => void {
  const app = new G1DebugApp(host);
  app.start();
  return () => app.dispose();
}

class G1DebugApp {
  private readonly shell: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: G1DebugRenderer;
  private readonly tickValue: HTMLElement;
  private readonly elapsedValue: HTMLElement;
  private readonly selectedValue: HTMLElement;
  private readonly orderValue: HTMLElement;
  private readonly roleValue: HTMLElement;
  private readonly hpValue: HTMLElement;
  private readonly positionValue: HTMLElement;
  private readonly targetValue: HTMLElement;
  private readonly resultValue: HTMLElement;
  private readonly logElement: HTMLElement;
  private readonly traceElement: HTMLElement;
  private readonly modeButtons: HTMLButtonElement[];
  private readonly holdButton: HTMLButtonElement;
  private readonly retreatButton: HTMLButtonElement;
  private simulation!: ControlSimulation;
  private controller!: PlayerController;
  private animationFrame: number | null = null;
  private previousFrameTime = 0;
  private accumulatorMs = 0;
  private commandLog: string[] = [];
  private runtimeTrace: RuntimeTraceEntry[] = [];
  private lastResult: CommandResult | null = null;
  private disposed = false;
  private pointerDown: { id: number; x: number; y: number } | null = null;

  public constructor(private readonly host: HTMLElement) {
    this.shell = this.createShell();
    this.canvas = this.required<HTMLCanvasElement>('[data-g1-canvas]');
    this.renderer = new G1DebugRenderer(this.canvas);
    this.tickValue = this.required('[data-g1-tick]');
    this.elapsedValue = this.required('[data-g1-elapsed]');
    this.selectedValue = this.required('[data-g1-selected]');
    this.orderValue = this.required('[data-g1-order]');
    this.roleValue = this.required('[data-g1-role]');
    this.hpValue = this.required('[data-g1-hp]');
    this.positionValue = this.required('[data-g1-position]');
    this.targetValue = this.required('[data-g1-target]');
    this.resultValue = this.required('[data-g1-result]');
    this.logElement = this.required('[data-g1-log]');
    this.traceElement = this.required('[data-g1-trace]');
    this.modeButtons = [...this.shell.querySelectorAll<HTMLButtonElement>('[data-g1-mode]')];
    this.holdButton = this.required<HTMLButtonElement>('[data-g1-action="HOLD"]');
    this.retreatButton = this.required<HTMLButtonElement>('[data-g1-action="RETREAT"]');
    this.resetSession(false);
  }

  public start(): void {
    document.title = 'Strategy Defense · G1 Player Controls';
    this.host.replaceChildren(this.shell);
    this.connectInputs();
    this.previousFrameTime = performance.now();
    this.animationFrame = window.requestAnimationFrame(this.frame);
    const api: G1DebugApi = {
      getSnapshot: () => this.simulation.getSnapshot(),
      getInteractionState: () => this.controller.getInteractionState(),
      getTrace: () => Object.freeze(this.runtimeTrace.map((entry) => Object.freeze({
        ...entry,
        position: entry.position ? Object.freeze({ ...entry.position }) : null,
      }))),
      sendIntent: (intent) => this.dispatchIntent(intent),
    };
    window.__G1_DEBUG__ = Object.freeze(api);
    this.render();
  }

  public dispose(): void {
    this.disposed = true;
    if (this.animationFrame !== null) window.cancelAnimationFrame(this.animationFrame);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.shell.removeEventListener('click', this.onButtonClick);
    window.removeEventListener('keydown', this.onKeyDown);
    if (window.__G1_DEBUG__) delete window.__G1_DEBUG__;
  }

  private resetSession(record = true): void {
    this.simulation = new ControlSimulation(VILLAGE_CONTROL_FIXTURE);
    this.controller = new PlayerController(
      this.simulation.createCommandPort('local-player'),
      () => this.simulation.getSnapshot(),
      () => this.resetSession(),
    );
    this.accumulatorMs = 0;
    this.lastResult = null;
    this.commandLog = record ? ['[RESET] G1 fixture rebuilt through PlayerController.'] : [];
    this.runtimeTrace = [];
    if (this.traceElement) this.traceElement.textContent = '[]';
    this.render();
  }

  private connectInputs(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.shell.addEventListener('click', this.onButtonClick);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    this.pointerDown = { id: event.pointerId, x: event.clientX, y: event.clientY };
    this.canvas.setPointerCapture(event.pointerId);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.pointerDown || this.pointerDown.id !== event.pointerId) return;
    event.preventDefault();
    const moved = Math.hypot(event.clientX - this.pointerDown.x, event.clientY - this.pointerDown.y);
    this.pointerDown = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    if (moved > 8) return;
    this.dispatchIntent(normalizeWorldTapIntent(event, (clientX, clientY) => this.renderer.clientToWorld(clientX, clientY)));
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.pointerDown?.id === event.pointerId) this.pointerDown = null;
  };

  private readonly onButtonClick = (event: MouseEvent): void => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button');
    if (!button || !this.shell.contains(button)) return;
    const mode = button.dataset.g1Mode as PlayerCommandMode | undefined;
    if (mode) this.dispatchIntent({ kind: 'SET_MODE', mode });
    const action = button.dataset.g1Action;
    if (action === 'HOLD') this.dispatchIntent({ kind: 'ISSUE_HOLD' });
    if (action === 'RETREAT') this.dispatchIntent({ kind: 'ISSUE_RETREAT' });
    if (action === 'RESET') this.dispatchIntent({ kind: 'RESET_FIXTURE' });
    if (action === 'EXPORT') this.exportEvidence();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === '1') this.dispatchIntent({ kind: 'SET_MODE', mode: 'SELECT' });
    if (event.key === '2') this.dispatchIntent({ kind: 'SET_MODE', mode: 'MOVE' });
    if (event.key === '3') this.dispatchIntent({ kind: 'SET_MODE', mode: 'ATTACK' });
    if (event.key.toLowerCase() === 'h') this.dispatchIntent({ kind: 'ISSUE_HOLD' });
    if (event.key.toLowerCase() === 'r' && !event.ctrlKey && !event.metaKey) this.dispatchIntent({ kind: 'ISSUE_RETREAT' });
    if (event.key.toLowerCase() === 'e') this.exportEvidence();
  };

  private dispatchIntent(intent: PlayerIntent): void {
    this.controller.handleIntent(intent);
    this.render();
  }

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    const deltaMs = Math.min(MAX_FRAME_MS, Math.max(0, now - this.previousFrameTime));
    this.previousFrameTime = now;
    this.accumulatorMs += deltaMs;
    const fixedStepMs = VILLAGE_CONTROL_FIXTURE.fixedStepSeconds * 1000;
    while (this.accumulatorMs >= fixedStepMs) {
      this.simulation.step(VILLAGE_CONTROL_FIXTURE.fixedStepSeconds);
      const results = this.simulation.drainCommandResults();
      if (results.length > 0) {
        this.controller.consumeResults(results);
        this.recordResults(results);
      }
      if (this.simulation.getSnapshot().tick % 2 === 0) this.recordRuntimeSample();
      this.accumulatorMs -= fixedStepMs;
    }
    this.render();
    this.animationFrame = window.requestAnimationFrame(this.frame);
  };

  private recordResults(results: readonly CommandResult[]): void {
    for (const result of results) {
      this.lastResult = result;
      this.commandLog.push(
        `[T${result.appliedTick.toString().padStart(4, '0')}] ${result.accepted ? 'ACCEPT' : 'REJECT'} `
        + `${result.commandId} · ${result.reasonCode} · ${result.debugMessage}`,
      );
    }
    if (this.commandLog.length > MAX_LOG_ENTRIES) this.commandLog.splice(0, this.commandLog.length - MAX_LOG_ENTRIES);
  }

  private render(): void {
    if (!this.renderer || !this.controller || !this.simulation) return;
    const snapshot = this.simulation.getSnapshot();
    const interaction = this.controller.getInteractionState();
    const selected = interaction.selectedSquadId
      ? snapshot.squads.find((squad) => squad.squadId === interaction.selectedSquadId)
      : undefined;
    this.renderer.render(this.toScene(snapshot, interaction.selectedSquadId));
    this.canvas.dataset.mode = interaction.mode;
    this.tickValue.textContent = snapshot.tick.toString();
    this.elapsedValue.textContent = `${(snapshot.tick * snapshot.fixedStepSeconds).toFixed(2)}s`;
    this.selectedValue.textContent = selected?.squadId ?? 'NONE';
    this.orderValue.textContent = selected?.order ?? '—';
    this.roleValue.textContent = selected?.role.toUpperCase() ?? '—';
    this.hpValue.textContent = selected ? `${Math.ceil(selected.hp)} / ${selected.maxHp}` : '—';
    this.positionValue.textContent = selected ? `${selected.position.x.toFixed(1)}, ${selected.position.y.toFixed(1)}` : '—';
    this.targetValue.textContent = selected?.target?.squadId ?? (selected?.holdAnchor ? 'HOLD ANCHOR' : '—');
    this.resultValue.textContent = this.lastResult
      ? `${this.lastResult.reasonCode} · T${this.lastResult.appliedTick}`
      : 'NO COMMAND RESULT';
    this.resultValue.dataset.accepted = this.lastResult?.accepted ? 'true' : 'false';
    this.logElement.textContent = this.commandLog.length > 0 ? this.commandLog.join('\n') : '[READY] Select a BLUE squad on the battlefield.';
    this.logElement.scrollTop = this.logElement.scrollHeight;
    this.modeButtons.forEach((button) => button.classList.toggle('active', button.dataset.g1Mode === interaction.mode));
    const canOrder = Boolean(selected?.alive);
    this.holdButton.disabled = !canOrder;
    this.retreatButton.disabled = !canOrder;
  }

  private recordRuntimeSample(): void {
    const snapshot = this.simulation.getSnapshot();
    const selectedId = this.controller.getInteractionState().selectedSquadId;
    const selected = selectedId ? snapshot.squads.find((squad) => squad.squadId === selectedId) : undefined;
    const target = selected?.target
      ? snapshot.squads.find((squad) => squad.squadId === selected.target?.squadId)
      : undefined;
    this.runtimeTrace.push({
      tick: snapshot.tick,
      selectedSquadId: selected?.squadId ?? null,
      order: selected?.order ?? null,
      position: selected ? { ...selected.position } : null,
      hp: selected?.hp ?? null,
      targetSquadId: selected?.target?.squadId ?? null,
      targetHp: target?.hp ?? null,
      targetAlive: target?.alive ?? null,
      lastResultCode: this.lastResult?.reasonCode ?? null,
    });
    if (this.runtimeTrace.length > 900) this.runtimeTrace.shift();
    this.traceElement.textContent = JSON.stringify(this.runtimeTrace);
  }

  private exportEvidence(): void {
    const snapshot = this.simulation.getSnapshot();
    const selectedId = this.controller.getInteractionState().selectedSquadId;
    const selected = selectedId ? snapshot.squads.find((squad) => squad.squadId === selectedId) : undefined;
    if (!selected) return;
    const filenames: Record<string, string> = {
      IDLE: '01_SELECT.png',
      MOVING: '02_MOVE.png',
      ATTACKING: '03_ATTACK.png',
      HOLDING: '04_HOLD.png',
      RETREATING: '05_RETREAT.png',
    };
    const filename = filenames[selected.order];
    if (!filename) return;
    this.canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    }, 'image/png');
  }

  private toScene(snapshot: Readonly<VillageControlState>, selectedSquadId: string | null): G1DebugSceneView {
    return {
      tick: snapshot.tick,
      width: VILLAGE_CONTROL_FIXTURE.map.bounds.width,
      height: VILLAGE_CONTROL_FIXTURE.map.bounds.height,
      obstacles: VILLAGE_CONTROL_FIXTURE.map.obstacles.map((obstacle) => ({ points: obstacle.points })),
      rally: VILLAGE_CONTROL_FIXTURE.blueRally,
      enemyArea: { center: VILLAGE_CONTROL_FIXTURE.redRally, radius: 78 },
      selectedSquadId,
      squads: snapshot.squads.map((squad) => ({
        id: squad.squadId,
        faction: squad.faction === 'BLUE' ? 'player' : 'enemy',
        role: squad.role,
        position: squad.position,
        hp: squad.hp,
        maxHp: squad.maxHp,
        alive: squad.alive,
        order: squad.order,
        destination: squad.path.at(-1) ?? null,
        holdAnchor: squad.holdAnchor,
        attackTargetId: squad.target?.squadId ?? null,
      })),
    };
  }

  private createShell(): HTMLElement {
    const shell = document.createElement('main');
    shell.className = 'g1-debug-shell';
    shell.dataset.testid = 'g1-debug-app';
    shell.innerHTML = `
      <header class="g1-debug-header">
        <span class="g1-debug-badge">G1 DEBUG ONLY</span>
        <div class="g1-debug-title"><strong>Village Control Fixture</strong><small>PLAYER CONTROLS · no Capture · no AI · no Siege dependency</small></div>
        <div class="g1-debug-clock"><span>FIXED STEP</span><span>TICK</span><b>50 ms</b><b data-g1-tick data-testid="g1-tick">0</b><span></span><b data-g1-elapsed>0.00s</b></div>
      </header>
      <section class="g1-debug-content">
        <div class="g1-debug-stage">
          <span class="g1-debug-stage-label">BLUE: player-controlled · RED: static test targets · click BLUE squad to SELECT</span>
          <canvas data-g1-canvas data-testid="g1-canvas" width="960" height="540" aria-label="G1 Village Control debug fixture"></canvas>
        </div>
        <aside class="g1-debug-panel">
          <section class="g1-debug-stat-card"><span>SELECTED SQUAD</span><strong data-g1-selected data-testid="g1-selected">NONE</strong>
            <div class="g1-debug-stat-grid"><div><small>ROLE</small><b data-g1-role>—</b></div><div><small>ORDER</small><b data-g1-order data-testid="g1-order">—</b></div><div><small>HP</small><b data-g1-hp data-testid="g1-hp">—</b></div><div><small>POSITION</small><b data-g1-position data-testid="g1-position">—</b></div><div><small>TARGET</small><b data-g1-target data-testid="g1-target">—</b></div><div><small>FACTION</small><b>BLUE</b></div></div>
          </section>
          <section class="g1-debug-stat-card"><span>LAST COMMAND RESULT</span><strong class="g1-debug-result" data-g1-result data-accepted="false" data-testid="g1-result">NO COMMAND RESULT</strong></section>
          <section><span class="g1-debug-log-title">BOUNDED COMMAND LOG</span><pre class="g1-debug-log" data-g1-log data-testid="g1-log"></pre></section>
        </aside>
      </section>
      <footer class="g1-debug-footer" aria-label="G1 debug commands">
        <button type="button" data-g1-mode="SELECT" data-testid="g1-select">SELECT <small>[1]</small></button>
        <button type="button" data-g1-mode="MOVE" data-testid="g1-move">MOVE <small>[2]</small></button>
        <button type="button" data-g1-mode="ATTACK" data-testid="g1-attack">ATTACK <small>[3]</small></button>
        <button type="button" data-g1-action="HOLD" data-testid="g1-hold">HOLD <small>[H]</small></button>
        <button type="button" data-g1-action="RETREAT" data-testid="g1-retreat">RETREAT <small>[R]</small></button>
        <span class="g1-debug-select-hint">SELECT: tap a BLUE squad. MOVE: choose legal ground. ATTACK: choose a RED squad. HOLD and RETREAT apply to the selected squad.</span>
        <button type="button" data-g1-action="EXPORT" data-testid="g1-export">SAVE PNG [E]</button>
        <button class="g1-debug-reset" type="button" data-g1-action="RESET" data-testid="g1-reset">RESET FIXTURE</button>
      </footer>`;
    const trace = document.createElement('pre');
    trace.hidden = true;
    trace.dataset.g1Trace = '';
    trace.dataset.testid = 'g1-trace';
    trace.textContent = '[]';
    shell.append(trace);
    return shell;
  }

  private required<T extends Element = HTMLElement>(selector: string): T {
    const element = this.shell.querySelector<T>(selector);
    if (!element) throw new Error(`G1 debug element not found: ${selector}`);
    return element;
  }
}
