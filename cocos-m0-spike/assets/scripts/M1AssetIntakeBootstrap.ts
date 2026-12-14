import {
  _decorator,
  AnimationClip,
  assetManager,
  Camera,
  Component,
  Director,
  director,
  game,
  ImageAsset,
  instantiate,
  LOD,
  LODGroup,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  Prefab,
  primitives,
  SkeletalAnimation,
  Texture2D,
  utils,
  Vec3,
} from 'cc';

const { ccclass, property } = _decorator;

type IntakeView = 'overview' | 'environment' | 'character' | 'animation' | 'scale' | 'materials' | 'envlod' | 'charlod';
type CharacterAction = 'Idle' | 'Walk' | 'Attack' | 'Hit' | 'Death';

interface IntakeSnapshot {
  ready: boolean;
  gateStatus: string;
  importedModels: number;
  sourcePackages: string[];
  unavailable: string[];
  materials: string[];
  fps: number;
  drawCalls: number;
  triangles: number;
  textureAssets: number;
  textureMemoryBytes: number | null;
  view: IntakeView;
  blenderVersion: string;
  characterLoaded: boolean;
  outfitLoaded: boolean;
  actions: string[];
  currentAction: CharacterAction;
  environmentLod: number;
  characterLod: number;
}

interface IntakeDebugApi {
  view(name: IntakeView): void;
  action(name: CharacterAction): void;
  lod(kind: 'environment' | 'character', level: number): void;
  capture(name: string): void;
  snapshot(): IntakeSnapshot;
}

declare global {
  interface Window {
    __M1_ASSET_INTAKE__?: IntakeDebugApi;
  }
}

@ccclass('M1AssetIntakeBootstrap')
export class M1AssetIntakeBootstrap extends Component {
  @property(Prefab) public wallPrefab: Prefab | null = null;
  @property(Prefab) public stairsPrefab: Prefab | null = null;
  @property(Prefab) public cratePrefab: Prefab | null = null;
  @property(Prefab) public wagonPrefab: Prefab | null = null;
  @property(Prefab) public fencePrefab: Prefab | null = null;
  @property(Prefab) public swordPrefab: Prefab | null = null;
  @property(Prefab) public shieldPrefab: Prefab | null = null;
  @property(Prefab) public bowPrefab: Prefab | null = null;
  @property(Prefab) public wallLod1Prefab: Prefab | null = null;
  @property(Prefab) public wallLod2Prefab: Prefab | null = null;
  @property(Prefab) public baseCharacterLod0Prefab: Prefab | null = null;
  @property(Prefab) public baseCharacterLod1Prefab: Prefab | null = null;
  @property(Prefab) public baseCharacterLod2Prefab: Prefab | null = null;
  @property(Prefab) public rangerOutfitPrefab: Prefab | null = null;
  @property(Prefab) public animationLibraryPrefab: Prefab | null = null;
  @property(Prefab) public treeCommonPrefab: Prefab | null = null;
  @property(Prefab) public treePinePrefab: Prefab | null = null;
  @property(Prefab) public treeTwistedPrefab: Prefab | null = null;
  @property(Prefab) public rock1Prefab: Prefab | null = null;
  @property(Prefab) public rock2Prefab: Prefab | null = null;
  @property(Prefab) public rock3Prefab: Prefab | null = null;
  @property(Prefab) public anvilPrefab: Prefab | null = null;
  @property(Prefab) public barrelPrefab: Prefab | null = null;
  @property(Prefab) public bucketPrefab: Prefab | null = null;
  @property(Prefab) public woodenCratePrefab: Prefab | null = null;
  @property(Prefab) public ropePrefab: Prefab | null = null;
  @property([AnimationClip]) public actionClips: AnimationClip[] = [];
  @property([AnimationClip]) public outfitActionClips: AnimationClip[] = [];

  @property(Material) public matGrass: Material | null = null;
  @property(Material) public matDirt: Material | null = null;
  @property(Material) public matStone: Material | null = null;
  @property(Material) public matWood: Material | null = null;
  @property(Material) public matIron: Material | null = null;
  @property(Material) public matBlueCloth: Material | null = null;
  @property(Material) public matRedCloth: Material | null = null;
  @property(Material) public matWater: Material | null = null;

