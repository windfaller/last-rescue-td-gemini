/**
 * Headless simulation & OSM compiler verification for Last Rescue TD.
 */

globalThis.window = { AudioContext: null };
globalThis.performance = globalThis.performance || { now: () => Date.now() };

import { PRESET_MAPS } from '../src/osm/presets.js';
import { compileOsmMap } from '../src/osm/compiler.js';
import {
  StreetViperGame,
  pointInPolygon,
  segmentIntersection,
  lassoPolygonArea,
  lassoPolygonBounds,
} from '../src/engine/game.js';

let passed = 0;
function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
  passed++;
}

for (const preset of PRESET_MAPS) {
  const compiled = compileOsmMap(preset);
  assert(compiled.nodes.size >= 15, `${preset.id}: enough road nodes`);
  assert(compiled.edges.length >= 20, `${preset.id}: enough road edges`);
  assert(compiled.buildings.length >= 8, `${preset.id}: enough solid buildings`);
  assert(compiled.buildSlots.length >= 8, `${preset.id}: enough rooftop slots`);
  assert(compiled.spawnNodeIds.length >= 2, `${preset.id}: spawn gateways`);

  for (const sid of compiled.spawnNodeIds) {
    assert(Number.isFinite(compiled.flowField.dist.get(sid)), `${preset.id}: flow path from ${sid}`);
  }

  const game = new StreetViperGame(compiled, { startWithTutorial: false });
  assert(game.monsters.length >= 1, `${preset.id}: initial patrol red monsters spawned`);
  assert(game.getTotalTrappedCitizens() >= 100, `${preset.id}: 100+ trapped citizens ready to rescue`);

  game.triggerNextWaveEarly();
  game.selectTowerType('pulse');
  const r1 = game.clickSlot(compiled.buildSlots[0].id);
  assert(r1.ok && r1.action === 'build', `${preset.id}: build rooftop pulse turret`);

  // Simulate 20 seconds of free-roam rescue + monster combat + line slicing
  for (let frame = 0; frame < 1200; frame++) {
    game.setKey('w', frame < 300);
    game.setKey('a', frame >= 300 && frame < 600);
    game.setKey('s', frame >= 600 && frame < 900);
    game.setKey('d', frame >= 900);

    if (frame === 500) {
      // Seed 40 citizens into line and test mid-line cut (must scatter, NOT instant Game Over!)
      for (let k = 0; k < 40; k++) game.addCitizenToLine(game.hero.x - k, game.hero.y);
      const before = game.line.length;
      game.cutLineAt(Math.floor(before / 2), game.monsters[0]);
      assert(game.status === 'playing', `${preset.id}: line cut does not trigger instant Game Over`);
      assert(game.scattered.length > 0, `${preset.id}: sliced tail scatters panicked citizens`);
    }

    game.step(1 / 60);
    assert(Number.isFinite(game.hero.x) && Number.isFinite(game.hero.y), `${preset.id}: valid hero coords`);
  }

  console.log(
    `[OK] ${compiled.meta.name}: buildings=${compiled.buildings.length}, trapped=${game.getTotalTrappedCitizens()}, monsters=${game.monsters.length}, rescued=${game.totalRescued}, money=$${game.money}`
  );
}

// =========================================================================
// Rescue & Encirclement Upgrade Verification Suite
// =========================================================================

