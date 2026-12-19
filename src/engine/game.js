/**
 * Last Guy × Tower Defense Real-Time Simulation Engine
 * - 360° Free-Roam Hero movement with smooth polygon building wall-sliding
 * - Hundreds of glowing white-dot rescued citizens streaming behind the hero
 * - Building proximity lure + signature 360° Building Encirclement mass-rescue!
 * - Giant pulsing red-glowing monsters patrolling avenues & assaulting Safe Zone
 * - Mid-line monster cuts scatter trailing citizens in panic (re-collectable, no instant Game Over!)
 * - Rooftop defense turrets funded by evacuating citizen chains to the Safe Zone
 */

import { TOWER_DEFS, MONSTER_DEFS, getWavePlan } from './config.js';
import { sfx } from '../audio/sfx.js';

const MAX_LINE_CITIZENS = 360;
const TRAIL_STEP_METERS = 2.0;

function pointInPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return { x: ax, y: ay, dist: Math.hypot(px - ax, py - ay) };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { x, y, dist: Math.hypot(px - x, py - y) };
}

function resolveCircleBuildings(x, y, radius, buildings) {
  let rx = x;
  let ry = y;
  for (let pass = 0; pass < 2; pass++) {
    for (const b of buildings) {
      if (rx + radius < b.minX || rx - radius > b.maxX || ry + radius < b.minY || ry - radius > b.maxY) {
        continue;
      }
      const pts = b.points;
      const inside = pointInPolygon(rx, ry, pts);
      let bestDist = Infinity;
      let bestPt = null;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const c = pts[(i + 1) % pts.length];
        const res = closestPointOnSegment(rx, ry, a.x, a.y, c.x, c.y);
        if (res.dist < bestDist) {
          bestDist = res.dist;
          bestPt = res;
        }
      }
      if (!bestPt) continue;
      if (inside) {
        const dx = bestPt.x - rx;
        const dy = bestPt.y - ry;
        const len = Math.hypot(dx, dy) || 1;
        rx = bestPt.x + (dx / len) * (radius + 0.5);
        ry = bestPt.y + (dy / len) * (radius + 0.5);
      } else if (bestDist < radius) {
        const dx = rx - bestPt.x;
        const dy = ry - bestPt.y;
        const len = Math.hypot(dx, dy) || 1;
        rx = bestPt.x + (dx / len) * radius;
        ry = bestPt.y + (dy / len) * radius;
      }
    }
  }
  return { x: rx, y: ry };
}

