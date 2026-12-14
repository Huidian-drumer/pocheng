import {
  _decorator,
  AnimationClip,
  Camera,
  Component,
  director,
  Material,
  Prefab,
} from 'cc';
import { M1BFastVisualPrototype } from './M1BFastVisualPrototype';

const { ccclass, property } = _decorator;

@ccclass('M1BFastVisualBootstrap')
export class M1BFastVisualBootstrap extends Component {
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

  private prototype: M1BFastVisualPrototype | null = null;

  protected onLoad(): void {
    const scene = director.getScene();
    if (!scene) throw new Error('M1-B Fast Visual Prototype requires an active scene.');
    const camera = scene.getChildByName('Main Camera')?.getComponent(Camera) ?? null;
    if (!camera) throw new Error('M1-B Fast Visual Prototype requires Main Camera.');

    this.prototype = new M1BFastVisualPrototype({
      scene,
      camera,
      wallPrefab: this.wallPrefab,
      stairsPrefab: this.stairsPrefab,
      cratePrefab: this.cratePrefab,
      wagonPrefab: this.wagonPrefab,
      fencePrefab: this.fencePrefab,
      swordPrefab: this.swordPrefab,
      shieldPrefab: this.shieldPrefab,
      bowPrefab: this.bowPrefab,
      baseCharacterLod0Prefab: this.baseCharacterLod0Prefab,
      baseCharacterLod1Prefab: this.baseCharacterLod1Prefab,
      baseCharacterLod2Prefab: this.baseCharacterLod2Prefab,
      rangerOutfitPrefab: this.rangerOutfitPrefab,
      treeCommonPrefab: this.treeCommonPrefab,
      treePinePrefab: this.treePinePrefab,
      treeTwistedPrefab: this.treeTwistedPrefab,
      rock1Prefab: this.rock1Prefab,
      rock2Prefab: this.rock2Prefab,
      rock3Prefab: this.rock3Prefab,
      anvilPrefab: this.anvilPrefab,
      barrelPrefab: this.barrelPrefab,
      bucketPrefab: this.bucketPrefab,
      woodenCratePrefab: this.woodenCratePrefab,
      ropePrefab: this.ropePrefab,
      actionClips: this.actionClips,
      outfitActionClips: this.outfitActionClips,
      matGrass: this.matGrass,
      matDirt: this.matDirt,
      matStone: this.matStone,
      matWood: this.matWood,
      matIron: this.matIron,
      matBlueCloth: this.matBlueCloth,
      matRedCloth: this.matRedCloth,
      matWater: this.matWater,
    });
    this.prototype.start();
  }

  protected update(dt: number): void {
    this.prototype?.update(dt);
  }

  protected onDestroy(): void {
    this.prototype?.destroy();
    this.prototype = null;
  }
}