function makeLassoTestMap() {
  const mkBoxBuilding = (id, name, cx, cy, halfSize, citizens) => ({
    id,
    name,
    cx,
    cy,
    radius: halfSize * 1.5,
    minX: cx - halfSize,
    maxX: cx + halfSize,
    minY: cy - halfSize,
    maxY: cy + halfSize,
    points: [
      { x: cx - halfSize, y: cy - halfSize },
      { x: cx + halfSize, y: cy - halfSize },
      { x: cx + halfSize, y: cy + halfSize },
      { x: cx - halfSize, y: cy + halfSize },
    ],
    initialCitizens: citizens,
    levels: 5,
  });

  const nodes = new Map();
  const hqNode = { id: 'hq', x: 0, y: -260, degree: 1, adj: [] };
  const n1 = { id: 'n1', x: -320, y: -260, degree: 1, adj: [] };
  const edge = { id: 'e1', from: 'n1', to: 'hq', length: 320, tier: 'primary', width: 22 };
  hqNode.adj.push({ to: 'n1', edge });
  n1.adj.push({ to: 'hq', edge });
  nodes.set('hq', hqNode);
  nodes.set('n1', n1);

  return {
    id: 'lasso-test',
    meta: { name: 'Lasso Test Grid', hqName: 'Test HQ' },
    bounds: { minX: -400, maxX: 400, minY: -400, maxY: 400, width: 800, height: 800 },
    hqNode,
    nodes,
    edges: [edge],
    edgeById: new Map([[edge.id, edge]]),
    flowField: {
      dist: new Map([['hq', 0], ['n1', 320]]),
      nextNode: new Map([['n1', 'hq']]),
      nextEdge: new Map([['n1', 'e1']]),
    },
    tierConfig: { primary: { width: 22, enemySpeed: 1, arterialCost: 1 } },
    spawnNodeIds: ['n1'],
    buildings: [
      mkBoxBuilding(1, 'Alpha Tower', 100, 0, 10, 30),
      mkBoxBuilding(2, 'Beta Tower', 200, 0, 10, 25),
      mkBoxBuilding(3, 'Outside Tower', -200, 0, 10, 20),
    ],
    buildSlots: [],
    roadLabels: [],
    roundabouts: [],
    waterPolygons: [],
    parkPolygons: [],
  };
}

// 1. Geometry primitives
{
  const hit = segmentIntersection({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 });
  assert(hit && Math.abs(hit.x - 5) < 1e-6 && Math.abs(hit.y - 5) < 1e-6, 'geom: crossing segmentIntersection');
  const parallel = segmentIntersection({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 });
  assert(parallel === null, 'geom: parallel segments return null');

  const rect = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 80 },
    { x: 0, y: 80 },
  ];
  assert(Math.abs(lassoPolygonArea(rect) - 8000) < 1e-6, 'geom: lassoPolygonArea rectangle');
  const bounds = lassoPolygonBounds(rect);
  assert(bounds.width === 100 && bounds.height === 80, 'geom: lassoPolygonBounds');
  assert(pointInPolygon(50, 40, rect) === true, 'geom: pointInPolygon inside');
  assert(pointInPolygon(120, 40, rect) === false, 'geom: pointInPolygon outside');
}

// 2. Lasso trace recording independent from hero.trail
{
  const game = new StreetViperGame(compileOsmMap(PRESET_MAPS[0]), { startWithTutorial: false });
  game.setKey('w', true);
  for (let i = 0; i < 120; i++) game.step(1 / 60);
  game.setKey('w', false);

  assert(game.lassoPath.length > 5, 'lasso: records points as hero moves');
  assert(game.hero.trail.length > 5, 'lasso: hero.trail records independently');
  const savedTrailLen = game.hero.trail.length;
  const savedTrailDist = game.hero.totalDist;

  game.resetLasso(true);
  assert(game.lassoPath.length === 1 && game.lassoTotalDist === 0, 'lasso: resetLasso clears lassoPath');
  assert(
    game.hero.trail.length === savedTrailLen && game.hero.totalDist === savedTrailDist,
    'lasso: resetLasso keeps hero.trail untouched'
  );

  // Idle reset after LASSO_IDLE_RESET_SEC (5.0s)
  game.setKey('d', true);
  for (let i = 0; i < 60; i++) game.step(1 / 60);
  game.setKey('d', false);
  assert(game.lassoPath.length > 3, 'lasso: built trace before idle');
  const trailBeforeIdle = game.hero.trail.length;
  for (let i = 0; i < 312; i++) game.step(1 / 60);
  assert(game.lassoPath.length === 1, 'lasso: idle timer resets lassoPath at 5s');
  assert(game.hero.trail.length === trailBeforeIdle, 'lasso: idle reset leaves hero.trail untouched');
}

