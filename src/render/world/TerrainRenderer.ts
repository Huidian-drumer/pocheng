import { CURRENT_MAP, WORLD_HEIGHT, WORLD_WIDTH } from '../../game/constants';
import type { MapObstacle, PhaseScenario, RouteHint, TerrainZone } from '../../game/mapTypes';
import type { BattleViewState, Point } from '../../game/types';
import { drawGroundShadow, seeded, traceFacetedBlob, WORLD_COLORS } from './paint';
import {
  polygonCenter,
  project,
  projectLength,
  traceProjectedPolygon,
  traceProjectedSmoothLine,
} from './projection';

export class TerrainRenderer {
  constructor(private readonly context: CanvasRenderingContext2D) {}

  public renderSurface(state: Readonly<BattleViewState>, scenario: PhaseScenario): void {
    const ctx = this.context;
    const backdrop = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
    backdrop.addColorStop(0, '#9bc9b0');
    backdrop.addColorStop(0.62, '#75a18c');
    backdrop.addColorStop(1, '#527b70');
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    const tabletop = ctx.createRadialGradient(520, 210, 40, 610, 340, 670);
    tabletop.addColorStop(0, 'rgba(255, 251, 207, 0.28)');
    tabletop.addColorStop(1, 'rgba(49, 91, 78, 0)');
    ctx.fillStyle = tabletop;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    const topPoints = CURRENT_MAP.playableArea.points.map((point) => project(point));
    const depth = 34;
    ctx.save();
    ctx.shadowColor = 'rgba(55, 77, 78, 0.34)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetX = 12;
    ctx.shadowOffsetY = 22;
    ctx.beginPath();
    topPoints.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y + depth);
      else ctx.lineTo(point.x, point.y + depth);
    });
    ctx.closePath();
    ctx.fillStyle = '#6c8b68';
    ctx.fill();
    ctx.restore();

    for (let index = 0; index < topPoints.length; index += 1) {
      const a = topPoints[index];
      const b = topPoints[(index + 1) % topPoints.length];
      if ((a.y + b.y) / 2 < 300) continue;
      const side = ctx.createLinearGradient(a.x, a.y, a.x, a.y + depth);
      side.addColorStop(0, WORLD_COLORS.soilLight);
      side.addColorStop(0.32, WORLD_COLORS.soilMid);
      side.addColorStop(1, WORLD_COLORS.soilDark);
      ctx.fillStyle = side;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.lineTo(b.x, b.y + depth); ctx.lineTo(a.x, a.y + depth); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(91, 63, 43, 0.28)'; ctx.lineWidth = 1.5; ctx.stroke();
    }

    ctx.save();
    traceProjectedPolygon(ctx, CURRENT_MAP.playableArea.points);
    const grass = ctx.createLinearGradient(110, 80, 1050, 575);
    grass.addColorStop(0, WORLD_COLORS.grassLight);
    grass.addColorStop(0.48, WORLD_COLORS.grassMid);
    grass.addColorStop(1, WORLD_COLORS.grassDark);
    ctx.fillStyle = grass; ctx.fill();
    ctx.clip();
    this.drawGrassMaterial();

    const focus = project(scenario.cameraFocus);
    const highlight = ctx.createRadialGradient(focus.x - 30, focus.y - 35, 20, focus.x, focus.y, 250);
    highlight.addColorStop(0, state.phase === 'attack' ? 'rgba(255, 224, 125, 0.24)' : 'rgba(177, 232, 255, 0.20)');
    highlight.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = highlight; ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    ctx.restore();

    traceProjectedPolygon(ctx, CURRENT_MAP.playableArea.points);
    ctx.strokeStyle = '#ebdf9d'; ctx.lineWidth = 3.5; ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 221, 0.42)'; ctx.lineWidth = 8; ctx.stroke();
  }

  public renderGroundFeatures(scenario: PhaseScenario): void {
    const ctx = this.context;
    ctx.save();
    traceProjectedPolygon(ctx, CURRENT_MAP.playableArea.points);
    ctx.clip();
    for (const terrain of CURRENT_MAP.terrainZones) this.drawTerrainZone(terrain);
    for (const route of [...CURRENT_MAP.routeHints].reverse()) this.drawRoad(route);
    this.drawLowDecor();
    this.drawDeploymentZones(scenario);
    ctx.restore();
  }

  public renderCliffs(): void {
    for (const obstacle of CURRENT_MAP.obstacles) {
      if (obstacle.kind === 'water') this.drawWater(obstacle);
      else this.drawCliff(obstacle);
    }
  }

  private drawGrassMaterial(): void {
    const ctx = this.context;
    for (let index = 0; index < 46; index += 1) {
      const position = project({ x: 30 + ((index * 191) % 1130), y: 20 + ((index * 139) % 625) });
      ctx.fillStyle = index % 3 === 0 ? 'rgba(247, 232, 132, 0.09)' : 'rgba(49, 125, 65, 0.08)';
      ctx.beginPath();
      ctx.ellipse(position.x, position.y, 35 + (index % 5) * 8, 10 + (index % 4) * 4, -0.1, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let index = 0; index < 270; index += 1) {
      const position = project({ x: 30 + ((index * 83) % 1140), y: 25 + ((index * 157) % 620) });
      ctx.strokeStyle = index % 5 === 0 ? 'rgba(252, 240, 165, 0.31)' : 'rgba(44, 110, 55, 0.26)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(position.x, position.y + 3);
      ctx.quadraticCurveTo(position.x + (index % 2 ? -2 : 3), position.y - 1, position.x + (index % 3 - 1) * 3, position.y - 5);
      ctx.stroke();
    }
  }

  private drawTerrainZone(zone: TerrainZone): void {
    const ctx = this.context;
    traceProjectedPolygon(ctx, zone.points);
    if (zone.kind === 'forest') ctx.fillStyle = 'rgba(45, 129, 66, 0.24)';
    else if (zone.kind === 'supply') ctx.fillStyle = 'rgba(224, 181, 93, 0.18)';
    else if (zone.kind === 'meadow') ctx.fillStyle = 'rgba(231, 224, 128, 0.14)';
    else if (zone.kind === 'castle') ctx.fillStyle = 'rgba(194, 189, 166, 0.28)';
    else if (zone.kind === 'water') ctx.fillStyle = 'rgba(80, 157, 177, 0.35)';
    else ctx.fillStyle = 'rgba(205, 162, 92, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 249, 194, 0.15)'; ctx.lineWidth = 2; ctx.stroke();
  }

  private drawRoad(route: RouteHint): void {
    const ctx = this.context;
    const width = projectLength(route.width);
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    traceProjectedSmoothLine(ctx, route.points);
    ctx.strokeStyle = 'rgba(107, 77, 47, 0.26)'; ctx.lineWidth = width + 24; ctx.stroke();
    traceProjectedSmoothLine(ctx, route.points);
    ctx.strokeStyle = route.kind === 'inner' ? '#8e8c81' : '#c99659'; ctx.lineWidth = width + 15; ctx.stroke();
    traceProjectedSmoothLine(ctx, route.points);
    const road = ctx.createLinearGradient(0, 90, 0, 580);
    road.addColorStop(0, WORLD_COLORS.roadLight);
    road.addColorStop(0.55, WORLD_COLORS.roadMid);
    road.addColorStop(1, WORLD_COLORS.roadDark);
    ctx.strokeStyle = route.kind === 'inner' ? '#c9c1a7' : road; ctx.globalAlpha = route.kind === 'rear' ? 0.86 : 1;
    ctx.lineWidth = width; ctx.stroke();
    traceProjectedSmoothLine(ctx, route.points);
    ctx.strokeStyle = 'rgba(255, 242, 190, 0.32)'; ctx.lineWidth = Math.max(4, width - 16); ctx.stroke();

    route.points.slice(0, -1).forEach((start, segment) => {
      const end = route.points[segment + 1];
      for (let step = 1; step <= 6; step += 1) {
        const t = step / 7;
        const world = {
          x: start.x + (end.x - start.x) * t + (seeded(segment, step) - 0.5) * route.width * 0.55,
          y: start.y + (end.y - start.y) * t + (seeded(step, segment + 5) - 0.5) * route.width * 0.25,
        };
        const point = project(world);
        ctx.fillStyle = step % 3 === 0 ? 'rgba(255, 235, 174, 0.48)' : 'rgba(116, 79, 48, 0.34)';
        ctx.beginPath(); ctx.ellipse(point.x, point.y, 2.5 + (step % 3), 1.4, -0.1, 0, Math.PI * 2); ctx.fill();
      }
    });

    // Twin organic ruts replace the old route-marker dash.
    for (const offset of [-0.16, 0.17]) {
      const shifted = route.points.map((point, index) => ({
        x: point.x + route.width * offset + Math.sin(index * 2.1) * 3,
        y: point.y + Math.cos(index * 1.7) * 3,
      }));
      traceProjectedSmoothLine(ctx, shifted);
      ctx.strokeStyle = 'rgba(133, 91, 55, 0.18)'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.restore();
  }

  private drawLowDecor(): void {
    const ctx = this.context;
    for (let index = 0; index < 90; index += 1) {
      const world = { x: 65 + ((index * 127) % 1070), y: 55 + ((index * 181) % 545) };
      const point = project(world);
      if (index % 4 === 0) {
        ctx.save(); ctx.translate(point.x, point.y); ctx.rotate(index * 0.37);
        traceFacetedBlob(ctx, 3 + index % 4, 2 + index % 2, index);
        ctx.fillStyle = index % 8 === 0 ? '#c8bd93' : '#71836b'; ctx.fill(); ctx.restore();
      } else {
        ctx.strokeStyle = index % 3 === 0 ? 'rgba(245, 232, 140, 0.52)' : 'rgba(35, 116, 55, 0.48)';
        ctx.lineWidth = 1.5; ctx.beginPath();
        ctx.moveTo(point.x, point.y + 4); ctx.lineTo(point.x - 4, point.y - 4);
        ctx.moveTo(point.x, point.y + 4); ctx.lineTo(point.x + 4, point.y - 5);
        ctx.moveTo(point.x, point.y + 4); ctx.lineTo(point.x + 1, point.y - 7); ctx.stroke();
      }
    }
  }

  private drawDeploymentZones(scenario: PhaseScenario): void {
    const ctx = this.context;
    for (const zone of scenario.deploymentZones.player) {
      traceProjectedPolygon(ctx, zone.points);
      ctx.fillStyle = 'rgba(52, 171, 231, 0.19)'; ctx.fill();
      ctx.strokeStyle = '#c7f2ff'; ctx.lineWidth = 2.5; ctx.setLineDash([10, 8]); ctx.stroke(); ctx.setLineDash([]);
      const label = project(polygonCenter(zone.points));
      ctx.fillStyle = '#f2fdff'; ctx.font = '900 12px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(zone.label, label.x, label.y + 5);
    }
    if (scenario.phase === 'defense') {
      const zone = scenario.spawnZones.enemy[0];
      traceProjectedPolygon(ctx, zone.points);
      ctx.fillStyle = 'rgba(228, 80, 76, 0.13)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255, 187, 171, 0.78)'; ctx.lineWidth = 2; ctx.setLineDash([12, 9]); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  private drawWater(obstacle: MapObstacle): void {
    const ctx = this.context;
    traceProjectedPolygon(ctx, obstacle.points);
    const water = ctx.createLinearGradient(0, 160, 0, 500);
    water.addColorStop(0, '#74bfd0'); water.addColorStop(0.5, '#3f8fa8'); water.addColorStop(1, '#2f718d');
    ctx.fillStyle = water; ctx.fill(); ctx.strokeStyle = 'rgba(215,247,244,0.7)'; ctx.lineWidth = 3; ctx.stroke();
    const center = polygonCenter(obstacle.points);
    for (let i = 0; i < 5; i += 1) { const p = project({ x: center.x - 38 + i * 18, y: center.y + Math.sin(i) * 8 }); ctx.strokeStyle = 'rgba(226,249,244,0.42)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p.x - 11, p.y); ctx.quadraticCurveTo(p.x, p.y - 3, p.x + 11, p.y); ctx.stroke(); }
  }

  private drawCliff(obstacle: MapObstacle): void {
    const ctx = this.context;
    const elevation = obstacle.kind === 'mountain' ? 62 : obstacle.kind === 'rock' ? 46 : 28;
    const center = polygonCenter(obstacle.points);
    const top = obstacle.points.map((point) => ({
      x: center.x + (point.x - center.x) * 0.94,
      y: center.y + (point.y - center.y) * 0.94,
    }));
    const topScreen = top.map((point) => project(point, elevation));
    const baseScreen = obstacle.points.map((point) => project(point));
    const shadowPoint = project(center);
    drawGroundShadow(ctx, { x: shadowPoint.x + 5, y: shadowPoint.y + 9 }, 70 + obstacle.points.length * 7, 24 + obstacle.points.length * 2, 1);

    for (let index = 0; index < top.length; index += 1) {
      const a = topScreen[index];
      const b = topScreen[(index + 1) % top.length];
      const baseA = baseScreen[index];
      const baseB = baseScreen[(index + 1) % top.length];
      if ((a.y + b.y) / 2 < project(center).y - elevation * 0.45) continue;
      const side = ctx.createLinearGradient(a.x, a.y, baseA.x, baseA.y);
      side.addColorStop(0, '#9c9b88'); side.addColorStop(1, '#5f6b6a');
      ctx.fillStyle = side;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.lineTo(baseB.x, baseB.y); ctx.lineTo(baseA.x, baseA.y); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(70, 74, 70, 0.28)'; ctx.lineWidth = 1.5; ctx.stroke();

      // Large vertical planes replace contour-line shading.
      ctx.fillStyle = index % 2 ? 'rgba(66, 82, 83, 0.13)' : 'rgba(255, 244, 204, 0.09)';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo((a.x + b.x) / 2, (a.y + b.y) / 2);
      ctx.lineTo((baseA.x + baseB.x) / 2, (baseA.y + baseB.y) / 2); ctx.lineTo(baseA.x, baseA.y); ctx.closePath(); ctx.fill();
    }

    ctx.save();
    this.traceSmoothScreenPolygon(topScreen);
    const cap = ctx.createLinearGradient(shadowPoint.x - 140, shadowPoint.y - elevation - 90, shadowPoint.x + 160, shadowPoint.y + 50);
    if (obstacle.kind === 'ruin') {
      cap.addColorStop(0, '#d9cb9e'); cap.addColorStop(0.55, '#b6aa83'); cap.addColorStop(1, '#878779');
    } else {
      cap.addColorStop(0, '#d7cfad'); cap.addColorStop(0.5, '#aaa898'); cap.addColorStop(1, '#747e7a');
    }
    ctx.fillStyle = cap; ctx.fill();
    ctx.strokeStyle = '#f3e5b5'; ctx.lineWidth = 4; ctx.stroke();
    ctx.clip();
    topScreen.forEach((point, index) => {
      if (index % 2 !== 0) return;
      ctx.fillStyle = index % 4 === 0 ? 'rgba(255, 247, 206, 0.16)' : 'rgba(60, 78, 76, 0.13)';
      ctx.beginPath(); ctx.moveTo(shadowPoint.x, shadowPoint.y - elevation);
      ctx.lineTo(point.x, point.y); const next = topScreen[(index + 2) % topScreen.length];
      ctx.lineTo(next.x, next.y); ctx.closePath(); ctx.fill();
    });
    ctx.restore();

    // Warm grass lip binds the plastic rock model back into the terrain.
    this.traceSmoothScreenPolygon(topScreen);
    ctx.strokeStyle = obstacle.kind === 'ruin' ? '#d9cd9d' : '#b8cc78'; ctx.lineWidth = 5; ctx.stroke();

    const topRockCount = obstacle.kind === 'mountain' ? 7 : obstacle.kind === 'rock' ? 5 : 3;
    for (let index = 0; index < topRockCount; index += 1) {
      const angle = (index / topRockCount) * Math.PI * 2 + seeded(index, obstacle.points.length) * 0.65;
      const spread = obstacle.kind === 'mountain' ? 0.42 : 0.34;
      const anchor = obstacle.points[index % obstacle.points.length];
      const world = {
        x: center.x + (anchor.x - center.x) * spread + Math.cos(angle) * (10 + index * 2),
        y: center.y + (anchor.y - center.y) * spread + Math.sin(angle) * (8 + index * 1.5),
      };
      const point = project(world, elevation + 3);
      this.drawLooseRock(point, (index + obstacle.points.length) % 5, obstacle.kind === 'mountain' ? 1.85 : 1.35);
    }

    for (let index = 0; index < obstacle.points.length; index += 2) {
      const point = project(obstacle.points[index]);
      this.drawLooseRock(point, index % 5, 0.75 + seeded(index, obstacle.points.length) * 0.4);
    }
  }

  private drawLooseRock(position: Point, variant: number, scale: number): void {
    const ctx = this.context;
    const width = (8 + variant * 1.7) * scale;
    const height = (6 + (variant % 3) * 1.5) * scale;
    drawGroundShadow(ctx, position, width, height * 0.42, 0.65);
    ctx.save(); ctx.translate(position.x, position.y); ctx.rotate((variant - 2) * 0.17);
    traceFacetedBlob(ctx, width, height, variant + 31, 0, -height * 0.35);
    const rock = ctx.createLinearGradient(-width, -height, width, height);
    rock.addColorStop(0, variant % 2 ? '#ded2ae' : '#c9c3a6');
    rock.addColorStop(0.55, '#9b9b8e'); rock.addColorStop(1, '#676f70');
    ctx.fillStyle = rock; ctx.fill();
    ctx.strokeStyle = 'rgba(255, 243, 205, 0.55)'; ctx.lineWidth = 1.3; ctx.stroke();
    ctx.restore();
  }

  private traceSmoothScreenPolygon(points: Point[]): void {
    const ctx = this.context;
    const first = points[0];
    const last = points[points.length - 1];
    ctx.beginPath();
    ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
    for (let index = 0; index < points.length; index += 1) {
      const current = points[index];
      const next = points[(index + 1) % points.length];
      ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
    }
    ctx.closePath();
  }
}
