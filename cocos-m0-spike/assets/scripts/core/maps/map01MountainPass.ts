import type { MapDefinition, MapLandmark } from '../mapTypes';

const trees: MapLandmark[] = [
  [75, 95, 22], [120, 130, 27], [170, 82, 19], [1040, 88, 24], [1090, 135, 28],
  [60, 248, 24], [105, 285, 20], [1095, 270, 22], [1132, 315, 26],
  [84, 450, 28], [132, 510, 22], [1040, 472, 24], [1110, 530, 28],
  [200, 560, 20], [985, 585, 21], [260, 420, 18], [940, 420, 18],
].map(([x, y, size], index) => ({
  id: `fortress-tree-${index + 1}`, kind: 'tree' as const, position: { x, y }, size,
  rotation: (index % 6) * 0.23,
}));

export const MAP_01_MOUNTAIN_PASS: MapDefinition = {
  id: 'MAP-01',
  name: '山口要塞',
  subtitle: '一面受敌 · 宽正面攻城 · 多突破点',
  bounds: { width: 1200, height: 675 },
  playableArea: {
    id: 'mountain-pass-basin', label: '山口要塞战场',
    points: [
      { x: 42, y: 46 }, { x: 1158, y: 46 }, { x: 1180, y: 196 }, { x: 1165, y: 590 },
      { x: 1065, y: 650 }, { x: 135, y: 650 }, { x: 35, y: 590 }, { x: 20, y: 196 },
    ],
  },
  obstacles: [
    { id: 'west-cliff', label: '西侧山崖', kind: 'mountain', points: [
      { x: 20, y: 52 }, { x: 195, y: 48 }, { x: 225, y: 126 }, { x: 190, y: 214 },
      { x: 155, y: 318 }, { x: 188, y: 410 }, { x: 142, y: 520 }, { x: 38, y: 584 },
    ] },
    { id: 'east-cliff', label: '东侧山崖', kind: 'mountain', points: [
      { x: 1005, y: 48 }, { x: 1180, y: 52 }, { x: 1162, y: 584 }, { x: 1058, y: 520 },
      { x: 1012, y: 410 }, { x: 1045, y: 318 }, { x: 1010, y: 214 }, { x: 975, y: 126 },
    ] },
    { id: 'west-stream', label: '西侧山涧', kind: 'water', points: [
      { x: 188, y: 354 }, { x: 268, y: 330 }, { x: 350, y: 386 }, { x: 323, y: 425 },
      { x: 244, y: 391 }, { x: 194, y: 406 },
    ] },
    { id: 'east-stream', label: '东侧山涧', kind: 'water', points: [
      { x: 1012, y: 356 }, { x: 932, y: 330 }, { x: 850, y: 386 }, { x: 877, y: 425 },
      { x: 956, y: 391 }, { x: 1006, y: 406 },
    ] },
    { id: 'central-outcrop', label: '中央岩丘', kind: 'rock', points: [
      { x: 538, y: 372 }, { x: 600, y: 350 }, { x: 662, y: 372 }, { x: 674, y: 410 },
      { x: 630, y: 438 }, { x: 570, y: 438 }, { x: 526, y: 410 },
    ] },
  ],
  terrainZones: [
    { id: 'inner-city', label: '要塞内城', kind: 'castle', points: [
      { x: 212, y: 52 }, { x: 988, y: 52 }, { x: 980, y: 188 }, { x: 220, y: 188 },
    ] },
    { id: 'forward-meadow', label: '前沿攻城场', kind: 'meadow', points: [
      { x: 178, y: 220 }, { x: 1022, y: 220 }, { x: 990, y: 505 }, { x: 210, y: 505 },
    ] },
    { id: 'attacker-camp', label: '进攻方主营地', kind: 'supply', points: [
      { x: 270, y: 510 }, { x: 930, y: 510 }, { x: 990, y: 650 }, { x: 210, y: 650 },
    ] },
    { id: 'west-pinewood', label: '西坡林地', kind: 'forest', points: [
      { x: 155, y: 80 }, { x: 238, y: 110 }, { x: 210, y: 550 }, { x: 130, y: 570 },
    ] },
    { id: 'east-pinewood', label: '东坡林地', kind: 'forest', points: [
      { x: 1045, y: 80 }, { x: 962, y: 110 }, { x: 990, y: 550 }, { x: 1070, y: 570 },
    ] },
  ],
  routeHints: [
    { id: 'central-siege-road', label: '中央攻城主路', kind: 'main', width: 92, points: [
      { x: 600, y: 612 }, { x: 600, y: 520 }, { x: 600, y: 465 }, { x: 600, y: 335 }, { x: 600, y: 222 }, { x: 600, y: 150 }, { x: 600, y: 92 },
    ] },
    { id: 'west-assault-road', label: '西侧登墙轴', kind: 'west', width: 66, points: [
      { x: 520, y: 585 }, { x: 505, y: 485 }, { x: 390, y: 350 }, { x: 380, y: 230 }, { x: 390, y: 190 },
    ] },
    { id: 'east-assault-road', label: '东侧突破轴', kind: 'east', width: 58, points: [
      { x: 680, y: 585 }, { x: 700, y: 485 }, { x: 845, y: 350 }, { x: 825, y: 230 }, { x: 820, y: 190 },
    ] },
    { id: 'front-lateral-road', label: '前沿横向转线', kind: 'lateral', width: 54, points: [
      { x: 315, y: 330 }, { x: 465, y: 315 }, { x: 600, y: 335 }, { x: 735, y: 315 }, { x: 885, y: 335 },
    ] },
    { id: 'a-lateral-road', label: 'A据点横向集结', kind: 'lateral', width: 50, points: [
      { x: 410, y: 470 }, { x: 600, y: 465 }, { x: 790, y: 470 },
    ] },
    { id: 'wall-walk-road', label: '连续城墙通道', kind: 'inner', width: 32, points: [
      { x: 235, y: 188 }, { x: 400, y: 188 }, { x: 600, y: 188 }, { x: 815, y: 188 }, { x: 965, y: 188 },
    ] },
  ],
  landmarks: [
    ...trees,
    { id: 'camp-crate-a', kind: 'supply-crate', position: { x: 430, y: 610 }, size: 20 },
    { id: 'camp-crate-b', kind: 'supply-crate', position: { x: 765, y: 585 }, size: 22 },
    { id: 'point-b-rock', kind: 'rock', position: { x: 292, y: 300 }, size: 24 },
    { id: 'point-d-rock', kind: 'rock', position: { x: 918, y: 300 }, size: 20 },
  ],
  labels: [
    { text: '要塞核心', position: { x: 600, y: 82 }, align: 'center' },
    { text: '西侧城墙', position: { x: 360, y: 170 }, align: 'center' },
    { text: '主城门', position: { x: 600, y: 170 }, align: 'center' },
    { text: '东侧城墙', position: { x: 840, y: 170 }, align: 'center' },
    { text: '进攻方主营地', position: { x: 600, y: 648 }, align: 'center' },
  ],
  strongpoints: [
    { id: 'A', label: '前沿主据点', role: '集结 / 治疗 / 有限补员', position: { x: 600, y: 465 }, radius: 58, captureSeconds: 8, healingRate: 14, reinforcementInterval: 3.2, visionRadius: 145 },
    { id: 'B', label: '西侧据点', role: '登墙准备 / 屯兵', position: { x: 355, y: 320 }, radius: 55, captureSeconds: 9, healingRate: 10, reinforcementInterval: 4, visionRadius: 125 },
    { id: 'C', label: '中央攻城阵地', role: '冲车展开 / 主力攻门', position: { x: 600, y: 320 }, radius: 63, captureSeconds: 10, healingRate: 10, reinforcementInterval: 4.2, visionRadius: 130 },
    { id: 'D', label: '东侧据点', role: '小队突破 / 远程支援', position: { x: 845, y: 325 }, radius: 50, captureSeconds: 8, healingRate: 9, reinforcementInterval: 4.4, visionRadius: 120 },
  ],
  wallWalkArea: { id: 'wall-walk', label: '连续城墙层', points: [
    { x: 215, y: 166 }, { x: 985, y: 166 }, { x: 985, y: 210 }, { x: 215, y: 210 },
  ] },
  wallSegments: [
    { id: 'west-outer', label: '西外墙', from: { x: 215, y: 188 }, to: { x: 360, y: 188 }, thickness: 28, height: 34, breachable: false, maxHp: 9999 },
    { id: 'west-breach', label: '西侧可破墙段', from: { x: 360, y: 188 }, to: { x: 440, y: 188 }, thickness: 28, height: 34, breachable: true, maxHp: 850 },
    { id: 'west-inner', label: '西内墙', from: { x: 440, y: 188 }, to: { x: 548, y: 188 }, thickness: 28, height: 34, breachable: false, maxHp: 9999 },
    { id: 'east-inner', label: '东内墙', from: { x: 652, y: 188 }, to: { x: 790, y: 188 }, thickness: 28, height: 34, breachable: false, maxHp: 9999 },
    { id: 'east-breach', label: '东侧可破墙段', from: { x: 790, y: 188 }, to: { x: 862, y: 188 }, thickness: 28, height: 34, breachable: true, maxHp: 760 },
    { id: 'east-outer', label: '东外墙', from: { x: 862, y: 188 }, to: { x: 985, y: 188 }, thickness: 28, height: 34, breachable: false, maxHp: 9999 },
  ],
  wallAccesses: [
    { id: 'west-stairs', kind: 'stairs', side: 'west', groundPosition: { x: 330, y: 145 }, wallPosition: { x: 330, y: 188 } },
    { id: 'east-stairs', kind: 'stairs', side: 'east', groundPosition: { x: 870, y: 145 }, wallPosition: { x: 870, y: 188 } },
    { id: 'west-ladder-1', kind: 'ladder-site', side: 'west', groundPosition: { x: 315, y: 225 }, wallPosition: { x: 315, y: 188 } },
    { id: 'west-ladder-2', kind: 'ladder-site', side: 'west', groundPosition: { x: 470, y: 225 }, wallPosition: { x: 470, y: 188 } },
    { id: 'east-ladder-1', kind: 'ladder-site', side: 'east', groundPosition: { x: 825, y: 225 }, wallPosition: { x: 825, y: 188 } },
    { id: 'west-breach-access', kind: 'breach', side: 'west', groundPosition: { x: 400, y: 205 }, wallPosition: { x: 400, y: 188 }, linkedSegmentId: 'west-breach' },
    { id: 'east-breach-access', kind: 'breach', side: 'east', groundPosition: { x: 826, y: 205 }, wallPosition: { x: 826, y: 188 }, linkedSegmentId: 'east-breach' },
  ],
  gate: { id: 'main-gate', label: '主城门', position: { x: 600, y: 188 }, width: 104, depth: 38, maxHp: 1400, contestRadius: 58, openSeconds: 2.8, closeSeconds: 3.2, repairPerSecond: 34 },
};