  private camera: Camera | null = null;
  private root: Node | null = null;
  private hud: HTMLDivElement | null = null;
  private fps = 0;
  private frameCount = 0;
  private frameElapsed = 0;
  private currentView: IntakeView = 'overview';
  private currentAction: CharacterAction = 'Idle';
  private environmentLod = 0;
  private characterLod = 0;
  private environmentLodGroup: LODGroup | null = null;
  private characterLodGroup: LODGroup | null = null;
  private animators: SkeletalAnimation[] = [];
  private characterLoaded = false;
  private outfitLoaded = false;
  private ready = false;

  protected onLoad(): void {
    const scene = director.getScene();
    if (!scene) throw new Error('M1 Asset Intake requires an active scene.');
    this.camera = scene.getChildByName('Main Camera')?.getComponent(Camera) ?? null;
    if (!this.camera) throw new Error('M1 Asset Intake requires Main Camera.');

    this.root = new Node('M1-Asset-Intake-Display');
    this.root.parent = scene;
    this.buildGround();
    this.buildScaleGauge();
    this.buildImportedSamples();
    this.buildResumeSamples();
    this.createHud();
    this.installDebugApi();
    this.applyView('overview');
    this.playAction('Idle');
    this.ready = true;
    this.publishSnapshot();
  }

  protected update(dt: number): void {
    this.frameCount += 1;
    this.frameElapsed += dt;
    if (this.frameElapsed >= 1) {
      this.fps = Math.round(this.frameCount / this.frameElapsed);
      this.frameCount = 0;
      this.frameElapsed = 0;
      this.publishSnapshot();
      this.updateHudMetrics();
    }
  }

  protected onDestroy(): void {
    this.hud?.remove();
    if (typeof window !== 'undefined') delete window.__M1_ASSET_INTAKE__;
  }

  private buildGround(): void {
    if (!this.root || !this.matGrass || !this.matDirt || !this.matStone) return;
    this.primitive('Ground', primitives.box({ width: 22, height: 0.22, length: 13 }), this.matGrass, new Vec3(0, -0.12, 0));
    this.primitive('Center-Inspection-Lane', primitives.box({ width: 3.6, height: 0.04, length: 12 }), this.matDirt, new Vec3(0, 0.02, 0));
    for (const x of [-6.1, 0, 6.1]) {
      this.primitive(`Inspection-Plinth-${x}`, primitives.box({ width: 5.2, height: 0.26, length: 4.7 }), this.matStone, new Vec3(x, 0.12, 0));
    }
  }

  private buildScaleGauge(): void {
    if (!this.root || !this.matBlueCloth || !this.matStone) return;
    const gauge = new Node('Scale-Gauge-Soldier-1.00');
    gauge.parent = this.root;
    gauge.setPosition(-7.35, 0.25, -0.9);
    const body = this.primitive('Gauge-Body', primitives.cylinder(0.19, 0.23, 0.68, { radialSegments: 10 }), this.matBlueCloth, new Vec3(0, 0.34, 0), gauge);
    body.setRotationFromEuler(0, 0, 0);
    this.primitive('Gauge-Head', primitives.sphere(0.16, { segments: 10 }), this.matBlueCloth, new Vec3(0, 0.84, 0), gauge);
    this.primitive('Gauge-Base', primitives.cylinder(0.34, 0.34, 0.06, { radialSegments: 20 }), this.matStone, new Vec3(0, -0.03, 0), gauge);
  }

