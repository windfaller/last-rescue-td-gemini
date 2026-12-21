/**
 * Satellite Aerial Map + Thermal Vision Renderer (Inspired by PS3 "The Last Guy")
 * - Aligns live Esri World Imagery satellite tiles (Z=17) to exact OSM metric world coords
 * - Seamless high-detail photogrammetric aerial city layer underneath (works offline/CSP too!)
 * - Renders hundreds of glowing white-dot citizens streaming behind the Hero
 * - Renders giant pulsing red-glowing monsters casting crimson danger light on streets
 * - Supports Space/E FLIR Thermal Scanner overlay + rooftop defense turrets + interactive tutorial beacons
 */

import { TOWER_DEFS } from '../engine/config.js';
import { EMBEDDED_ASSETS } from '../assets/embeddedAssets.js';

const TILE_METERS_PER_DEG = 111320;
const SAT_ZOOM = 17;

function latLonToTileFloat(lat, lon, z) {
  const n = Math.pow(2, z);
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function tileToLatLon(tx, ty, z) {
  const n = Math.pow(2, z);
  const lon = (tx / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
  const lat = (latRad * 180) / Math.PI;
  return { lat, lon };
}

export class CyberMapRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 1280;
    this.height = 720;

    this.satelliteEnabled = true;
    this.satelliteTilesLoaded = 0;
    this.tileCache = new Map();

    this.assets = {};
    if (typeof Image !== 'undefined') {
      for (const [key, src] of [
        ['kaiju', EMBEDDED_ASSETS.KAIJU_BOSS],
        ['hq', EMBEDDED_ASSETS.HQ_BEACON],
      ]) {
        const img = new Image();
        const entry = { img, ready: false };
        img.onload = () => {
          entry.ready = true;
        };
        img.src = src;
        this.assets[key] = entry;
      }
    }

    this.cam = {
      x: 0,
      y: 0,
      zoom: 1.0,
      targetZoom: 1.0,
      minZoom: 0.48,
      maxZoom: 2.6,
      followHero: false,
    };
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(320, Math.floor(rect.width));
    this.height = Math.max(240, Math.floor(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  fitToMap(map) {
    const b = map.bounds;
    const topSafe = 68;
    const bottomSafe = 118;
    const sideSafe = 48;
    const availW = Math.max(260, this.width - sideSafe * 2);
    const availH = Math.max(200, this.height - topSafe - bottomSafe);
    const spanW = Math.max(220, b.width + 64);
    const spanH = Math.max(220, b.height + 64);
    const fitZoom = Math.max(0.48, Math.min(1.55, Math.min(availW / spanW, availH / spanH)));
    const verticalOffsetWorld = (bottomSafe - topSafe) / (2 * fitZoom);
    this.cam.x = (b.minX + b.maxX) / 2;
    this.cam.y = (b.minY + b.maxY) / 2 + verticalOffsetWorld;
    this.cam.zoom = fitZoom;
    this.cam.targetZoom = fitZoom;
    this.preloadSatelliteTiles(map);
  }

  preloadSatelliteTiles(map) {
    if (!map || !Number.isFinite(map.centerLat)) return;
    const c = latLonToTileFloat(map.centerLat, map.centerLon, SAT_ZOOM);
    const cx = Math.floor(c.x);
    const cy = Math.floor(c.y);
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = -3; dy <= 3; dy++) {
        const tx = cx + dx;
        const ty = cy + dy;
        const key = `${SAT_ZOOM}/${tx}/${ty}`;
        if (this.tileCache.has(key)) continue;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const entry = { img, ready: false, failed: false, tx, ty };
        img.onload = () => {
          entry.ready = true;
          this.satelliteTilesLoaded += 1;
        };
        img.onerror = () => {
          entry.failed = true;
        };
        img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${SAT_ZOOM}/${ty}/${tx}`;
        this.tileCache.set(key, entry);
      }
    }
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.width / 2) / this.cam.zoom + this.cam.x,
      y: (sy - this.height / 2) / this.cam.zoom + this.cam.y,
    };
  }

  adjustZoom(delta, anchorScreenX = this.width / 2, anchorScreenY = this.height / 2) {
    const before = this.screenToWorld(anchorScreenX, anchorScreenY);
    const factor = delta < 0 ? 1.14 : 1 / 1.14;
    this.cam.targetZoom = Math.max(this.cam.minZoom, Math.min(this.cam.maxZoom, this.cam.targetZoom * factor));
    this.cam.zoom = this.cam.targetZoom;
    const after = this.screenToWorld(anchorScreenX, anchorScreenY);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
  }

  panByScreen(dx, dy) {
    this.cam.followHero = false;
    this.cam.x -= dx / this.cam.zoom;
    this.cam.y -= dy / this.cam.zoom;
  }

  render(game) {
    const ctx = this.ctx;
    const map = game.map;
    const thermal = game.isThermalActive ? game.isThermalActive() : game.input.thermal;

    if (this.cam.followHero) {
      this.cam.x += (game.hero.x - this.cam.x) * 0.14;
      this.cam.y += (game.hero.y - this.cam.y) * 0.14;
    }

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Aerial Urban Ground Base (Satellite Slate-Concrete)
    ctx.fillStyle = thermal ? '#050c1b' : '#1b222c';
    ctx.fillRect(0, 0, this.width, this.height);

    const shakeX = game.screenShake > 0 ? (Math.random() - 0.5) * game.screenShake : 0;
    const shakeY = game.screenShake > 0 ? (Math.random() - 0.5) * game.screenShake : 0;
    ctx.translate(this.width / 2 + shakeX, this.height / 2 + shakeY);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);

    // 2. Live Esri High-Resolution Satellite Aerial Tiles (if available online!)
    const drewLiveSat = this.satelliteEnabled && this.drawSatelliteTiles(ctx, map, thermal);

    // 3. Water & Parks
    this.drawWaterAndParks(ctx, map, game.time, drewLiveSat);

    // 4. Photogrammetric Aerial Streets, Crosswalks & Roundabouts
    this.drawAerialRoads(ctx, map, drewLiveSat, thermal);

    // 5. Real Buildings with Directional Sunlight Shadows & Rooftop Details
    this.drawAerialBuildings(ctx, map, game, drewLiveSat, thermal);

    // 5b. Closed-Lasso Region Rescue Polygon Flashes & Combat Decals
    this.drawLassoFlashes(ctx, game);
    this.drawDecals(ctx, game);

    // 6. Street Labels
    this.drawRoadLabels(ctx, map);

    // 7. Thermal Scanner Dark Wash (when Space/E held -> makes white crowd & orange heat POP!)
    if (thermal) {
      ctx.fillStyle = 'rgba(4, 15, 36, 0.52)';
      ctx.fillRect(map.bounds.minX - 400, map.bounds.minY - 400, map.bounds.width + 800, map.bounds.height + 800);
    }

    // 8. Trapped Citizen Thermal Signatures & Encirclement Progress Rings
    this.drawBuildingCitizenHeat(ctx, map, game, thermal);

    // 9. Perimeter Monster Entry Gateways & Safe Evacuation Zone
    this.drawSpawnGateways(ctx, map, game);
    this.drawSafeZone(ctx, map, game);

    // 10. Clickable Rooftop Turret Slots & Built Defense Turrets
    this.drawBuildSlots(ctx, map, game);
    this.drawTowers(ctx, game);

    // 10b. Active Glowing Lasso Trace & Near-Closure Snap Indicator
    this.drawLassoTrace(ctx, game, thermal);

    // 11. THE LAST GUY SIGNATURE: Flowing White-Dot Citizen Chain + Scattered Panicked Dots + Hero!
    this.drawCitizenCrowdAndHero(ctx, game);

    // 12. THE LAST GUY SIGNATURE: Giant Pulsing Red-Glowing Monsters!
    this.drawRedMonsters(ctx, game, thermal);

    // 13. Combat Beams, Projectiles, Shockwaves, Particles & Floating Callouts
    this.drawBeamsAndProjectiles(ctx, game);
    this.drawShockwaves(ctx, game);
    this.drawParticlesAndText(ctx, game);

    // 14. Interactive Tutorial On-Map Beacons
    if (game.tutorial && game.tutorial.active) {
      this.drawTutorialGuides(ctx, game);
    }

    ctx.restore();

    // 15. Screen-space Cinematic Aerial Vignette, Danger Vignette & Thermal Sweep Bar
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    const vig = ctx.createRadialGradient(
      this.width / 2,
      this.height / 2,
      Math.min(this.width, this.height) * 0.34,
      this.width / 2,
      this.height / 2,
      Math.max(this.width, this.height) * 0.72
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, thermal ? 'rgba(2, 10, 26, 0.58)' : 'rgba(3, 6, 12, 0.44)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, this.width, this.height);

    if (game.dangerLevel > 0.02) {
      const dPulse = 0.65 + Math.sin(game.time * 9.5) * 0.35;
      const dAlpha = Math.min(0.65, game.dangerLevel * (0.36 + dPulse * 0.24));
      const dvig = ctx.createRadialGradient(
        this.width / 2,
        this.height / 2,
        Math.min(this.width, this.height) * 0.28,
        this.width / 2,
        this.height / 2,
        Math.max(this.width, this.height) * 0.72
      );
      dvig.addColorStop(0, 'rgba(255, 20, 48, 0)');
      dvig.addColorStop(0.68, `rgba(255, 16, 44, ${dAlpha * 0.36})`);
      dvig.addColorStop(1, `rgba(255, 12, 38, ${dAlpha})`);
      ctx.fillStyle = dvig;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    if (game.hqHitFlash > 0.01) {
      ctx.fillStyle = `rgba(255, 24, 52, ${Math.min(0.32, game.hqHitFlash * 0.32)})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    if (thermal) {
      const scanY = ((game.time * 180) % (this.height + 60)) - 30;
      const sg = ctx.createLinearGradient(0, scanY - 24, 0, scanY + 24);
      sg.addColorStop(0, 'rgba(0, 240, 255, 0)');
      sg.addColorStop(0.5, 'rgba(0, 240, 255, 0.14)');
      sg.addColorStop(1, 'rgba(0, 240, 255, 0)');
      ctx.fillStyle = sg;
      ctx.fillRect(0, scanY - 24, this.width, 48);
    }
    ctx.restore();
  }

  drawSatelliteTiles(ctx, map, thermal) {
    const cosLat = Math.cos((map.centerLat * Math.PI) / 180);
    const c = latLonToTileFloat(map.centerLat, map.centerLon, SAT_ZOOM);
    const cx = Math.floor(c.x);
    const cy = Math.floor(c.y);
    let anyDrawn = false;

    ctx.save();
    // Slightly grade satellite imagery so white dots & crimson monsters pop vividly like PS3 The Last Guy
    ctx.globalAlpha = thermal ? 0.45 : 0.88;
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = -3; dy <= 3; dy++) {
        const key = `${SAT_ZOOM}/${cx + dx}/${cy + dy}`;
        const entry = this.tileCache.get(key);
        if (!entry || !entry.ready) continue;
        const nw = tileToLatLon(entry.tx, entry.ty, SAT_ZOOM);
        const se = tileToLatLon(entry.tx + 1, entry.ty + 1, SAT_ZOOM);
        const x1 = (nw.lon - map.centerLon) * cosLat * TILE_METERS_PER_DEG;
        const y1 = -(nw.lat - map.centerLat) * TILE_METERS_PER_DEG;
        const x2 = (se.lon - map.centerLon) * cosLat * TILE_METERS_PER_DEG;
        const y2 = -(se.lat - map.centerLat) * TILE_METERS_PER_DEG;
        ctx.drawImage(entry.img, x1, y1, x2 - x1, y2 - y1);
        anyDrawn = true;
      }
    }
    if (anyDrawn && !thermal) {
      // Subtle atmospheric dark vignette grade over real satellite tiles for high-contrast gameplay readability
      ctx.fillStyle = 'rgba(8, 13, 22, 0.34)';
      ctx.fillRect(map.bounds.minX - 500, map.bounds.minY - 500, map.bounds.width + 1000, map.bounds.height + 1000);
    }
    ctx.restore();
    return anyDrawn;
  }

  drawWaterAndParks(ctx, map, time, drewLiveSat) {
    ctx.save();
    for (const wp of map.waterPolygons) {
      ctx.beginPath();
      wp.points.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = drewLiveSat ? 'rgba(12, 62, 88, 0.22)' : '#13374c';
      ctx.fill();
      ctx.strokeStyle = `rgba(94, 210, 240, ${0.28 + Math.sin(time * 2) * 0.08})`;
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
    for (const pk of map.parkPolygons) {
      ctx.beginPath();
      pk.points.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = drewLiveSat ? 'rgba(26, 72, 46, 0.15)' : '#1e3a2b';
      ctx.fill();
    }
    ctx.restore();
  }

  drawAerialRoads(ctx, map, drewLiveSat, thermal) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // When live satellite imagery is active, render subtle crisp road alignment guides;
    // when using our procedural aerial ortho-photo base, render full realistic asphalt + sidewalks + crosswalks!
    const order = ['pedestrian', 'tertiary', 'secondary', 'primary'];

    if (!drewLiveSat) {
      // Sidewalk concrete borders
      for (const tier of order) {
        const tierEdges = map.edges.filter((e) => e.tier === tier);
        if (!tierEdges.length) continue;
        ctx.beginPath();
        for (const e of tierEdges) {
          const a = map.nodes.get(e.from);
          const b = map.nodes.get(e.to);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.strokeStyle = thermal ? '#13233b' : '#333d4a';
        ctx.lineWidth = tierEdges[0].width + 5;
        ctx.stroke();

        // Dark asphalt surface
        ctx.strokeStyle = thermal ? '#0b1629' : tier === 'pedestrian' ? '#2c343f' : '#20262f';
        ctx.lineWidth = tierEdges[0].width;
        ctx.stroke();

        // Crisp road lane markings
        if (tier === 'primary' || tier === 'secondary') {
          ctx.strokeStyle = tier === 'primary' ? 'rgba(245, 194, 86, 0.45)' : 'rgba(220, 232, 245, 0.28)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([7, 8]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (tier === 'pedestrian') {
          ctx.strokeStyle = 'rgba(148, 184, 178, 0.2)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 5]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    } else {
      // Subtle translucent tactical edge overlay over real satellite streets
      for (const tier of order) {
        const tierEdges = map.edges.filter((e) => e.tier === tier);
        if (!tierEdges.length) continue;
        ctx.beginPath();
        for (const e of tierEdges) {
          const a = map.nodes.get(e.from);
          const b = map.nodes.get(e.to);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = tierEdges[0].width * 0.65;
        ctx.stroke();
      }
    }

    // Iconic Urban Roundabouts (西門圓環 / 香堤圓環廣場)
    for (const rb of map.roundabouts) {
      ctx.beginPath();
      ctx.arc(rb.x, rb.y, rb.radius + 7, 0, Math.PI * 2);
      ctx.fillStyle = drewLiveSat ? 'rgba(255, 255, 255, 0.08)' : '#20262f';
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 210, 120, 0.35)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Central landscaped roundabout island
      ctx.beginPath();
      ctx.arc(rb.x, rb.y, rb.radius * 0.56, 0, Math.PI * 2);
      ctx.fillStyle = drewLiveSat ? 'rgba(34, 92, 58, 0.4)' : '#234733';
      ctx.fill();
      ctx.strokeStyle = 'rgba(180, 210, 190, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();
  }

  drawAerialBuildings(ctx, map, game, drewLiveSat, thermal) {
    ctx.save();
    for (const b of map.buildings) {
      const pts = b.points;
      const st = game.buildingStates.get(b.id);
      const isHovered = b.slotId && game.hoveredSlotId === b.slotId;
      const sh = b.shadowOffset;

      if (!drewLiveSat) {
        // Directional aerial sunlight cast shadow (classic satellite photography depth!)
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x + sh, p.y + sh * 0.85) : ctx.lineTo(p.x + sh, p.y + sh * 0.85)));
        ctx.closePath();
        ctx.fillStyle = 'rgba(4, 7, 13, 0.52)';
        ctx.fill();
      }

      // Main roof polygon
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();

      if (st && st.encircledFlash > 0) {
        ctx.fillStyle = `rgba(0, 240, 255, ${0.35 * st.encircledFlash})`;
      } else if (drewLiveSat) {
        ctx.fillStyle = isHovered ? 'rgba(0, 240, 255, 0.22)' : 'rgba(15, 23, 38, 0.28)';
      } else {
        ctx.fillStyle = isHovered ? 'rgba(48, 86, 118, 0.95)' : thermal ? '#111d33' : b.roofTint;
      }
      ctx.fill();

      // Parapet rooftop border
      ctx.strokeStyle = isHovered
        ? '#00f0ff'
        : st && st.encircledFlash > 0
        ? '#00f0ff'
        : drewLiveSat
        ? 'rgba(200, 225, 255, 0.26)'
        : 'rgba(175, 195, 215, 0.28)';
      ctx.lineWidth = isHovered ? 2.0 : 1.1;
      ctx.stroke();

      // Procedural aerial rooftop architecture (HVAC boxes / Helipad on skyscrapers)
      if (!drewLiveSat && !thermal) {
        ctx.fillStyle = 'rgba(20, 28, 38, 0.45)';
        ctx.strokeStyle = 'rgba(200, 215, 230, 0.16)';
        ctx.lineWidth = 0.8;
        const inset = Math.min(8, b.radius * 0.24);
        ctx.fillRect(b.cx - inset, b.cy - inset * 0.7, inset * 2, inset * 1.4);
        ctx.strokeRect(b.cx - inset, b.cy - inset * 0.7, inset * 2, inset * 1.4);

        if (b.hasHelipad) {
          ctx.beginPath();
          ctx.arc(b.cx, b.cy, Math.min(13, b.radius * 0.36), 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 209, 102, 0.45)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      // Landmark label on major named buildings
      if (b.name && (this.cam.zoom >= 0.82 || b.levels >= 38 || isHovered)) {
        ctx.fillStyle = isHovered ? '#ffffff' : 'rgba(220, 234, 248, 0.78)';
        ctx.font = `${b.levels >= 38 ? '700 9.5px' : '600 8.2px'} system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.name, b.cx, b.cy + Math.min(20, b.radius * 0.48));
      }
    }
    ctx.restore();
  }

  drawLassoFlashes(ctx, game) {
    if (!game.lassoFlashes || game.lassoFlashes.length === 0) return;
    ctx.save();
    for (const f of game.lassoFlashes) {
      if (!f.polygon || f.polygon.length < 3) continue;
      const alpha = Math.max(0, Math.min(1, f.life / Math.max(0.01, f.maxLife)));
      ctx.beginPath();
      f.polygon.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();

      if (f.buildingsRescued >= 2) {
        ctx.fillStyle = `rgba(255, 209, 102, ${0.28 * alpha})`;
        ctx.strokeStyle = `rgba(255, 209, 102, ${0.95 * alpha})`;
        ctx.lineWidth = 3.2;
      } else if (f.buildingsRescued === 1) {
        ctx.fillStyle = `rgba(0, 240, 255, ${0.24 * alpha})`;
        ctx.strokeStyle = `rgba(0, 240, 255, ${0.92 * alpha})`;
        ctx.lineWidth = 2.6;
      } else {
        ctx.fillStyle = `rgba(148, 210, 255, ${0.08 * alpha})`;
        ctx.strokeStyle = `rgba(148, 210, 255, ${0.35 * alpha})`;
        ctx.lineWidth = 1.4;
      }
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  drawDecals(ctx, game) {
    if (!game.decals || game.decals.length === 0) return;
    ctx.save();
    for (const d of game.decals) {
      const alpha = Math.max(0, Math.min(1, d.life / Math.max(0.01, d.maxLife)));
      if (d.type === 'rail_scorch') {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.globalAlpha = alpha * 0.52;
        ctx.strokeStyle = 'rgba(10, 8, 14, 0.9)';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x2, d.y2);
        ctx.stroke();

        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = alpha * 0.42;
        ctx.strokeStyle = d.color || '#ff4d8d';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      } else {
        const r = Math.max(8, d.radius || 16);
        const grad = ctx.createRadialGradient(d.x, d.y, r * 0.15, d.x, d.y, r);
        grad.addColorStop(0, `rgba(6, 8, 12, ${0.62 * alpha})`);
        grad.addColorStop(0.7, `rgba(12, 10, 14, ${0.44 * alpha})`);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = alpha * 0.58;
        ctx.strokeStyle = d.color || '#ff2e4c';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(d.x, d.y, r * 0.78, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  drawBuildingCitizenHeat(ctx, map, game, thermal) {
    ctx.save();
    for (const b of map.buildings) {
      const st = game.buildingStates.get(b.id);
      if (!st || st.citizens <= 0) continue;

      const pulse = 0.65 + Math.sin(game.time * 4.5 + b.id) * 0.35;

      // Thermal flickering orange-white citizen heat dots inside the building!
      const dotCount = Math.min(12, Math.max(3, Math.ceil(st.citizens / 4)));
      for (let i = 0; i < dotCount; i++) {
        const ang = (i * 2.39996) + b.id;
        const rad = Math.min(b.radius * 0.52, 4 + (i % 4) * 4.2);
        const dx = b.cx + Math.cos(ang) * rad;
        const dy = b.cy + Math.sin(ang) * rad;
        ctx.fillStyle = thermal
          ? `rgba(255, 225, 110, ${0.85 * pulse})`
          : `rgba(255, 185, 70, ${0.55 * pulse})`;
        ctx.beginPath();
        ctx.arc(dx, dy, thermal ? 2.4 : 1.7, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle white dashed extraction tether while actively pulling citizens
      const isPulling = st.rescueRate > 0;
      if (isPulling && st.lastExitPt) {
        ctx.beginPath();
        ctx.moveTo(st.lastExitPt.x, st.lastExitPt.y);
        ctx.lineTo(game.hero.x, game.hero.y);
        ctx.setLineDash([4, 5]);
        ctx.lineDashOffset = -game.time * 28;
        ctx.strokeStyle =
          st.rescueMode === 'partial_wrap'
            ? 'rgba(255, 255, 255, 0.72)'
            : 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = st.rescueMode === 'partial_wrap' ? 1.8 : 1.4;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Encirclement progress ring + progressive rescue pill
      const progress = st.encircleProgress || 0;
      const ringR = b.radius + 5;
      const arcColor =
        progress >= 0.85
          ? `rgba(255, 209, 102, ${0.72 + Math.sin(game.time * 12) * 0.28})`
          : progress >= 0.5
          ? '#5ef2ff'
          : '#00f0ff';

      if (progress >= 0.14) {
        ctx.beginPath();
        ctx.arc(b.cx, b.cy, ringR, 0, Math.PI * 2);
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(0, 240, 255, 0.28)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(b.cx, b.cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, progress));
        ctx.strokeStyle = arcColor;
        ctx.lineWidth = 3.2;
        ctx.stroke();
      }

      if (progress >= 0.14 || isPulling) {
        const pct = Math.min(99, Math.round(progress * 100));
        let hint;
        if (this.cam.zoom < 0.75) {
          hint = pct > 0 ? `${pct}%` : `×${st.rescueSpeedMult.toFixed(1)}`;
        } else if (isPulling) {
          hint = `×${st.rescueSpeedMult.toFixed(1)} · ${pct}%`;
        } else {
          hint = `包圍 ${pct}%`;
        }
        const pillColor = progress >= 0.85 ? '#ffd166' : isPulling ? '#5ef2ff' : '#00f0ff';
        ctx.font = '700 9.5px system-ui, sans-serif';
        const hw = ctx.measureText(hint).width + 10;
        const hy = b.cy - ringR - 11;
        ctx.fillStyle = 'rgba(5, 14, 28, 0.92)';
        ctx.beginPath();
        ctx.roundRect(b.cx - hw / 2, hy - 8, hw, 16, 4);
        ctx.fill();
        ctx.strokeStyle = pillColor;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.fillStyle = progress >= 0.85 ? '#ffe699' : '#67e8f9';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(hint, b.cx, hy);
      }

      // Crisp trapped population badge
      const label = `${st.citizens}人`;
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, monospace';
      const tw = ctx.measureText(label).width + 8;
      const bx = b.cx;
      const by = b.cy - Math.min(15, b.radius * 0.42);
      ctx.fillStyle = thermal ? 'rgba(255, 120, 20, 0.92)' : 'rgba(10, 16, 26, 0.84)';
      ctx.beginPath();
      ctx.roundRect(bx - tw / 2, by - 7.5, tw, 15, 4);
      ctx.fill();
      ctx.strokeStyle = thermal ? '#fff3b0' : 'rgba(255, 188, 66, 0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = thermal ? '#0b0f18' : '#ffd166';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx, by);
    }
    ctx.restore();
  }

  drawRoadLabels(ctx, map) {
    if (this.cam.zoom < 0.45) return;
    ctx.save();
    ctx.font = '600 9.2px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const rl of map.roadLabels) {
      if (this.cam.zoom < 0.65 && rl.tier !== 'primary' && rl.tier !== 'secondary') continue;
      ctx.save();
      ctx.translate(rl.x, rl.y);
      ctx.rotate(rl.angle);
      const w = ctx.measureText(rl.name).width + 8;
      ctx.fillStyle = 'rgba(8, 12, 20, 0.78)';
      ctx.fillRect(-w / 2, -6.5, w, 13);
      ctx.fillStyle = rl.tier === 'primary' ? '#ffe0a3' : '#d6e6f5';
      ctx.fillText(rl.name, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  drawSpawnGateways(ctx, map, game) {
    const pulse = 0.5 + Math.sin(game.time * 4.5) * 0.5;
    ctx.save();
    for (const sid of map.spawnNodeIds) {
      const n = map.nodes.get(sid);
      if (!n) continue;
      ctx.beginPath();
      ctx.arc(n.x, n.y, 11 + pulse * 5, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 46, 76, ${0.4 + pulse * 0.45})`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(n.x, n.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ff2e4c';
      ctx.fill();
    }
    ctx.restore();
  }

  drawSafeZone(ctx, map, game) {
    const hq = map.hqNode;
    const hpRatio = game.hqHp / game.hqMaxHp;
    const hasLine = game.line.length > 0;
    const pulse = Math.sin(game.time * 4.5) * 0.5 + 0.5;

    ctx.save();
    // Glowing emerald evacuation zone circle
    const grad = ctx.createRadialGradient(hq.x, hq.y, 6, hq.x, hq.y, 48);
    grad.addColorStop(0, hasLine ? 'rgba(0, 230, 138, 0.42)' : 'rgba(0, 230, 138, 0.22)');
    grad.addColorStop(1, 'rgba(0, 230, 138, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(hq.x, hq.y, 48, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(hq.x, hq.y, 44, 0, Math.PI * 2);
    ctx.setLineDash([7, 5]);
    ctx.strokeStyle = hasLine ? `rgba(0, 255, 160, ${0.65 + pulse * 0.35})` : 'rgba(0, 230, 138, 0.45)';
    ctx.lineWidth = hasLine ? 2.6 : 1.6;
    ctx.stroke();
    ctx.setLineDash([]);

    const hqSprite = this.assets?.hq;
    if (hqSprite && hqSprite.ready) {
      const rBeacon = 52;
      ctx.save();
      ctx.translate(hq.x, hq.y);
      ctx.rotate(game.time * 0.35);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = (hasLine ? 0.65 : 0.42) + pulse * 0.16;
      ctx.drawImage(hqSprite.img, -rBeacon, -rBeacon, rBeacon * 2, rBeacon * 2);
      ctx.restore();
    }

    // Rotating extraction ring & HP gauge
    ctx.beginPath();
    ctx.arc(hq.x, hq.y, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio);
    ctx.strokeStyle = hpRatio > 0.5 ? '#00e68a' : hpRatio > 0.25 ? '#ffd166' : '#ff2e4c';
    ctx.lineWidth = 3.4;
    ctx.stroke();

    ctx.fillStyle = '#eafff5';
    ctx.beginPath();
    ctx.arc(hq.x, hq.y, 6.5, 0, Math.PI * 2);
    ctx.fill();

    // Label
    const tag = hasLine ? `⬇ 帶人龍進來撤離 (${map.meta.hqName})` : `★ 安全撤離區・${map.meta.hqName}`;
    ctx.font = '700 10.5px system-ui, sans-serif';
    const tw = ctx.measureText(tag).width + 12;
    ctx.fillStyle = 'rgba(6, 14, 22, 0.9)';
    ctx.fillRect(hq.x - tw / 2, hq.y + 24, tw, 17);
    ctx.strokeStyle = '#00e68a';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(hq.x - tw / 2, hq.y + 24, tw, 17);
    ctx.fillStyle = '#a7f3d0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, hq.x, hq.y + 32.5);
    ctx.restore();
  }

  drawBuildSlots(ctx, map, game) {
    const selDef = TOWER_DEFS[game.selectedTowerType];
    const canAfford = selDef && game.money >= selDef.cost;

    ctx.save();
    for (const slot of map.buildSlots) {
      if (slot.towerId) continue;
      const hovered = game.hoveredSlotId === slot.id;

      if (hovered && selDef) {
        const previewRange = selDef.stats[0].range * slot.rangeBonus;
        ctx.beginPath();
        ctx.arc(slot.x, slot.y, previewRange, 0, Math.PI * 2);
        ctx.fillStyle = canAfford ? 'rgba(0, 240, 255, 0.1)' : 'rgba(255, 71, 87, 0.1)';
        ctx.fill();
        ctx.strokeStyle = canAfford ? selDef.color : '#ff4757';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const r = hovered ? 11 : 7.5;
      ctx.strokeStyle = hovered
        ? canAfford
          ? selDef.color
          : '#ff4757'
        : canAfford
        ? 'rgba(0, 240, 255, 0.65)'
        : 'rgba(200, 215, 230, 0.3)';
      ctx.lineWidth = hovered ? 2.2 : 1.3;
      ctx.beginPath();
      ctx.arc(slot.x, slot.y, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(slot.x - 3, slot.y);
      ctx.lineTo(slot.x + 3, slot.y);
      ctx.moveTo(slot.x, slot.y - 3);
      ctx.lineTo(slot.x, slot.y + 3);
      ctx.stroke();

      if (slot.rangeBonus > 1.05 && hovered) {
        ctx.fillStyle = '#ffd166';
        ctx.font = '700 9.5px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`+${Math.round((slot.rangeBonus - 1) * 100)}% 高樓射程`, slot.x, slot.y - 16);
      }
    }
    ctx.restore();
  }

  drawTowers(ctx, game) {
    ctx.save();
    for (const t of game.towers) {
      const def = TOWER_DEFS[t.type];
      const st = def.stats[t.level - 1];
      const range = st.range * t.rangeBonus;
      const isSelected = game.selectedTowerId === t.id;

      if (isSelected) {
        ctx.beginPath();
        ctx.arc(t.x, t.y, range, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0, 240, 255, 0.1)';
        ctx.fill();
        ctx.strokeStyle = def.color;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (t.type === 'relay') {
        ctx.beginPath();
        ctx.arc(t.x, t.y, st.evacRadius, 0, Math.PI * 2);
        ctx.strokeStyle = game.line.length > 0 ? 'rgba(0, 230, 138, 0.7)' : 'rgba(0, 230, 138, 0.28)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.fillStyle = '#0d192b';
      ctx.strokeStyle = isSelected ? '#ffffff' : def.color;
      ctx.lineWidth = isSelected ? 2.5 : 2;
      ctx.beginPath();
      ctx.arc(t.x, t.y, 11.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.rotate(t.angle);
      ctx.fillStyle = def.color;
      if (t.type === 'railgun') {
        ctx.fillRect(-3, -3.5, 16, 7);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(6, -1.5, 8, 3);
      } else if (t.type === 'tesla') {
        ctx.beginPath();
        ctx.arc(0, 0, 5.5 + t.pulseAnim * 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (t.type === 'relay') {
        ctx.rotate(game.time * 1.4);
        ctx.strokeStyle = def.color;
        ctx.lineWidth = 2;
        ctx.strokeRect(-5, -5, 10, 10);
      } else {
        ctx.fillRect(-2, -2.5, 13, 5);
      }

      if (t.muzzleFlash > 0) {
        const mf = t.muzzleFlash;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        if (t.type === 'tesla' || t.type === 'relay') {
          const sparkR = 10 + (1 - mf) * 9;
          ctx.globalAlpha = mf * 0.88;
          ctx.strokeStyle = def.color;
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.arc(0, 0, sparkR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + game.time * 9;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * (sparkR - 3), Math.sin(a) * (sparkR - 3));
            ctx.lineTo(Math.cos(a + 0.15) * (sparkR + 3.5), Math.sin(a + 0.15) * (sparkR + 3.5));
            ctx.stroke();
          }
        } else {
          const tipX = t.type === 'railgun' ? 14.5 : 11.5;
          const len = (t.type === 'railgun' ? 14 : 9) * mf;
          const wing = (t.type === 'railgun' ? 5.5 : 4) * mf;
          ctx.translate(tipX, 0);
          ctx.globalAlpha = mf * 0.95;
          ctx.fillStyle = def.color;
          ctx.beginPath();
          ctx.moveTo(len, 0);
          ctx.lineTo(0, -wing);
          ctx.lineTo(-2.5, 0);
          ctx.lineTo(0, wing);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(1.5, 0, 2.8 * mf, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();

      for (let lv = 0; lv < t.level; lv++) {
        const px = t.x - (t.level - 1) * 4 + lv * 8;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px, t.y + 15, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawLassoTrace(ctx, game, thermal) {
    const path = game.lassoPath;
    if (!path || path.length < 2) return;

    const h = game.hero;
    const idleFade =
      game.lassoIdleTimer > 2.8
        ? Math.max(0.14, 1 - (game.lassoIdleTimer - 2.8) / (5.0 - 2.8))
        : 1.0;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Glowing cyan halo along the active lasso trace
    ctx.beginPath();
    ctx.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) {
      ctx.lineTo(path[i].x, path[i].y);
    }
    ctx.lineTo(h.x, h.y);

    ctx.strokeStyle = `rgba(0, 240, 255, ${(thermal ? 0.34 : 0.22) * idleFade})`;
    ctx.lineWidth = thermal ? 7.5 : 5.5;
    ctx.stroke();

    // 2. Animated dashed electric cyan core line
    ctx.setLineDash([7, 5]);
    ctx.lineDashOffset = -game.time * 38;
    ctx.strokeStyle = `rgba(94, 242, 255, ${0.88 * idleFade})`;
    ctx.lineWidth = 2.1;
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. Start-point pulsing beacon (+ multi-building wrap badge if wrapping >= 2 buildings)
    const startPt = path[0];
    const pulse = 0.5 + Math.sin(game.time * 5.5) * 0.5;
    ctx.globalAlpha = idleFade;
    ctx.beginPath();
    ctx.arc(startPt.x, startPt.y, 4.5 + pulse * 3.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(startPt.x, startPt.y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = '#5ef2ff';
    ctx.fill();

    let wrappedCount = 0;
    for (const b of game.map.buildings) {
      const st = game.buildingStates.get(b.id);
      if (st && st.citizens > 0 && st.encircleProgress >= 0.14) {
        wrappedCount++;
      }
    }
    if (wrappedCount >= 2) {
      const pill = `框住 ${wrappedCount} 棟`;
      ctx.font = '700 9.5px system-ui, sans-serif';
      const pw = ctx.measureText(pill).width + 10;
      const py = startPt.y - 16;
      ctx.fillStyle = 'rgba(5, 14, 28, 0.9)';
      ctx.beginPath();
      ctx.roundRect(startPt.x - pw / 2, py - 8, pw, 16, 4);
      ctx.fill();
      ctx.strokeStyle = '#5ef2ff';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = '#a5f3fc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pill, startPt.x, py);
    }

    // 4. Near-closure pulsing amber snap ring + preview chord
    const hint = game.lassoCloseHint;
    if (hint && hint.active) {
      const snapPulse = 0.5 + Math.sin(game.time * 10) * 0.5;
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.lineTo(hint.x, hint.y);
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -game.time * 30;
      ctx.strokeStyle = `rgba(255, 209, 102, ${0.65 + snapPulse * 0.35})`;
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(hint.x, hint.y, 6.5 + snapPulse * 4.5, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hint.x, hint.y, 3.0, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd166';
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * THE LAST GUY SIGNATURE VISUAL:
   * Hundreds of luminous white-dot rescued citizens flowing organically in a
   * bright ribbon behind the Hero through real streets and roundabouts!
   */
  drawCitizenCrowdAndHero(ctx, game) {
    const h = game.hero;
    const line = game.line;

    ctx.save();

    // 1. Soft luminous white-cyan ribbon glow beneath the flowing crowd
    if (line.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      for (let i = 0; i < line.length; i += 2) {
        ctx.lineTo(line[i].x, line[i].y);
      }
      ctx.lineTo(line[line.length - 1].x, line[line.length - 1].y);
      ctx.strokeStyle = h.sprinting ? 'rgba(200, 248, 255, 0.34)' : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = h.sprinting ? 7 : 10;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // 2. Render EVERY individual rescued citizen as a crisp glowing white light dot!
    if (line.length > 0) {
      // Soft halo batch
      ctx.fillStyle = 'rgba(180, 245, 255, 0.35)';
      ctx.beginPath();
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        ctx.moveTo(c.x + 4.2, c.y);
        ctx.arc(c.x, c.y, 4.2, 0, Math.PI * 2);
      }
      ctx.fill();

      // Brilliant pure white core dots (signature The Last Guy look!)
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        ctx.moveTo(c.x + 2.3, c.y);
        ctx.arc(c.x, c.y, 2.3, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // 3. Panicked scattered citizens (flashing amber-white when line was sliced!)
    if (game.scattered.length > 0) {
      const flash = Math.floor(game.time * 10) % 2 === 0;
      ctx.fillStyle = flash ? '#ffd166' : '#ffffff';
      ctx.beginPath();
      for (const sc of game.scattered) {
        ctx.moveTo(sc.x + 2.6, sc.y);
        ctx.arc(sc.x, sc.y, 2.6, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // 4. White dots pouring into the Safe Evacuation Zone
    for (const d of game.evacDots) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(d.x, d.y, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. The Hero ("The Last Guy" Rescue Leader)
    if (game.heroAfterimages && game.heroAfterimages.length > 0) {
      for (const af of game.heroAfterimages) {
        const aAlpha = Math.max(0, af.life / Math.max(0.01, af.maxLife)) * 0.55;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = aAlpha;
        ctx.translate(af.x, af.y);
        ctx.rotate(af.angle);
        ctx.fillStyle = af.fever ? '#ffd166' : '#00f0ff';
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(-6, -6);
        ctx.lineTo(-3, 0);
        ctx.lineTo(-6, 6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    const blinking = h.invulnTimer > 0 && Math.floor(game.time * 16) % 2 === 0;
    if (blinking) ctx.globalAlpha = 0.5;

    // Bright hero spotlight aura
    const hGlow = ctx.createRadialGradient(h.x, h.y, 2, h.x, h.y, 20);
    hGlow.addColorStop(0, line.length >= 30 ? 'rgba(255, 209, 102, 0.78)' : 'rgba(0, 240, 255, 0.72)');
    hGlow.addColorStop(1, 'rgba(0, 240, 255, 0)');
    ctx.fillStyle = hGlow;
    ctx.beginPath();
    ctx.arc(h.x, h.y, 20, 0, Math.PI * 2);
    ctx.fill();

    // Pulsing golden Fever ring when carrying 30+ citizens
    if (line.length >= 30) {
      const fPulse = 0.5 + Math.sin(game.time * 8) * 0.5;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(255, 209, 102, ${0.5 + fPulse * 0.42})`;
      ctx.lineWidth = 2.0;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -game.time * 24;
      ctx.beginPath();
      ctx.arc(h.x, h.y, 13.5 + fPulse * 2.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Slipstream speed streaks when sprinting with trailing citizens
    if (h.sprinting && line.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(h.x, h.y);
      ctx.rotate(h.angle);
      ctx.lineCap = 'round';
      for (let s = -1; s <= 1; s++) {
        const sy = s * 5.2;
        const tailLen = 14 + (s === 0 ? 7 : 0) + Math.sin(game.time * 26 + s * 2) * 3;
        ctx.strokeStyle = line.length >= 30 ? 'rgba(255, 209, 102, 0.7)' : 'rgba(0, 240, 255, 0.72)';
        ctx.lineWidth = s === 0 ? 2.0 : 1.4;
        ctx.beginPath();
        ctx.moveTo(-6, sy);
        ctx.lineTo(-6 - tailLen, sy);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(h.angle);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = h.sprinting ? '#ffd166' : '#00f0ff';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Subtle Safe Zone Extraction Compass Chevron when carrying a crowd away from HQ!
    if (line.length >= 12) {
      const hq = game.map.hqNode;
      const distHq = Math.hypot(hq.x - h.x, hq.y - h.y);
      if (distHq > 68) {
        const angHq = Math.atan2(hq.y - h.y, hq.x - h.x);
        const cx = h.x + Math.cos(angHq) * 20;
        const cy = h.y + Math.sin(angHq) * 20;
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.translate(cx, cy);
        ctx.rotate(angHq);
        ctx.fillStyle = '#00e68a';
        ctx.beginPath();
        ctx.moveTo(5.5, 0);
        ctx.lineTo(-3.5, -4);
        ctx.lineTo(-1.5, 0);
        ctx.lineTo(-3.5, 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // Floating live crowd counter right above Hero!
    if (line.length > 0) {
      const stats = game.getLineStats();
      const badge = `${stats.count}人  ×${stats.multiplier.toFixed(1)}`;
      ctx.globalAlpha = 1;
      ctx.font = '700 10px ui-monospace, SFMono-Regular, monospace';
      const tw = ctx.measureText(badge).width + 10;
      const tierColor = stats.count >= 60 ? '#ffd166' : stats.count >= 30 ? '#67e8f9' : '#ffffff';
      ctx.fillStyle = 'rgba(6, 12, 22, 0.9)';
      ctx.beginPath();
      ctx.roundRect(h.x - tw / 2, h.y - 24, tw, 15, 4);
      ctx.fill();
      ctx.strokeStyle = tierColor;
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = tierColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, h.x, h.y - 16.5);
    }

    ctx.restore();
  }

  /**
   * THE LAST GUY SIGNATURE THREAT:
   * Giant pulsing crimson-glowing monsters illuminating surrounding streets & roundabouts!
   */
  drawRedMonsters(ctx, game, thermal) {
    ctx.save();
    for (const m of game.monsters) {
      const r = m.def.radius;
      const pulse = Math.sin(m.pulsePhase) * 0.5 + 0.5;
      const glowR = m.def.glowRadius * (thermal ? 1.25 : 1.0) + pulse * 10;

      // 1. Massive ominous red light aura flooding the satellite street!
      const glow = ctx.createRadialGradient(m.x, m.y, r * 0.3, m.x, m.y, glowR);
      glow.addColorStop(0, 'rgba(255, 20, 48, 0.78)');
      glow.addColorStop(0.45, 'rgba(220, 14, 42, 0.34)');
      glow.addColorStop(1, 'rgba(200, 0, 25, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(m.x, m.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Danger perimeter pulse ring
      ctx.beginPath();
      ctx.arc(m.x, m.y, r + 5 + pulse * 5, 0, Math.PI * 2);
      ctx.strokeStyle = m.stunTimer > 0 ? '#00f0ff' : `rgba(255, 50, 75, ${0.45 + pulse * 0.4})`;
      ctx.lineWidth = m.type === 'overlord' ? 2.6 : 1.6;
      ctx.stroke();

      // 2b. Rotating crimson dashed outer ring & undulating tentacles for behemoth & overlord
      if (m.type === 'behemoth' || m.type === 'overlord') {
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(game.time * (m.type === 'overlord' ? -0.9 : 0.65));
        ctx.beginPath();
        ctx.arc(0, 0, r + 11 + pulse * 4, 0, Math.PI * 2);
        ctx.setLineDash(m.type === 'overlord' ? [8, 5] : [6, 5]);
        ctx.strokeStyle = `rgba(255, 46, 76, ${0.42 + pulse * 0.34})`;
        ctx.lineWidth = m.type === 'overlord' ? 2.2 : 1.5;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        const tentCount = m.type === 'overlord' ? 12 : 8;
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.angle);
        ctx.lineCap = 'round';
        for (let ti = 0; ti < tentCount; ti++) {
          const baseA = (ti / tentCount) * Math.PI * 2;
          const wave1 = Math.sin(game.time * 5.2 + ti * 1.3 + m.pulsePhase) * 0.28;
          const wave2 = Math.cos(game.time * 4.1 - ti * 0.9) * 0.36;
          const midR = r * 0.92;
          const tipR = r * (m.type === 'overlord' ? 1.58 : 1.44) + pulse * 3;
          const x1 = Math.cos(baseA + wave1) * midR;
          const y1 = Math.sin(baseA + wave1) * midR;
          const x2 = Math.cos(baseA + wave2) * tipR;
          const y2 = Math.sin(baseA + wave2) * tipR;
          ctx.beginPath();
          ctx.moveTo(Math.cos(baseA) * r * 0.45, Math.sin(baseA) * r * 0.45);
          ctx.quadraticCurveTo(x1, y1, x2, y2);
          ctx.strokeStyle = m.hitFlash > 0.2 ? 'rgba(255, 220, 225, 0.85)' : 'rgba(255, 38, 68, 0.72)';
          ctx.lineWidth = m.type === 'overlord' ? 2.6 : 1.9;
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3. Gemini Kaiju sprite blending for behemoth/overlord (fallback to polygon if not ready)
      const kaijuSprite = this.assets?.kaiju;
      if ((m.type === 'behemoth' || m.type === 'overlord') && kaijuSprite && kaijuSprite.ready) {
        const spriteR = r * (m.type === 'overlord' ? 1.55 : 1.45);
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.angle + Math.PI / 2);
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.94;
        ctx.drawImage(kaijuSprite.img, -spriteR, -spriteR, spriteR * 2, spriteR * 2);
        if (m.type === 'overlord' || m.hitFlash > 0.2) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = m.hitFlash > 0.2 ? Math.min(0.9, m.hitFlash) : 0.28 + pulse * 0.24;
          ctx.drawImage(kaijuSprite.img, -spriteR, -spriteR, spriteR * 2, spriteR * 2);
        }
        ctx.restore();
      } else {
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.angle);
        const spikes = m.type === 'overlord' ? 12 : m.type === 'behemoth' ? 8 : 6;
        ctx.beginPath();
        for (let i = 0; i < spikes * 2; i++) {
          const a = (i * Math.PI) / spikes + game.time * (m.type === 'stalker' ? 3 : 1.5);
          const rad = i % 2 === 0 ? r * (1.12 + pulse * 0.1) : r * 0.64;
          i === 0 ? ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad) : ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fillStyle = m.hitFlash > 0.2 ? '#ffffff' : '#9b091e';
        ctx.fill();
        ctx.strokeStyle = '#ff3855';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Blazing crimson-white inner core
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = m.hitFlash > 0.2 ? '#ffffff' : '#ff5e73';
        ctx.fill();
        ctx.restore();
      }

      // Health bar if damaged or giant boss
      if (m.hp < m.maxHp || m.type === 'overlord') {
        const bw = m.type === 'overlord' ? 42 : 22;
        const bh = m.type === 'overlord' ? 4.5 : 3;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
        ctx.fillRect(m.x - bw / 2, m.y - r - 10, bw, bh);
        ctx.fillStyle = '#ff3855';
        ctx.fillRect(m.x - bw / 2, m.y - r - 10, bw * Math.max(0, m.hp / m.maxHp), bh);
      }
    }
    ctx.restore();
  }

  drawBeamsAndProjectiles(ctx, game) {
    ctx.save();
    for (const b of game.beams) {
      const alpha = Math.max(0, b.life / b.maxLife);
      ctx.globalAlpha = alpha;
      if (b.ring) {
        const r = b.radius * (1.15 - alpha * 0.45);
        ctx.beginPath();
        ctx.arc(b.x1, b.y1, r, 0, Math.PI * 2);
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      } else if (b.jagged) {
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        const mx = (b.x1 + b.x2) / 2 + (Math.random() - 0.5) * 14;
        const my = (b.y1 + b.y2) / 2 + (Math.random() - 0.5) * 14;
        ctx.lineTo(mx, my);
        ctx.lineTo(b.x2, b.y2);
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.width;
        ctx.stroke();
      } else {
        if (b.glowTrail) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = alpha * 0.28;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(b.x1, b.y1);
          ctx.lineTo(b.x2, b.y2);
          ctx.strokeStyle = b.color;
          ctx.lineWidth = b.width * 2.6;
          ctx.stroke();
          ctx.restore();
        }
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.width;
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = b.width * 0.35;
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
    for (const p of game.projectiles) {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawShockwaves(ctx, game) {
    if (!game.shockwaves || game.shockwaves.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const sw of game.shockwaves) {
      const t = Math.max(0, Math.min(1, 1 - sw.life / Math.max(0.001, sw.maxLife)));
      const rings = Math.max(1, sw.rings || 2);
      for (let i = 0; i < rings; i++) {
        const delay = i * 0.14;
        const localT = (t - delay) / Math.max(0.05, 1 - delay);
        if (localT <= 0 || localT >= 1) continue;
        const eased = 1 - Math.pow(1 - localT, 3);
        const radius = Math.max(2, sw.maxRadius * eased * (1 - i * 0.12));
        const alpha = (1 - localT) * (0.85 - i * 0.16);
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.strokeStyle = i === 0 && localT < 0.25 ? '#ffffff' : sw.color;
        ctx.lineWidth = Math.max(0.6, (1 - localT) * (4.2 - i * 0.8));
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawParticlesAndText(ctx, game) {
    ctx.save();
    for (const p of game.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.font = '700 11.5px system-ui, -apple-system, sans-serif';
    for (const f of game.floatTexts) {
      ctx.globalAlpha = Math.min(1, (f.life / f.maxLife) * 1.4);
      ctx.fillStyle = 'rgba(4, 8, 16, 0.9)';
      ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  drawTutorialGuides(ctx, game) {
    const step = game.tutorial.step;
    const pulse = Math.sin(game.time * 6) * 0.5 + 0.5;
    const h = game.hero;
    const hq = game.map.hqNode;

    const drawCallout = (x, y, text, color) => {
      ctx.font = '700 10.5px system-ui, -apple-system, sans-serif';
      const w = ctx.measureText(text).width + 14;
      const by = y - 28 - pulse * 4;
      ctx.fillStyle = 'rgba(5, 11, 22, 0.94)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, by - 10, w, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, by);
    };

    ctx.save();

    if (step === 0) {
      // Guide hero to the closest building with trapped citizens!
      let targetB = null;
      let bestD = Infinity;
      for (const b of game.map.buildings) {
        const st = game.buildingStates.get(b.id);
        if (!st || st.citizens < 5) continue;
        const d = Math.hypot(b.cx - h.x, b.cy - h.y);
        if (d < bestD) {
          bestD = d;
          targetB = b;
        }
      }
      if (targetB) {
        ctx.setLineDash([7, 6]);
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.78)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(h.x, h.y);
        ctx.lineTo(targetB.cx, targetB.cy);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(targetB.cx, targetB.cy, targetB.radius + 6 + pulse * 6, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        drawCallout(targetB.cx, targetB.cy - targetB.radius * 0.5, '▼ 貼近、畫線加速或繞圈全救!', '#ffd166');
      }
    } else if (step === 1) {
      // Guide white-dot human chain back to Safe Evacuation Zone!
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = 'rgba(0, 230, 138, 0.85)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.lineTo(hq.x, hq.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(hq.x, hq.y, 46 + pulse * 10, 0, Math.PI * 2);
      ctx.strokeStyle = '#00e68a';
      ctx.lineWidth = 2.8;
      ctx.stroke();

      drawCallout(hq.x, hq.y - 18, '▼ 帶白色人龍回安全區撤離換錢!', '#00e68a');
    } else if (step === 2) {
      const emptySlots = game.map.buildSlots
        .filter((sl) => !sl.towerId)
        .sort((a, b) => Math.hypot(a.x - hq.x, a.y - hq.y) - Math.hypot(b.x - hq.x, b.y - hq.y))
        .slice(0, 2);

      for (let i = 0; i < emptySlots.length; i++) {
        const sl = emptySlots[i];
        ctx.beginPath();
        ctx.arc(sl.x, sl.y, 15 + pulse * 7, 0, Math.PI * 2);
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 2.6;
        ctx.stroke();
        if (i === 0) drawCallout(sl.x, sl.y, '▼ 左鍵點擊屋頂架設防禦塔!', '#00f0ff');
      }
    }

    ctx.restore();
  }
}