// 3. Progressive rescue speed & partial-wrap remote pull
{
  const mapA = makeLassoTestMap();
  const gameA = new StreetViperGame(mapA, { startWithTutorial: false });
  const b1 = mapA.buildings[0]; // center (100,0), box [90..110, -10..10]
  const st1 = gameA.buildingStates.get(b1.id);

  // Baseline sidewalk proximity (0% wrap)
  gameA.hero.x = 120; // 10m from right edge (x=110), edgeDist <= 18
  gameA.hero.y = 0;
  gameA.resetLasso(true);
  gameA.updateBuildingsAndRescue(1 / 60);
  assert(st1.rescueMode === 'proximity', 'progressive: baseline proximity mode active');
  const baseRate = st1.rescueRate;
  const baseMult = st1.rescueSpeedMult;

  // Trace partial ~145° arc around b1 ending back at sidewalk (120, 0)
  const gameB = new StreetViperGame(makeLassoTestMap(), { startWithTutorial: false });
  const stB1 = gameB.buildingStates.get(1);
  gameB.hero.x = 100;
  gameB.hero.y = -45;
  gameB.resetLasso(true);
  const arcPts = [];
  for (let k = 0; k <= 14; k++) {
    const a = -Math.PI / 2 + (k / 14) * 2.55;
    const r = k === 14 ? 20 : 45;
    arcPts.push({ x: 100 + Math.cos(a) * r, y: Math.sin(a) * r });
  }
  for (let i = 1; i < arcPts.length; i++) {
    gameB.processLassoMove(arcPts[i - 1], arcPts[i]);
  }
  const endPt = arcPts[arcPts.length - 1];
  gameB.hero.x = endPt.x;
  gameB.hero.y = endPt.y;
  gameB.updateBuildingsAndRescue(1 / 60);
  assert(stB1.encircleProgress > 0.45 && stB1.encircleProgress < 1.0, 'progressive: partial wrap progress recorded');
  assert(stB1.rescueMode === 'proximity', 'progressive: proximity mode with partial wrap');
  assert(stB1.rescueSpeedMult > baseMult * 1.8, 'progressive: partial wrap multiplies rescue speed');
  assert(stB1.rescueRate > baseRate * 1.8, 'progressive: partial wrap accelerates extraction rate');

  // Remote partial-wrap pull when edgeDist > 18 and encircleProgress >= 0.25
  const gameC = new StreetViperGame(makeLassoTestMap(), { startWithTutorial: false });
  const stC1 = gameC.buildingStates.get(1);
  gameC.hero.x = 100;
  gameC.hero.y = -55;
  gameC.resetLasso(true);
  let prev = { x: 100, y: -55 };
  for (let k = 1; k <= 12; k++) {
    const a = -Math.PI / 2 + (k / 12) * 2.2;
    const curr = { x: 100 + Math.cos(a) * 55, y: Math.sin(a) * 55 };
    gameC.processLassoMove(prev, curr);
    prev = curr;
  }
  gameC.hero.x = prev.x;
  gameC.hero.y = prev.y;
  const lineBeforePull = gameC.line.length;
  for (let i = 0; i < 60; i++) gameC.updateBuildingsAndRescue(1 / 60);
  assert(stC1.encircleProgress >= 0.25 && stC1.encircleProgress < 1.0, 'remotePull: progress >= 0.25 and < 1.0');
  assert(stC1.rescueMode === 'partial_wrap', 'remotePull: enters partial_wrap mode beyond sidewalk');
  assert(stC1.rescueRate > 0 && stC1.lastExitPt !== null, 'remotePull: active rate and exitPt');
  assert(gameC.line.length > lineBeforePull, 'remotePull: citizens extracted remotely before 100%');
}

// 4. Multi-building independent progress on a wide open arc + winding does not wipe lassoPath
{
  const mapM = makeLassoTestMap();
  const gameM = new StreetViperGame(mapM, { startWithTutorial: false });
  const st1 = gameM.buildingStates.get(1);
  const st2 = gameM.buildingStates.get(2);

  // Sweep a wide arc centered at (150, 0) with radius 135 covering both b1(100,0) and b2(200,0)
  const start = { x: 150 + 135, y: 0 };
  gameM.hero.x = start.x;
  gameM.hero.y = start.y;
  gameM.resetLasso(true);
  let prev = start;
  for (let k = 1; k <= 24; k++) {
    const a = (k / 24) * Math.PI * 1.1;
    const curr = { x: 150 + Math.cos(a) * 135, y: Math.sin(a) * 135 };
    gameM.processLassoMove(prev, curr);
    prev = curr;
  }
  assert(st1.encircleProgress > 0.25, 'multiArc: building 1 accumulated independent progress');
  assert(st2.encircleProgress > 0.25, 'multiArc: building 2 accumulated independent progress');

  // Completing winding on b1 via rescueBuildingAll(..., 'winding') must NOT wipe lassoPath or b2 progress
  const pathLenBefore = gameM.lassoPath.length;
  const b2ProgBefore = st2.encircleProgress;
  gameM.rescueBuildingAll(mapM.buildings[0], st1, 'winding');
  assert(st1.citizens === 0, 'multiArc: b1 rescued on winding');
  assert(gameM.lassoPath.length === pathLenBefore, 'multiArc: winding rescue preserves lassoPath');
  assert(st2.encircleProgress === b2ProgBefore, 'multiArc: winding rescue preserves b2 progress');
}