  private buildImportedSamples(): void {
    if (!this.root || !this.matStone || !this.matWood || !this.matIron) return;

    this.spawn(this.stairsPrefab, 'A01-Stairs-LOD0', new Vec3(1.45, 0.26, 1.05), this.matStone, new Vec3(0.9, 0.9, 0.9), 180);
    this.spawn(this.cratePrefab, 'A01-Crate-LOD0', new Vec3(5.0, 0.26, -1.25), this.matWood, new Vec3(0.9, 0.9, 0.9));
    this.spawn(this.wagonPrefab, 'A01-Wagon-LOD0', new Vec3(6.25, 0.26, 0.7), this.matWood, new Vec3(0.72, 0.72, 0.72), -25);
    this.spawn(this.fencePrefab, 'A01-Fence-LOD0', new Vec3(7.2, 0.26, -1.35), this.matIron, new Vec3(0.65, 0.65, 0.65), 18);

    this.spawn(this.swordPrefab, 'A06-Sword-LOD0', new Vec3(-6.15, 0.62, 0.15), this.matIron, new Vec3(0.18, 0.18, 0.18), 0, new Vec3(0, 0, 35));
    this.spawn(this.shieldPrefab, 'A06-Shield-LOD0', new Vec3(-5.25, 0.58, 0.25), this.matIron, new Vec3(0.32, 0.32, 0.32), 90);
    this.spawn(this.bowPrefab, 'A06-Bow-LOD0', new Vec3(-6.0, 0.55, 1.2), this.matWood, new Vec3(0.28, 0.28, 0.28), 0, new Vec3(0, 0, 75));
  }

  private buildResumeSamples(): void {
    if (!this.root || !this.matStone) return;

    this.environmentLodGroup = this.createLodGroup(
      'A01-Wall-Real-LODGroup',
      [this.wallPrefab, this.wallLod1Prefab, this.wallLod2Prefab],
      new Vec3(-0.45, 0.26, -2.55),
      this.matStone,
    );

    this.characterLodGroup = this.createLodGroup(
      'A04-Base-Character-Real-LODGroup',
      [this.baseCharacterLod0Prefab, this.baseCharacterLod1Prefab, this.baseCharacterLod2Prefab],
      new Vec3(-6.2, 0.26, -0.35),
      undefined,
      true,
    );
    this.characterLoaded = this.characterLodGroup !== null;

    const outfit = this.spawnNative(this.rangerOutfitPrefab, 'A05-Ranger-Outfit-Test', new Vec3(-3.9, 0.26, -0.35), 0);
    this.outfitLoaded = outfit !== null;
    if (outfit) this.setupAnimator(outfit, this.outfitActionClips);

    this.spawnNative(this.treeCommonPrefab, 'A02-Tree-Common', new Vec3(4.1, 0.26, -3.7), -12);
    this.spawnNative(this.treePinePrefab, 'A02-Tree-Pine', new Vec3(6.6, 0.26, -4.1), 20);
    this.spawnNative(this.treeTwistedPrefab, 'A02-Tree-Twisted', new Vec3(9.0, 0.26, -3.55), -30);
    this.spawnNative(this.rock1Prefab, 'A02-Rock-01', new Vec3(3.8, 0.26, -1.95), 14);
    this.spawnNative(this.rock2Prefab, 'A02-Rock-02', new Vec3(5.15, 0.26, -2.05), -22);
    this.spawnNative(this.rock3Prefab, 'A02-Rock-03', new Vec3(6.55, 0.26, -1.85), 35);

    this.spawnNative(this.anvilPrefab, 'A03-Anvil', new Vec3(3.75, 0.26, 2.35), -18);
    this.spawnNative(this.barrelPrefab, 'A03-Barrel', new Vec3(5.1, 0.26, 2.45), 12);
    this.spawnNative(this.bucketPrefab, 'A03-Bucket', new Vec3(6.2, 0.26, 2.35), -8);
    this.spawnNative(this.woodenCratePrefab, 'A03-Wooden-Crate', new Vec3(7.15, 0.26, 2.35), 18);
    this.spawnNative(this.ropePrefab, 'A03-Rope', new Vec3(8.25, 0.29, 2.35), 0);

    const animationLibrary = this.spawnNative(this.animationLibraryPrefab, 'A07-InPlace-Animation-Library', new Vec3(0, -20, 0), 0);
    if (animationLibrary) animationLibrary.active = false;
    this.refreshAnimators();
  }