function normalizeAngleDelta(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class StreetViperGame {
  constructor(compiledMap, callbacks = {}) {
    this.map = compiledMap;
    this.callbacks = callbacks;
    this.reset(Boolean(callbacks.startWithTutorial));
  }

  reset(withTutorial = false) {
    this.time = 0;
    this.status = 'playing'; // 'playing' | 'victory' | 'gameover'
    this.endless = false;
    this.paused = false;

    // Interactive 4-step Last Guy tutorial
    this.tutorial = {
      active: Boolean(withTutorial),
      step: 0, // 0: rescue 10+ citizens, 1: escort chain to Safe Zone, 2: build rooftop turret, 3: launch wave
      peakLine: 0,
    };

    // Economy, Rescue Telemetry & Safe Zone HP
    this.money = 120;
    this.totalBanked = 0;
    this.totalRescued = 0;
    this.maxLineLength = 0;
    this.encirclements = 0;
    this.kills = 0;
    this.hqHp = 20;
    this.hqMaxHp = 20;
    this.score = 0;

    // Wave Director
    this.wave = 0;
    this.maxWaves = 10;
    this.waveState = 'prep';
    this.waveTimer = 5.0;
    this.spawnQueue = [];

    // Dynamic Building Citizen Populations & Encirclement Progress
    this.buildingStates = new Map();
    for (const b of this.map.buildings) {
      this.buildingStates.set(b.id, {
        citizens: b.initialCitizens,
        maxCitizens: b.initialCitizens,
        lureAccum: 0,
        lastAngle: null,
        sweptAngle: 0,
        encircledFlash: 0,
        refillTimer: 22 + Math.random() * 18,
      });
    }

    // Clear rooftop slots
    for (const s of this.map.buildSlots) s.towerId = null;

    // Entities
    this.towers = [];
    this.monsters = [];
    this.line = []; // Rescued white-dot citizens following hero: [{ x, y, latOff, phase }]
    this.scattered = []; // Panicked citizens knocked loose from a cut line: [{ x, y, vx, vy, ttl }]
    this.evacDots = []; // White dots visually flying into Safe Zone beam
    this.projectiles = [];
    this.beams = [];
    this.particles = [];
    this.floatTexts = [];
    this.screenShake = 0;

    // UI selection & UX controls
    this.selectedTowerType = 'pulse';
    this.selectedTowerId = null;
    this.hoveredSlotId = null;
    this.gameSpeed = 1;
    this.thermalLatch = false;
    this.toast = null; // { text, kind, timer, maxTimer }

    // Input state
    this.input = { up: false, down: false, left: false, right: false, sprint: false, thermal: false };

    // Initialize Free-Roam Hero right beside the Safe Evacuation Zone
    const hq = this.map.hqNode;
    this.hero = {
      x: hq.x,
      y: hq.y - 20,
      vx: 0,
      vy: 0,
      angle: -Math.PI / 2,
      baseSpeed: 78,
      sprintSpeed: 128,
      stamina: 100,
      sprinting: false,
      invulnTimer: 1.5,
      trail: [{ x: hq.x, y: hq.y - 20, cumDist: 0 }],
      totalDist: 0,
      evacAccum: 0,
      evacBatchMult: 1.0,
      evacBatchCount: 0,
      evacBatchCash: 0,
    };

    // Spawn 2 iconic patrolling Giant Red-Glowing Monsters right away (signature Last Guy tension!)
    this.spawnInitialPatrolMonsters();
  }

  spawnInitialPatrolMonsters() {
    const hq = this.map.hqNode;
    // Find 2 distinct road nodes 140m ~ 280m from Safe Zone (preferring roundabouts / central avenues!)
    const candidates = [...this.map.nodes.values()]
      .filter((n) => {
        const d = Math.hypot(n.x - hq.x, n.y - hq.y);
        return d >= 135 && d <= 290 && n.degree >= 3;
      })
      .sort((a, b) => Math.hypot(a.x - hq.x, a.y - hq.y) - Math.hypot(b.x - hq.x, b.y - hq.y));

    const chosen = [];
    for (const c of candidates) {
      if (chosen.every((p) => Math.hypot(p.x - c.x, p.y - c.y) > 130)) {
        chosen.push(c);
        if (chosen.length >= 2) break;
      }
    }

    chosen.forEach((node, idx) => {
      const type = idx === 0 ? 'behemoth' : 'stalker';
      this.createMonster(type, node.id, 'patrol', 1.0);
    });
  }

  createMonster(type, startNodeId, role = 'assault', hpScale = 1.0) {
    const def = MONSTER_DEFS[type];
    const startNode = this.map.nodes.get(startNodeId);
    if (!startNode || startNode.adj.length === 0) return null;

    let nextNodeId;
    let edge;
    if (role === 'assault') {
      nextNodeId = this.map.flowField.nextNode.get(startNodeId);
      const eid = this.map.flowField.nextEdge.get(startNodeId);
      edge = eid ? this.map.edgeById.get(eid) : null;
    }
    if (!nextNodeId || !edge) {
      const pick = startNode.adj[Math.floor(Math.random() * startNode.adj.length)];
      nextNodeId = pick.to;
      edge = pick.edge;
    }

    const hp = Math.round(def.hp * hpScale);
    const m = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      def,
      role, // 'patrol' (prowls streets/roundabouts) | 'assault' (marches on Safe Zone)
      hp,
      maxHp: hp,
      fromNodeId: startNodeId,
      toNodeId: nextNodeId,
      edge,
      distAlongEdge: 0,
      x: startNode.x,
      y: startNode.y,
      angle: 0,
      slowTimer: 0,
      slowFactor: 1,
      stunTimer: 0,
      hitFlash: 0,
      pulsePhase: Math.random() * Math.PI * 2,
      distToHq: this.map.flowField.dist.get(startNodeId) || 400,
    };
    this.monsters.push(m);
    return m;
  }

  // --- Input & Controls ---
  setKey(key, isDown) {
    const k = key.toLowerCase();
    if (k === 'w' || k === 'arrowup') this.input.up = isDown;
    if (k === 's' || k === 'arrowdown') this.input.down = isDown;
    if (k === 'a' || k === 'arrowleft') this.input.left = isDown;
    if (k === 'd' || k === 'arrowright') this.input.right = isDown;
    if (k === 'shift') this.input.sprint = isDown;
    if (k === ' ' || k === 'e') this.input.thermal = isDown;
  }

  // --- Chain Multiplier ---
  getLineStats() {
    const count = this.line.length;
    if (count === 0) return { count: 0, multiplier: 1.0, estimatedCash: 0 };
    const multiplier = Math.min(3.0, 1 + Math.floor(count / 12) * 0.2);
    const estimatedCash = Math.round(count * 5 * multiplier);
    return { count, multiplier, estimatedCash };
  }

  getTotalTrappedCitizens() {
    let total = 0;
    for (const st of this.buildingStates.values()) total += st.citizens;
    return total;
  }

  // --- Tower Construction & Management ---
  selectTowerType(typeId) {
    if (TOWER_DEFS[typeId]) {
      this.selectedTowerType = typeId;
      this.selectedTowerId = null;
    }
  }

  clickSlot(slotId) {
    if (this.status !== 'playing') return { ok: false };
    const slot = this.map.buildSlots.find((s) => s.id === slotId);
    if (!slot) return { ok: false };

    if (slot.towerId) {
      this.selectedTowerId = this.selectedTowerId === slot.towerId ? null : slot.towerId;
      return { ok: true, action: 'select', towerId: this.selectedTowerId };
    }

    const def = TOWER_DEFS[this.selectedTowerType];
    if (!def) return { ok: false };
    if (this.money < def.cost) {
      this.addFloatText(slot.x, slot.y - 12, `資金不足 ($${def.cost}) — 先救人回安全區!`, '#ff5c7c');
      return { ok: false, reason: 'funds' };
    }

    this.money -= def.cost;
    const tower = {
      id: `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: def.id,
      slotId: slot.id,
      x: slot.x,
      y: slot.y,
      level: 1,
      totalSpent: def.cost,
      rangeBonus: slot.rangeBonus,
      cooldown: 0,
      angle: 0,
      pulseAnim: 0,
    };
    slot.towerId = tower.id;
    this.towers.push(tower);
    this.selectedTowerId = tower.id;
    sfx.build();
    this.spawnBurstParticles(slot.x, slot.y, def.color, 14, 65);
    this.addFloatText(
      slot.x,
      slot.y - 14,
      slot.rangeBonus > 1.05 ? `${def.shortName} (+高樓射程)` : `${def.shortName} 部署完成`,
      def.color
    );
    if (this.tutorial.active && this.tutorial.step === 2) {
      this.tutorial.step = 3;
      sfx.bank(3);
    }
    return { ok: true, action: 'build', tower };
  }

  upgradeSelectedTower() {
    const t = this.towers.find((x) => x.id === this.selectedTowerId);
    if (!t || t.level >= 3) return false;
    const def = TOWER_DEFS[t.type];
    const cost = def.stats[t.level - 1].upgradeCost;
    if (this.money < cost) {
      this.addFloatText(t.x, t.y - 14, `升級需要 $${cost}`, '#ff5c7c');
      return false;
    }
    this.money -= cost;
    t.totalSpent += cost;
    t.level += 1;
    sfx.upgrade();
    this.spawnBurstParticles(t.x, t.y, '#ffffff', 16, 80);
    this.addFloatText(t.x, t.y - 16, `LV.${t.level} 強化完成!`, def.color);
    return true;
  }

  sellSelectedTower() {
    const idx = this.towers.findIndex((x) => x.id === this.selectedTowerId);
    if (idx === -1) return false;
    const t = this.towers[idx];
    const refund = Math.round(t.totalSpent * 0.7);
    this.money += refund;
    const slot = this.map.buildSlots.find((s) => s.id === t.slotId);
    if (slot) slot.towerId = null;
    this.towers.splice(idx, 1);
    this.selectedTowerId = null;
    this.addFloatText(t.x, t.y - 12, `拆除回收 +$${refund}`, '#ffd166');
    return true;
  }

  skipTutorial(launchNow = false) {
    this.tutorial.active = false;
    this.waveTimer = launchNow ? 0.5 : 4.0;
    if (launchNow && this.wave === 0 && this.waveState === 'prep') {
      this.startNextWave();
    }
  }

  startTutorial() {
    this.reset(true);
  }

  triggerNextWaveEarly() {
    if (this.status !== 'playing' || this.waveState !== 'prep') return;
    if (this.tutorial.active) {
      this.skipTutorial(true);
      return;
    }
    if (this.waveTimer > 1.5) {
      const bonus = Math.round(this.waveTimer * 4);
      this.money += bonus;
      this.addFloatText(this.map.hqNode.x, this.map.hqNode.y - 24, `提前迎擊 +$${bonus}`, '#00e68a');
    }
    this.startNextWave();
  }

  continueEndless() {
    if (this.status === 'victory') {
      this.endless = true;
      this.status = 'playing';
      this.waveState = 'prep';
      this.waveTimer = 4.5;
    }
  }

  cycleSpeed() {
    const order = [1, 1.5, 2];
    const idx = order.indexOf(this.gameSpeed);
    this.gameSpeed = order[(idx + 1) % order.length];
    sfx.uiClick();
    this.showToast(`模擬速度：${this.gameSpeed}x`, 'info', 1.4);
    return this.gameSpeed;
  }

  toggleThermal() {
    this.thermalLatch = !this.thermalLatch;
    sfx.thermalPing(this.thermalLatch);
    this.showToast(this.thermalLatch ? '熱像儀掃描：已鎖定開啟' : '熱像儀掃描：關閉', 'info', 1.3);
    return this.thermalLatch;
  }

  isThermalActive() {
    return Boolean(this.input.thermal || this.thermalLatch);
  }

  showToast(text, kind = 'info', duration = 2.4) {
    this.toast = { text, kind, timer: duration, maxTimer: duration };
  }

  // --- Wave Director ---
  startNextWave() {
    this.wave += 1;
    this.waveState = 'active';
    const plan = getWavePlan(this.wave);
    this.spawnQueue = [];
    sfx.waveStart();

    for (const g of plan.groups) {
      const baseDelay = g.delay || 0;
      for (let i = 0; i < g.count; i++) {
        this.spawnQueue.push({
          type: g.type,
          hpScale: plan.hpScale,
          at: this.time + baseDelay + i * g.interval,
          spawnIdx: i,
        });
      }
    }
    this.spawnQueue.sort((a, b) => a.at - b.at);
    const isBoss = this.wave % 5 === 0;
    this.addFloatText(this.map.hqNode.x, this.map.hqNode.y - 32, `⚠ 第 ${this.wave} 波巨怪逼近街區！`, '#ff4757');
    this.showToast(
      isBoss ? `⚠ 第 ${this.wave} 波 BOSS：赤紅母體巨怪來襲！` : `⚠ 第 ${this.wave} 波紅光巨怪正逼近安全區`,
      'danger',
      isBoss ? 3.4 : 2.5
    );
  }

  // --- Main Fixed-Timestep Simulation ---
  step(dt) {
    if (this.paused || this.status !== 'playing') return;
    this.time += dt;
    if (this.screenShake > 0) this.screenShake = Math.max(0, this.screenShake - dt * 26);
    if (this.toast) {
      this.toast.timer -= dt;
      if (this.toast.timer <= 0) this.toast = null;
    }

    // 1. Wave Director (paused during onboarding tutorial)
    if (this.waveState === 'prep') {
      if (!this.tutorial.active) {
        this.waveTimer -= dt;
        if (this.waveTimer <= 0) this.startNextWave();
      }
    } else {
      while (this.spawnQueue.length > 0 && this.spawnQueue[0].at <= this.time) {
        const item = this.spawnQueue.shift();
        const nodeId = this.map.spawnNodeIds[(item.spawnIdx + this.wave) % this.map.spawnNodeIds.length];
        this.createMonster(item.type, nodeId, 'assault', item.hpScale);
      }
      const assaultAlive = this.monsters.some((m) => m.role === 'assault');
      if (this.spawnQueue.length === 0 && !assaultAlive) {
        const clearBonus = 35 + this.wave * 12;
        this.money += clearBonus;
        this.score += clearBonus * 4;
        this.addFloatText(this.map.hqNode.x, this.map.hqNode.y - 28, `第 ${this.wave} 波守住! +$${clearBonus}`, '#00e68a');
        this.showToast(`第 ${this.wave} 波成功守住！獎勵 +$${clearBonus}`, 'success', 2.4);

        // Keep at least 2 roaming patrol red monsters on the streets for Last Guy tension!
        const patrolCount = this.monsters.filter((m) => m.role === 'patrol').length;
        if (patrolCount < 2) this.spawnInitialPatrolMonsters();

        if (!this.endless && this.wave >= this.maxWaves) {
          this.status = 'victory';
          if (this.callbacks.onStateChange) this.callbacks.onStateChange(this.status);
          return;
        }
        this.waveState = 'prep';
        this.waveTimer = 6.5;
      }
    }

    // 2. Free-Roam Hero Movement & Building Rescue / Encirclement
    this.updateHero(dt);
    this.updateBuildingsAndRescue(dt);

    // 3. Flowing White-Dot Citizen Crowd & Scattered Panic Recovery
    this.updateCitizenChain(dt);
    this.updateScatteredCitizens(dt);
    this.updateEvacuation(dt);

    // 4. Giant Red-Glowing Monsters
    this.updateMonsters(dt);

    // 5. Rooftop Defense Turrets & Combat
    this.updateTowers(dt);
    this.updateProjectiles(dt);
    this.updateVisualFx(dt);
  }

  recordHeroTrail(x, y) {
    const tr = this.hero.trail;
    const prev = tr[tr.length - 1];
    const seg = prev ? Math.hypot(x - prev.x, y - prev.y) : 0;
    if (seg < TRAIL_STEP_METERS && tr.length > 0) return;
    this.hero.totalDist += seg;
    tr.push({ x, y, cumDist: this.hero.totalDist });

    // Keep plenty of trail length for up to 360+ citizens!
    const neededLen = Math.max(120, this.line.length * 4.4 + 90);
    const minDist = this.hero.totalDist - neededLen;
    while (tr.length > 2 && tr[1].cumDist < minDist) {
      tr.shift();
    }
  }

  sampleTrailAtBackDist(backDist) {
    const targetDist = this.hero.totalDist - backDist;
    const tr = this.hero.trail;
    if (tr.length === 0) return { x: this.hero.x, y: this.hero.y, angle: this.hero.angle };
    if (targetDist <= tr[0].cumDist) {
      const a = tr[0];
      const b = tr[1] || a;
      return { x: a.x, y: a.y, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    for (let i = tr.length - 1; i > 0; i--) {
      const curr = tr[i];
      const prev = tr[i - 1];
      if (targetDist >= prev.cumDist) {
        const span = Math.max(0.001, curr.cumDist - prev.cumDist);
        const t = (targetDist - prev.cumDist) / span;
        return {
          x: prev.x + (curr.x - prev.x) * t,
          y: prev.y + (curr.y - prev.y) * t,
          angle: Math.atan2(curr.y - prev.y, curr.x - prev.x),
        };
      }
    }
    return { x: this.hero.x, y: this.hero.y, angle: this.hero.angle };
  }

  updateHero(dt) {
    const h = this.hero;
    if (h.invulnTimer > 0) h.invulnTimer = Math.max(0, h.invulnTimer - dt);

    const ix = (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
    const iy = (this.input.down ? 1 : 0) - (this.input.up ? 1 : 0);
    const mag = Math.hypot(ix, iy);

    const wantsSprint = this.input.sprint && mag > 0.1 && h.stamina > 3;
    h.sprinting = wantsSprint;
    if (wantsSprint) {
      h.stamina = Math.max(0, h.stamina - dt * 38);
    } else {
      h.stamina = Math.min(100, h.stamina + dt * 24);
    }

    const speed = wantsSprint ? h.sprintSpeed : h.baseSpeed;
    if (mag > 0.05) {
      const ux = ix / mag;
      const uy = iy / mag;
      h.vx = ux * speed;
      h.vy = uy * speed;
      h.angle = Math.atan2(uy, ux);
    } else {
      h.vx *= 0.72;
      h.vy *= 0.72;
    }

    const nextX = h.x + h.vx * dt;
    const nextY = h.y + h.vy * dt;

    // Keep within playable district bounds + smooth building wall-sliding!
    const b = this.map.bounds;
    const clampedX = Math.max(b.minX - 28, Math.min(b.maxX + 28, nextX));
    const clampedY = Math.max(b.minY - 28, Math.min(b.maxY + 28, nextY));
    const resolved = resolveCircleBuildings(clampedX, clampedY, 5.5, this.map.buildings);

    h.x = resolved.x;
    h.y = resolved.y;

    this.recordHeroTrail(h.x, h.y);
  }

  addCitizenToLine(spawnX, spawnY) {
    if (this.line.length >= MAX_LINE_CITIZENS) return false;
    this.line.push({
      x: spawnX,
      y: spawnY,
      latOff: (Math.random() - 0.5) * 7.2,
      phase: Math.random() * Math.PI * 2,
    });
    if (this.line.length > this.maxLineLength) this.maxLineLength = this.line.length;
    if (this.tutorial.active && this.tutorial.step === 0) {
      this.tutorial.peakLine = Math.max(this.tutorial.peakLine, this.line.length);
      if (this.line.length >= 10) {
        this.tutorial.step = 1;
        sfx.bank(2);
      }
    }
    return true;
  }

  updateBuildingsAndRescue(dt) {
    const h = this.hero;
    const heroMoving = Math.hypot(h.vx, h.vy) > 10;

    for (const b of this.map.buildings) {
      const st = this.buildingStates.get(b.id);
      if (!st) continue;
      if (st.encircledFlash > 0) st.encircledFlash = Math.max(0, st.encircledFlash - dt);

      // Slowly replenish sheltered survivors over time so long games always have rescues!
      if (st.citizens < st.maxCitizens && st.maxCitizens > 0) {
        st.refillTimer -= dt;
        if (st.refillTimer <= 0) {
          st.citizens = Math.min(st.maxCitizens, st.citizens + Math.ceil(st.maxCitizens * 0.45));
          st.refillTimer = 28 + Math.random() * 18;
        }
      }

      if (st.citizens <= 0) {
        st.lastAngle = null;
        st.sweptAngle = 0;
        continue;
      }

      const distToCenter = Math.hypot(h.x - b.cx, h.y - b.cy);

      // 1. Building Encirclement Detector (Signature The Last Guy mechanic!)
      if (distToCenter <= b.radius + 46) {
        const ang = Math.atan2(h.y - b.cy, h.x - b.cx);
        if (st.lastAngle !== null && heroMoving) {
          const delta = normalizeAngleDelta(ang - st.lastAngle);
          if (Math.abs(delta) < 1.2) {
            st.sweptAngle += delta;
          }
        }
        st.lastAngle = ang;

        // Completed ~280° encirclement around building -> MASS RESCUE BURST!
        if (Math.abs(st.sweptAngle) >= 4.85) {
          const rescuedNow = st.citizens;
          st.citizens = 0;
          st.sweptAngle = 0;
          st.lastAngle = null;
          st.encircledFlash = 1.2;
          this.encirclements += 1;
          this.score += rescuedNow * 15;
          sfx.blockSurge();
          this.screenShake = Math.max(this.screenShake, 5);

          for (let k = 0; k < rescuedNow; k++) {
            const a = (k / Math.max(1, rescuedNow)) * Math.PI * 2;
            const px = b.cx + Math.cos(a) * (b.radius + 4);
            const py = b.cy + Math.sin(a) * (b.radius + 4);
            this.addCitizenToLine(px, py);
          }
          this.spawnBurstParticles(b.cx, b.cy, '#ffffff', 18, 85);
          this.addFloatText(b.cx, b.cy - 12, `⚡ 包圍救援！全棟 ${rescuedNow} 人加入人龍！`, '#00f0ff');
          this.showToast(`⚡ 包圍成功！${b.name || '大樓'} 全棟 ${rescuedNow} 人加入人龍`, 'success', 2.4);
          continue;
        }
      } else {
        st.lastAngle = null;
        st.sweptAngle *= Math.max(0, 1 - dt * 1.4);
      }

      // 2. Proximity Sidewalk Lure (citizens stream out when hero walks closely beside building!)
      if (distToCenter <= b.radius + 22) {
        // Confirm exact closest edge distance so narrow streets feel great
        let edgeDist = Infinity;
        let exitPt = { x: h.x, y: h.y };
        for (let i = 0; i < b.points.length; i++) {
          const p1 = b.points[i];
          const p2 = b.points[(i + 1) % b.points.length];
          const res = closestPointOnSegment(h.x, h.y, p1.x, p1.y, p2.x, p2.y);
          if (res.dist < edgeDist) {
            edgeDist = res.dist;
            exitPt = res;
          }
        }
        if (edgeDist <= 18) {
          st.lureAccum += dt * 7.5;
          while (st.lureAccum >= 1 && st.citizens > 0) {
            st.lureAccum -= 1;
            if (this.addCitizenToLine(exitPt.x, exitPt.y)) {
              st.citizens -= 1;
              if (this.line.length % 3 === 1) sfx.pickup(Math.min(10, Math.floor(this.line.length / 8)));
            } else {
              break;
            }
          }
        }
      }
    }
  }

  updateCitizenChain(dt) {
    const tight = this.hero.sprinting ? 0.34 : 1.0;
    const spacing = this.hero.sprinting ? 2.4 : 3.4; // Dense flowing ribbon of white dots!
    const followSpeed = Math.min(1, dt * (this.hero.sprinting ? 18 : 13));

    for (let i = 0; i < this.line.length; i++) {
      const c = this.line[i];
      const backDist = 9 + i * spacing;
      const pt = this.sampleTrailAtBackDist(backDist);
      const nx = -Math.sin(pt.angle);
      const ny = Math.cos(pt.angle);
      const wobble = Math.sin(this.time * 5.2 + c.phase) * 0.9 * tight;
      const tx = pt.x + nx * (c.latOff * tight + wobble);
      const ty = pt.y + ny * (c.latOff * tight + wobble);

      c.x += (tx - c.x) * followSpeed;
      c.y += (ty - c.y) * followSpeed;
    }
  }

  updateScatteredCitizens(dt) {
    const h = this.hero;
    for (let i = this.scattered.length - 1; i >= 0; i--) {
      const sc = this.scattered[i];
      sc.ttl -= dt;
      if (sc.ttl <= 0) {
        this.scattered.splice(i, 1);
        continue;
      }
      sc.x += sc.vx * dt;
      sc.y += sc.vy * dt;
      sc.vx *= 0.92;
      sc.vy *= 0.92;
      const res = resolveCircleBuildings(sc.x, sc.y, 3, this.map.buildings);
      sc.x = res.x;
      sc.y = res.y;

      // Re-collect scattered panicked citizens when hero runs close!
      if (Math.hypot(h.x - sc.x, h.y - sc.y) < 22) {
        this.scattered.splice(i, 1);
        this.addCitizenToLine(sc.x, sc.y);
      }
    }
  }

  updateEvacuation(dt) {
    const h = this.hero;
    let evacZone = null;
    let zoneBonus = 1.0;

    if (Math.hypot(h.x - this.map.hqNode.x, h.y - this.map.hqNode.y) <= 46) {
      evacZone = { x: this.map.hqNode.x, y: this.map.hqNode.y, name: '安全撤離區' };
    }
    for (const t of this.towers) {
      if (t.type !== 'relay') continue;
      const st = TOWER_DEFS.relay.stats[t.level - 1];
      if (Math.hypot(h.x - t.x, h.y - t.y) <= st.evacRadius) {
        evacZone = { x: t.x, y: t.y, name: '前線撤離站' };
        zoneBonus = Math.max(zoneBonus, st.evacBonus);
      }
    }

    if (evacZone && this.line.length > 0) {
      // Lock in the chain multiplier at the moment evacuation starts so huge lines get FULL combo payout!
      if (h.evacBatchCount === 0) {
        h.evacBatchMult = this.getLineStats().multiplier;
      }

      h.evacAccum += dt * 36; // Rapid-fire pouring of white dots into Safe Zone!
      while (h.evacAccum >= 1 && this.line.length > 0) {
        h.evacAccum -= 1;
        const citizen = this.line.shift();
        const earn = Math.round(5 * h.evacBatchMult * zoneBonus);
        this.money += earn;
        this.totalBanked += earn;
        this.totalRescued += 1;
        this.score += earn * 4;
        h.evacBatchCount += 1;
        h.evacBatchCash += earn;

        this.evacDots.push({
          x: citizen.x,
          y: citizen.y,
          tx: evacZone.x,
          ty: evacZone.y,
          life: 0.28,
          maxLife: 0.28,
        });

        if (h.evacBatchCount % 5 === 1) sfx.bank(Math.min(4, Math.ceil(h.evacBatchCount / 10)));
      }

      // Finished emptying the line into Safe Zone!
      if (this.line.length === 0 && h.evacBatchCount > 0) {
        this.spawnBurstParticles(evacZone.x, evacZone.y, '#00e68a', 22, 95);
        this.addFloatText(
          evacZone.x,
          evacZone.y - 24,
          `${evacZone.name} 救出 ${h.evacBatchCount} 人! +$${h.evacBatchCash} (×${h.evacBatchMult.toFixed(1)})`,
          '#00e68a'
        );
        if (this.tutorial.active && this.tutorial.step <= 1) {
          this.tutorial.step = this.towers.length > 0 ? 3 : 2;
        }
        h.evacBatchCount = 0;
        h.evacBatchCash = 0;
      }
    } else if (h.evacBatchCount > 0) {
      // Player left zone partway through evacuation — show summary for evacuated batch
      this.addFloatText(
        h.x,
        h.y - 18,
        `已撤離 ${h.evacBatchCount} 人 +$${h.evacBatchCash}`,
        '#00e68a'
      );
      if (this.tutorial.active && this.tutorial.step <= 1) {
        this.tutorial.step = this.towers.length > 0 ? 3 : 2;
      }
      h.evacBatchCount = 0;
      h.evacBatchCash = 0;
    }

    for (let i = this.evacDots.length - 1; i >= 0; i--) {
      const d = this.evacDots[i];
      d.life -= dt;
      d.x += (d.tx - d.x) * Math.min(1, dt * 14);
      d.y += (d.ty - d.y) * Math.min(1, dt * 14);
      if (d.life <= 0) this.evacDots.splice(i, 1);
    }
  }

  // --- Giant Red-Glowing Monsters ---
  cutLineAt(cutIndex, monster) {
    if (cutIndex < 0 || cutIndex >= this.line.length) return;
    const lost = this.line.splice(cutIndex);
    this.screenShake = Math.max(this.screenShake, 9);
    sfx.cargoBurst();

    // Scatter up to 60 visual panicked citizens back onto street (re-collectable!)
    const maxScatter = Math.min(lost.length, 60);
    for (let i = 0; i < maxScatter; i++) {
      const c = lost[i];
      const ang = Math.atan2(c.y - monster.y, c.x - monster.x) + (Math.random() - 0.5) * 1.4;
      const sp = 35 + Math.random() * 55;
      this.scattered.push({
        x: c.x,
        y: c.y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        ttl: 14.0,
      });
    }
    this.spawnBurstParticles(monster.x, monster.y, '#ff2e4c', 16, 85);
    this.addFloatText(monster.x, monster.y - 20, `💥 人龍被切斷！${lost.length} 人四散快救回！`, '#ff4757');
  }

  updateMonsters(dt) {
    const h = this.hero;

    for (let i = this.monsters.length - 1; i >= 0; i--) {
      const m = this.monsters[i];
      if (m.hp <= 0) {
        this.monsters.splice(i, 1);
        continue;
      }

      m.pulsePhase += dt * 4.2;
      if (m.hitFlash > 0) m.hitFlash = Math.max(0, m.hitFlash - dt * 5);
      if (m.slowTimer > 0) {
        m.slowTimer -= dt;
        if (m.slowTimer <= 0) m.slowFactor = 1;
      }
      if (m.stunTimer > 0) {
        m.stunTimer -= dt;
        continue;
      }

      const tierCfg = this.map.tierConfig[m.edge.tier];
      const stepDist = m.def.speed * tierCfg.enemySpeed * m.slowFactor * dt;
      m.distAlongEdge += stepDist;

      let removed = false;
      while (m.distAlongEdge >= m.edge.length) {
        const overflow = m.distAlongEdge - m.edge.length;
        const arrivedId = m.toNodeId;

        if (m.role === 'assault' && arrivedId === this.map.hqNode.id) {
          this.hqHp = Math.max(0, this.hqHp - m.def.hqDamage);
          this.screenShake = 14;
          sfx.hqHit();
          this.spawnBurstParticles(this.map.hqNode.x, this.map.hqNode.y, '#ff1738', 22, 95);
          this.addFloatText(this.map.hqNode.x, this.map.hqNode.y - 24, `安全區受創 -${m.def.hqDamage}!`, '#ff2e4c');
          this.monsters.splice(i, 1);
          removed = true;
          if (this.hqHp <= 0) {
            this.status = 'gameover';
            if (this.callbacks.onStateChange) this.callbacks.onStateChange(this.status);
          }
          break;
        }

        let nextNodeId = null;
        let nextEdge = null;
        if (m.role === 'assault') {
          nextNodeId = this.map.flowField.nextNode.get(arrivedId);
          const eid = this.map.flowField.nextEdge.get(arrivedId);
          nextEdge = eid ? this.map.edgeById.get(eid) : null;
        } else {
          // Patrol monsters roam freely along avenues & roundabouts without entering Safe Zone!
          const curNode = this.map.nodes.get(arrivedId);
          const opts = curNode.adj.filter((nb) => {
            if (nb.to === this.map.hqNode.id) return false;
            const n = this.map.nodes.get(nb.to);
            return Math.hypot(n.x - this.map.hqNode.x, n.y - this.map.hqNode.y) > 78;
          });
          const noBack = opts.filter((nb) => nb.to !== m.fromNodeId);
          const pool = noBack.length > 0 ? noBack : opts.length > 0 ? opts : curNode.adj;
          const pick = pool[Math.floor(Math.random() * pool.length)];
          nextNodeId = pick.to;
          nextEdge = pick.edge;
        }

        if (!nextNodeId || !nextEdge) {
          this.monsters.splice(i, 1);
          removed = true;
          break;
        }
        m.fromNodeId = arrivedId;
        m.toNodeId = nextNodeId;
        m.edge = nextEdge;
        m.distAlongEdge = overflow;
      }

      if (removed) continue;

      const fromN = this.map.nodes.get(m.fromNodeId);
      const toN = this.map.nodes.get(m.toNodeId);
      const frac = Math.max(0, Math.min(1, m.distAlongEdge / Math.max(1, m.edge.length)));
      m.angle = Math.atan2(toN.y - fromN.y, toN.x - fromN.x);
      m.x = fromN.x + (toN.x - fromN.x) * frac;
      m.y = fromN.y + (toN.y - fromN.y) * frac;
      m.distToHq = Math.max(0, (m.edge.length - m.distAlongEdge) + (this.map.flowField.dist.get(m.toNodeId) || 0));

      // Skip monster collision penalties while in tutorial step 0-2 so learning is frustration-free
      if (this.tutorial.active) continue;

      // 1. Check collision with Hero (knockback + partial scatter, NO instant Game Over!)
      if (h.invulnTimer <= 0 && Math.hypot(m.x - h.x, m.y - h.y) < m.def.radius + 6) {
        h.invulnTimer = 2.0;
        const pushAng = Math.atan2(h.y - m.y, h.x - m.x);
        const pushed = resolveCircleBuildings(
          h.x + Math.cos(pushAng) * 26,
          h.y + Math.sin(pushAng) * 26,
          5.5,
          this.map.buildings
        );
        h.x = pushed.x;
        h.y = pushed.y;
        if (this.line.length > 0) {
          this.cutLineAt(Math.max(0, this.line.length - Math.min(12, this.line.length)), m);
        } else {
          this.screenShake = 8;
          sfx.cargoBurst();
          this.addFloatText(h.x, h.y - 16, '⚡ 遭到巨怪衝擊！', '#ff4757');
        }
      }

      // 2. Check if monster slices into the middle of the white-dot human chain!
      if (this.line.length > 0 && h.invulnTimer <= 0.4) {
        const hitRad = m.def.radius + 3.5;
        // Sample every 2nd citizen for ultra-fast O(N) performance even with 350 citizens
        for (let c = 0; c < this.line.length; c += 2) {
          const citizen = this.line[c];
          if (Math.hypot(m.x - citizen.x, m.y - citizen.y) < hitRad) {
            this.cutLineAt(c, m);
            h.invulnTimer = 1.2;
            break;
          }
        }
      }
    }
  }

  damageMonster(monster, amount, fxColor = '#00f0ff') {
    if (monster.hp <= 0) return;
    monster.hp -= amount;
    monster.hitFlash = 1.0;
    if (monster.hp <= 0) {
      this.kills += 1;
      this.money += monster.def.bounty;
      this.score += monster.def.bounty * 6;
      this.spawnBurstParticles(
        monster.x,
        monster.y,
        '#ff2e4c',
        monster.type === 'overlord' ? 36 : 16,
        monster.type === 'overlord' ? 120 : 75
      );
      this.addFloatText(
        monster.x,
        monster.y - 16,
        `${monster.def.name} 擊倒! +$${monster.def.bounty}`,
        '#ffd166'
      );
      if (monster.type === 'overlord') this.screenShake = 14;
    } else if (Math.random() < 0.35) {
      this.particles.push({
        x: monster.x,
        y: monster.y,
        vx: (Math.random() - 0.5) * 45,
        vy: (Math.random() - 0.5) * 45,
        color: fxColor,
        life: 0.22,
        maxLife: 0.22,
        size: 2.5,
      });
    }
  }

  // --- Rooftop Defense Turrets ---
  updateTowers(dt) {
    for (const t of this.towers) {
      if (t.pulseAnim > 0) t.pulseAnim = Math.max(0, t.pulseAnim - dt * 3);
      const def = TOWER_DEFS[t.type];
      const st = def.stats[t.level - 1];
      const range = st.range * t.rangeBonus;

      t.cooldown -= dt;
      if (t.cooldown > 0) continue;

      // Prioritize assault monsters closest to Safe Zone, then nearby patrol monsters!
      let bestTarget = null;
      let bestPriority = Infinity;
      for (const m of this.monsters) {
        if (m.hp <= 0) continue;
        const d = Math.hypot(m.x - t.x, m.y - t.y);
        if (d > range) continue;
        const prio = m.role === 'assault' ? m.distToHq : 1000 + d;
        if (prio < bestPriority) {
          bestPriority = prio;
          bestTarget = m;
        }
      }

      if (!bestTarget) continue;

      t.cooldown = 1 / st.fireRate;
      t.angle = Math.atan2(bestTarget.y - t.y, bestTarget.x - t.x);
      t.pulseAnim = 1.0;
      sfx.shoot(t.type);

      if (t.type === 'pulse') {
        this.projectiles.push({
          x: t.x,
          y: t.y,
          vx: Math.cos(t.angle) * 430,
          vy: Math.sin(t.angle) * 430,
          targetId: bestTarget.id,
          damage: st.damage,
          slow: st.slow,
          color: def.color,
          life: 0.8,
        });
      } else if (t.type === 'railgun') {
        const endX = t.x + Math.cos(t.angle) * range * 1.12;
        const endY = t.y + Math.sin(t.angle) * range * 1.12;
        const dirX = Math.cos(t.angle);
        const dirY = Math.sin(t.angle);
        let hits = 0;
        for (const m of this.monsters) {
          if (m.hp <= 0 || hits >= st.pierce) continue;
          const relX = m.x - t.x;
          const relY = m.y - t.y;
          const along = relX * dirX + relY * dirY;
          if (along < 0 || along > range * 1.15) continue;
          const perp = Math.abs(relX * -dirY + relY * dirX);
          if (perp <= m.def.radius + 9) {
            this.damageMonster(m, st.damage, def.color);
            hits++;
          }
        }
        this.beams.push({
          x1: t.x,
          y1: t.y,
          x2: endX,
          y2: endY,
          color: def.color,
          width: 4.2,
          life: 0.24,
          maxLife: 0.24,
        });
      } else if (t.type === 'tesla') {
        const hitSet = new Set([bestTarget.id]);
        let curr = bestTarget;
        let prevX = t.x;
        let prevY = t.y;
        let dmg = st.damage;
        for (let c = 0; c < st.chains && curr; c++) {
          this.beams.push({
            x1: prevX,
            y1: prevY,
            x2: curr.x,
            y2: curr.y,
            color: def.color,
            width: 2.8,
            life: 0.2,
            maxLife: 0.2,
            jagged: true,
          });
          this.damageMonster(curr, dmg, def.color);
          curr.stunTimer = Math.max(curr.stunTimer, 0.22);
          dmg *= 0.84;
          prevX = curr.x;
          prevY = curr.y;

          let nextM = null;
          let nextD = 92;
          for (const cand of this.monsters) {
            if (cand.hp <= 0 || hitSet.has(cand.id)) continue;
            const d = Math.hypot(cand.x - curr.x, cand.y - curr.y);
            if (d < nextD) {
              nextD = d;
              nextM = cand;
            }
          }
          if (nextM) hitSet.add(nextM.id);
          curr = nextM;
        }
      } else if (t.type === 'relay') {
        for (const m of this.monsters) {
          if (m.hp > 0 && Math.hypot(m.x - t.x, m.y - t.y) <= range) {
            this.damageMonster(m, st.damage, def.color);
            m.slowFactor = Math.min(m.slowFactor, 0.65);
            m.slowTimer = Math.max(m.slowTimer, 1.2);
          }
        }
        this.beams.push({
          ring: true,
          x1: t.x,
          y1: t.y,
          radius: range,
          color: def.color,
          life: 0.28,
          maxLife: 0.28,
        });
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }
      const target = this.monsters.find((m) => m.id === p.targetId && m.hp > 0);
      if (target) {
        const ang = Math.atan2(target.y - p.y, target.x - p.x);
        p.vx = Math.cos(ang) * 440;
        p.vy = Math.sin(ang) * 440;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      let hit = false;
      for (const m of this.monsters) {
        if (m.hp <= 0) continue;
        if (Math.hypot(m.x - p.x, m.y - p.y) <= m.def.radius + 7) {
          this.damageMonster(m, p.damage, p.color);
          if (p.slow) {
            m.slowFactor = Math.min(m.slowFactor, 1 - p.slow);
            m.slowTimer = Math.max(m.slowTimer, 1.8);
          }
          hit = true;
          break;
        }
      }
      if (hit) this.projectiles.splice(i, 1);
    }
  }

  spawnBurstParticles(x, y, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.3 + Math.random() * 0.7) * speed;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        color,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.55,
        size: 2.2 + Math.random() * 2.2,
      });
    }
  }

  addFloatText(x, y, text, color = '#ffffff') {
    this.floatTexts.push({ x, y, text, color, life: 1.5, maxLife: 1.5 });
  }

  updateVisualFx(dt) {
    for (let i = this.beams.length - 1; i >= 0; i--) {
      this.beams[i].life -= dt;
      if (this.beams[i].life <= 0) this.beams.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const f = this.floatTexts[i];
      f.y -= dt * 22;
      f.life -= dt;
      if (f.life <= 0) this.floatTexts.splice(i, 1);
    }
  }
}
