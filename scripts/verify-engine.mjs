/**
 * Headless simulation & OSM compiler verification for Last Rescue TD.
 */

globalThis.window = { AudioContext: null };
globalThis.performance = globalThis.performance || { now: () => Date.now() };

import { PRESET_MAPS } from '../src/osm/presets.js';
import { compileOsmMap } from '../src/osm/compiler.js';
import { StreetViperGame } from '../src/engine/game.js';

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

console.log(`All ${passed} Last Guy × TD simulation assertions passed!`);