  private createLodGroup(
    name: string,
    prefabs: Array<Prefab | null>,
    position: Vec3,
    material?: Material,
    animated = false,
  ): LODGroup | null {
    if (!this.root || prefabs.some((prefab) => !prefab)) return null;
    const groupNode = new Node(name);
    groupNode.parent = this.root;
    groupNode.setPosition(position);
    const lods = prefabs.map((prefab, index) => {
      const instance = instantiate(prefab as Prefab);
      instance.name = `${name}-LOD${index}`;
      instance.parent = groupNode;
      instance.setPosition(Vec3.ZERO);
      this.configureRenderers(instance, material);
      if (animated) this.setupAnimator(instance, this.actionClips);
      const lod = new LOD();
      lod.screenUsagePercentage = [0.16, 0.055, 0.008][index];
      lod.renderers = instance.getComponentsInChildren(MeshRenderer);
      return lod;
    });
    const group = groupNode.addComponent(LODGroup);
    group.objectSize = name.includes('Wall') ? 3 : 1;
    group.LODs = lods;
    group.forceLOD(0);
    return group;
  }

  private spawnNative(prefab: Prefab | null, name: string, position: Vec3, yaw = 0): Node | null {
    if (!prefab || !this.root) return null;
    const instance = instantiate(prefab);
    instance.name = name;
    instance.parent = this.root;
    instance.setPosition(position);
    if (yaw !== 0) instance.setRotationFromEuler(0, yaw, 0);
    this.configureRenderers(instance);
    return instance;
  }

  private configureRenderers(instance: Node, material?: Material): void {
    for (const renderer of instance.getComponentsInChildren(MeshRenderer)) {
      if (material) {
        const slots = Math.max(1, renderer.materials.length);
        for (let i = 0; i < slots; i += 1) renderer.setMaterial(material, i);
      }
      renderer.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON;
      renderer.receiveShadow = true;
    }
  }

  private refreshAnimators(): void {
    if (!this.root) return;
    this.animators = this.root.getComponentsInChildren(SkeletalAnimation);
  }

  private setupAnimator(instance: Node, clips: AnimationClip[]): void {
    const animator = instance.getComponent(SkeletalAnimation) ?? instance.addComponent(SkeletalAnimation);
    animator.useBakedAnimation = true;
    const actionNames: CharacterAction[] = ['Idle', 'Walk', 'Attack', 'Hit', 'Death'];
    clips.forEach((clip, index) => {
      if (clip && actionNames[index]) clip.name = `ANIM_${actionNames[index]}`;
    });
    animator.clips = clips;
    const idle = clips.find((clip) => clip.name.toLowerCase().includes('idle')) ?? null;
    animator.defaultClip = idle;
  }

  private playAction(action: CharacterAction): void {
    this.currentAction = action;
    const needle = action.toLowerCase();
    for (const animator of this.animators) {
      const clip = animator.clips.find((candidate) => candidate && candidate.name.toLowerCase().includes(needle));
      if (clip) animator.play(clip.name);
    }
    this.updateHudMetrics();
    this.publishSnapshot();
  }

  private setLod(kind: 'environment' | 'character', level: number): void {
    const normalized = Math.max(-1, Math.min(2, Math.trunc(level)));
    if (kind === 'environment') {
      this.environmentLod = normalized;
      this.environmentLodGroup?.forceLOD(normalized);
    } else {
      this.characterLod = normalized;
      this.characterLodGroup?.forceLOD(normalized);
    }
    this.updateHudMetrics();
    this.publishSnapshot();
  }

  private spawn(
    prefab: Prefab | null,
    name: string,
    position: Vec3,
    material: Material,
    scale: Vec3,
    yaw = 0,
    euler?: Vec3,
  ): void {
    if (!prefab || !this.root) return;
    const instance = instantiate(prefab);
    instance.name = name;
    instance.parent = this.root;
    instance.setPosition(position);
    instance.setScale(scale);
    if (euler) instance.setRotationFromEuler(euler);
    else if (yaw !== 0) instance.setRotationFromEuler(0, yaw, 0);
    for (const renderer of instance.getComponentsInChildren(MeshRenderer)) {
      const slots = Math.max(1, renderer.materials.length);
      for (let i = 0; i < slots; i += 1) renderer.setMaterial(material, i);
      renderer.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON;
      renderer.receiveShadow = true;
    }
  }