// 5. Non-head-tail closed polygon (P-shape with leading tail) instant multi-building rescue + reset
{
  const mapP = makeLassoTestMap();
  const gameP = new StreetViperGame(mapP, { startWithTutorial: false });
  const st1 = gameP.buildingStates.get(1); // inside loop (100, 0), 30 citizens
  const st2 = gameP.buildingStates.get(2); // inside loop (200, 0), 25 citizens
  const st3 = gameP.buildingStates.get(3); // outside on tail (-200, 0), 20 citizens

  // P-shape: long leading tail (i=0..1) then loop around b1 & b2 closing against segment i=2 (40,30)->(40,70)
  const pPts = [
    { x: -180, y: 30 },
    { x: -100, y: 30 },
    { x: 40, y: 30 },
    { x: 40, y: 70 },
    { x: 260, y: 70 },
    { x: 260, y: -70 },
    { x: 40, y: -70 },
    { x: 20, y: 30 },
    { x: 60, y: 50 }, // intersects segment (40,30)->(40,70) at (40,40)!
  ];
  gameP.hero.x = pPts[0].x;
  gameP.hero.y = pPts[0].y;
  gameP.resetLasso(true);

  let closedResult = null;
  for (let i = 1; i < pPts.length; i++) {
    const res = gameP.processLassoMove(pPts[i - 1], pPts[i]);
    if (res.closed) {
      closedResult = res;
      break;
    }
  }

  assert(closedResult && closedResult.closed === true, 'pShape: non-head-tail intersection closes polygon');
  assert(st1.citizens === 0 && st2.citizens === 0, 'pShape: both buildings inside loop rescued');
  assert(st3.citizens === 20, 'pShape: building outside on leading tail untouched');
  assert(gameP.line.length === 55, 'pShape: all 55 citizens added to line');
  assert(
    gameP.lassoFlashes.length === 1 && gameP.lassoFlashes[0].buildingsRescued === 2,
    'pShape: lassoFlashes records 2-building rescue'
  );
  assert(gameP.lassoPath.length === 1, 'pShape: lassoPath resets after closed rescue');
  assert(st3.encircleProgress === 0, 'pShape: building winding recalculated/reset after closure');
}

// 6. Micro-jitter & road-sliver rejection
{
  const mapJ = makeLassoTestMap();
  const gameJ = new StreetViperGame(mapJ, { startWithTutorial: false });
  const sliverPts = [
    { x: 0, y: 0 },
    { x: 30, y: 0 },
    { x: 60, y: 0 },
    { x: 60, y: 8 }, // span = 8 (< MIN_CLOSE_POLYGON_SPAN = 22), area <= 480 (< 1800)
    { x: 30, y: 8 },
    { x: 15, y: -4 }, // crosses segment (0,0)->(30,0)
  ];
  gameJ.hero.x = sliverPts[0].x;
  gameJ.hero.y = sliverPts[0].y;
  gameJ.resetLasso(true);

  let anyClosed = false;
  for (let i = 1; i < sliverPts.length; i++) {
    const res = gameJ.processLassoMove(sliverPts[i - 1], sliverPts[i]);
    if (res.closed) anyClosed = true;
  }

  assert(anyClosed === false, 'sliver: narrow road-sliver intersection rejected');
  assert(gameJ.lassoFlashes.length === 0, 'sliver: no flash triggered');
  assert(gameJ.encirclements === 0, 'sliver: no encirclements triggered');
  assert(gameJ.lassoPath.length === sliverPts.length, 'sliver: lassoPath remains open');
}

console.log(`All ${passed} Last Guy × TD simulation assertions passed!`);