  private primitive(
    name: string,
    geometry: primitives.IGeometry,
    material: Material,
    position: Vec3,
    parent = this.root,
  ): Node {
    const node = new Node(name);
    node.parent = parent;
    node.setPosition(position);
    const meshRenderer = node.addComponent(MeshRenderer);
    meshRenderer.mesh = utils.MeshUtils.createMesh(geometry) as Mesh;
    meshRenderer.setMaterial(material, 0);
    meshRenderer.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON;
    meshRenderer.receiveShadow = true;
    return node;
  }

  private applyView(name: IntakeView): void {
    if (!this.camera) return;
    this.currentView = name;
    const target = new Vec3();
    switch (name) {
      case 'environment':
        this.camera.node.setPosition(4.3, 5.3, 10.8);
        target.set(4.7, 1.25, -0.8);
        break;
      case 'character':
        this.camera.node.setPosition(-5.0, 2.8, 5.2);
        target.set(-5.0, 0.95, -0.35);
        this.playAction('Idle');
        break;
      case 'animation':
        this.camera.node.setPosition(-5.0, 2.6, 4.6);
        target.set(-5.0, 0.95, -0.35);
        this.playAction('Attack');
        break;
      case 'envlod':
        this.camera.node.setPosition(-0.4, 3.7, 5.2);
        target.set(-0.4, 1.25, -2.55);
        break;
      case 'charlod':
        this.camera.node.setPosition(-6.2, 2.55, 4.2);
        target.set(-6.2, 0.95, -0.35);
        this.playAction('Walk');
        break;
      case 'scale':
        this.camera.node.setPosition(-3.3, 4.2, 9.4);
        target.set(-2.7, 1.0, -0.6);
        break;
      case 'materials':
        this.camera.node.setPosition(2.3, 5.1, 10.8);
        target.set(1.8, 1.0, 0);
        break;
      default:
        this.camera.node.setPosition(0, 7.8, 15.8);
        target.set(0, 0.9, 0);
        break;
    }
    this.camera.node.lookAt(target);
    this.camera.fov = name === 'overview' ? 48 : 39;
    this.updateHudMetrics();
    this.publishSnapshot();
  }

  private createHud(): void {
    if (typeof document === 'undefined') return;
    const style = document.createElement('style');
    style.dataset.m1AssetIntake = 'true';
    style.textContent = `
      html,body{margin:0!important;width:100%!important;height:100%!important;overflow:hidden!important;background:#101515!important}
      h1.header,p.footer{display:none!important}
      #GameDiv,#Cocos3dGameContainer{width:100vw!important;height:100vh!important;margin:0!important}
      #GameCanvas{width:100%!important;height:100%!important}
      #m1-asset-intake-hud{position:fixed;inset:0;pointer-events:none;font-family:Inter,Segoe UI,sans-serif;color:#eef4ed;text-shadow:0 1px 2px #0008}
      #m1-asset-intake-hud .top{position:absolute;left:24px;right:24px;top:20px;display:flex;justify-content:space-between;gap:20px}
      #m1-asset-intake-hud .card{background:#13201ee6;border:1px solid #9fb49a66;border-radius:10px;padding:12px 16px;box-shadow:0 8px 24px #0007;backdrop-filter:blur(4px)}
      #m1-asset-intake-hud h1{font-size:20px;letter-spacing:.08em;margin:0 0 5px;color:#f3dfb4}
      #m1-asset-intake-hud .sub{font-size:12px;color:#c8d4c4}
      #m1-asset-intake-hud .gate{color:#ffc07a;font-weight:700}
      #m1-asset-intake-hud .labels{position:absolute;left:7%;right:7%;bottom:72px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;text-align:center}
      #m1-asset-intake-hud .labels b{display:block;color:#f3dfb4;font-size:14px}
      #m1-asset-intake-hud .labels span{font-size:11px;color:#d5ded2}
      #m1-asset-intake-hud .metrics{position:absolute;left:24px;right:24px;bottom:18px;display:flex;justify-content:space-between;font:12px ui-monospace,Consolas,monospace}
      #m1-asset-intake-hud .controls{position:absolute;top:18px;left:50%;transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;gap:5px;max-width:690px;pointer-events:auto}
      #m1-asset-intake-hud button{border:1px solid #c6d4c088;background:#172522e8;color:#eef4ed;border-radius:6px;padding:7px 10px;font:11px ui-monospace,Consolas,monospace;cursor:pointer}
      #m1-asset-intake-hud button:hover{background:#2a403a}
      #m1-asset-intake-hud .warning{color:#ffca8d}
    `;
    document.head.appendChild(style);
    const hud = document.createElement('div');
    hud.id = 'm1-asset-intake-hud';
    hud.innerHTML = `
      <div class="top">
        <div class="card"><h1>M1-A1 · ASSET INTAKE LAB</h1><div class="sub">独立导入陈列场景 · 非 MAP-01 正式视觉切片</div></div>
        <div class="card"><div class="gate">RESUME VALIDATION · FREE STANDARD</div><div class="sub">Blender 4.5.14 · A02/A03/A04/A05/A07 · In-Place animation</div></div>
      </div>
      <div class="controls card">
        <button data-view="overview">OVERVIEW</button><button data-view="environment">ENV</button><button data-view="character">CHAR</button><button data-view="animation">ANIM</button><button data-view="scale">SCALE</button><button data-view="materials">MATERIAL</button><button data-view="envlod">ENV LOD</button><button data-view="charlod">CHAR LOD</button><button data-action="Idle">IDLE</button><button data-action="Walk">WALK</button><button data-action="Attack">ATK</button><button data-action="Hit">HIT</button><button data-action="Death">DEATH</button><button data-lod="0">LOD0</button><button data-lod="1">LOD1</button><button data-lod="2">LOD2</button><button id="m1-capture">CAPTURE</button>
      </div>
      <div class="labels">
        <div class="card"><b>LEFT · CHARACTER / GEAR</b><span>A04 真实骨骼人物 + A05 Ranger Outfit + A06 武器</span></div>
        <div class="card"><b>MIDDLE · ENVIRONMENT</b><span>A01 城墙真实 LOD0/1/2 · 56/36/19 tris</span></div>
        <div class="card"><b>RIGHT · NATURE / PROPS</b><span>A02 3树+3岩石 · A03 5件 C 据点候选道具</span></div>
      </div>
      <div class="metrics card"><span id="m1-view">VIEW overview</span><span id="m1-metrics">measuring...</span><span class="warning">FREE STANDARD ONLY · NO SOURCE PACK</span></div>
    `;
    document.body.appendChild(hud);
    this.hud = hud;
    for (const button of Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-view]'))) {
      button.addEventListener('click', () => this.applyView(button.dataset.view as IntakeView));
    }
    for (const button of Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-action]'))) {
      button.addEventListener('click', () => this.playAction(button.dataset.action as CharacterAction));
    }
    for (const button of Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-lod]'))) {
      button.addEventListener('click', () => {
        const kind = this.currentView === 'envlod' ? 'environment' : 'character';
        this.setLod(kind, Number(button.dataset.lod));
      });
    }
    hud.querySelector('#m1-capture')?.addEventListener('click', () => {
      const names: Record<IntakeView, string> = {
        overview: '01_ASSET_INTAKE_SCENE.png',
        environment: '02_ENVIRONMENT_SAMPLE.png',
        character: '03_CHARACTER_BASE_SAMPLE.png',
        animation: '04_CHARACTER_ANIMATION_TEST.png',
        scale: '05_SCALE_COMPARISON.png',
        materials: '06_MATERIAL_NORMALIZATION.png',
        envlod: '07_LOD_TEST_ENVIRONMENT.png',
        charlod: '07_LOD_TEST_CHARACTER.png',
      };
      this.capture(names[this.currentView]);
    });
  }

  private updateHudMetrics(): void {
    if (!this.hud) return;
    const snapshot = this.snapshot();
    const view = this.hud.querySelector('#m1-view');
    const metrics = this.hud.querySelector('#m1-metrics');
    if (view) view.textContent = `VIEW ${snapshot.view} · ${snapshot.currentAction} · ENV LOD${snapshot.environmentLod} · CHAR LOD${snapshot.characterLod}`;
    const memory = snapshot.textureMemoryBytes === null ? 'N/A' : `${(snapshot.textureMemoryBytes / 1048576).toFixed(2)}MB`;
    if (metrics) metrics.textContent = `FPS ${snapshot.fps} · DC ${snapshot.drawCalls} · TRIS ${snapshot.triangles} · TEX ${snapshot.textureAssets} · TEXMEM ${memory}`;
  }

  private installDebugApi(): void {
    if (typeof window === 'undefined') return;
    window.__M1_ASSET_INTAKE__ = {
      view: (name) => this.applyView(name),
      action: (name) => this.playAction(name),
      lod: (kind, level) => this.setLod(kind, level),
      capture: (name) => this.capture(name),
      snapshot: () => this.snapshot(),
    };
  }

  private capture(name: string): void {
    if (typeof document === 'undefined' || typeof fetch === 'undefined') return;
    if (!/^0[1-8]_[A-Z0-9_]+\.png$/.test(name)) throw new Error('Invalid M1 evidence filename.');
    director.once(Director.EVENT_AFTER_DRAW, () => {
      const canvas = game.canvas as HTMLCanvasElement | null;
      if (!canvas?.toBlob) return;
      canvas.toBlob((blob) => {
        if (blob) void fetch(`/__capture?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
      }, 'image/png');
    });
  }

  private snapshot(): IntakeSnapshot {
    const device = director.root?.device as unknown as { numDrawCalls?: number; numTris?: number } | undefined;
    let textureAssets = 0;
    let textureMemoryBytes = 0;
    assetManager.assets.forEach((asset) => {
      if (asset instanceof Texture2D) textureAssets += 1;
      if (asset instanceof ImageAsset) {
        textureAssets += 1;
        const width = asset.width || 0;
        const height = asset.height || 0;
        textureMemoryBytes += width * height * 4;
      }
    });
    return {
      ready: this.ready,
      gateStatus: 'M1-A1 RESUME VALIDATION',
      importedModels: 27,
      sourcePackages: [
        'A01 Medieval Village MegaKit Standard FREE',
        'A02 Stylized Nature MegaKit Standard FREE',
        'A03 Fantasy Props MegaKit Standard FREE',
        'A04 Universal Base Characters Standard FREE',
        'A05 Modular Character Outfits Fantasy Standard FREE',
        'A06 Modular Weapons FREE',
        'A07 Universal Animation Library Standard FREE',
      ],
      unavailable: [],
      materials: ['MAT_Grass', 'MAT_Dirt', 'MAT_Stone', 'MAT_Wood', 'MAT_Iron', 'MAT_BlueCloth', 'MAT_RedCloth', 'MAT_Water'],
      fps: this.fps,
      drawCalls: device?.numDrawCalls ?? -1,
      triangles: device?.numTris ?? -1,
      textureAssets,
      textureMemoryBytes: textureAssets > 0 ? textureMemoryBytes : null,
      view: this.currentView,
      blenderVersion: '4.5.14 LTS Windows x64',
      characterLoaded: this.characterLoaded,
      outfitLoaded: this.outfitLoaded,
      actions: ['Idle', 'Walk', 'Attack', 'Hit', 'Death'],
      currentAction: this.currentAction,
      environmentLod: this.environmentLod,
      characterLod: this.characterLod,
    };
  }

  private publishSnapshot(): void {
    if (typeof document === 'undefined') return;
    document.body.dataset.m1AssetIntake = JSON.stringify(this.snapshot());
  }
}
