/**
 * OSM-to-Game Free-Roam Aerial Map Compiler
 * Compiles standard OpenStreetMap Overpass JSON (both pre-baked Taiwan landmarks
 * and live Overpass API downloads) into:
 * - Metric 2D world coordinates + WGS84 geo-reference for Esri Satellite Tile alignment
 * - Passable road network & roundabouts (for monster patrol & wave pathfinding)
 * - Solid building polygons with trapped citizen populations (encircle to rescue all!)
 * - Clickable rooftop defense turret slots (with skyscraper height range bonuses)
 * - Safe Evacuation Zone & perimeter assault gateways
 */

const EARTH_METERS_PER_DEG = 111320;

const ROAD_TIER_CONFIG = {
  primary: { width: 22, enemySpeed: 1.12, arterialCost: 0.8 },
  secondary: { width: 17, enemySpeed: 1.02, arterialCost: 0.94 },
  tertiary: { width: 13, enemySpeed: 0.95, arterialCost: 1.12 },
  pedestrian: { width: 12, enemySpeed: 0.88, arterialCost: 1.35 },
};

function classifyHighway(hw) {
  if (!hw) return null;
  if (hw === 'primary' || hw === 'trunk' || hw === 'primary_link' || hw === 'trunk_link') return 'primary';
  if (hw === 'secondary' || hw === 'secondary_link') return 'secondary';
  if (hw === 'tertiary' || hw === 'tertiary_link' || hw === 'residential' || hw === 'unclassified') return 'tertiary';
  if (hw === 'pedestrian' || hw === 'living_street') return 'pedestrian';
  return null;
}

function projectPoint(lat, lon, centerLat, centerLon) {
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  return {
    x: (lon - centerLon) * cosLat * EARTH_METERS_PER_DEG,
    y: -(lat - centerLat) * EARTH_METERS_PER_DEG,
  };
}

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pointToSegmentDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return { dist: dist2D(p, a), t: 0, x: a.x, y: a.y };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const x = a.x + t * dx;
  const y = a.y + t * dy;
  return { dist: Math.hypot(p.x - x, p.y - y), t, x, y };
}

function runReverseDijkstra(hqId, nodes, edges) {
  const adj = new Map();
  for (const n of nodes.values()) adj.set(n.id, []);
  for (const e of edges) {
    const cfg = ROAD_TIER_CONFIG[e.tier];
    const w = e.length * cfg.arterialCost;
    adj.get(e.from).push({ to: e.to, edgeId: e.id, weight: w });
    adj.get(e.to).push({ to: e.from, edgeId: e.id, weight: w });
  }

  const dist = new Map();
  const nextNode = new Map();
  const nextEdge = new Map();
  const visited = new Set();

  for (const id of nodes.keys()) dist.set(id, Infinity);
  dist.set(hqId, 0);

  while (visited.size < nodes.size) {
    let bestId = null;
    let bestD = Infinity;
    for (const [id, d] of dist.entries()) {
      if (!visited.has(id) && d < bestD) {
        bestD = d;
        bestId = id;
      }
    }
    if (bestId === null || bestD === Infinity) break;
    visited.add(bestId);

    for (const nb of adj.get(bestId)) {
      if (visited.has(nb.to)) continue;
      const nd = bestD + nb.weight;
      if (nd < dist.get(nb.to)) {
        dist.set(nb.to, nd);
        nextNode.set(nb.to, bestId);
        nextEdge.set(nb.to, nb.edgeId);
      }
    }
  }

  return { dist, nextNode, nextEdge };
}

function computePolygonArea(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

export function compileOsmMap(osmData) {
  const meta = osmData.meta;
  const centerLat = meta.centerLat;
  const centerLon = meta.centerLon;
  const hqLat = meta.hqLat ?? centerLat;
  const hqLon = meta.hqLon ?? centerLon;
  const hqRawPt = projectPoint(hqLat, hqLon, centerLat, centerLon);

  const rawNodes = new Map();
  for (const el of osmData.elements) {
    if (el.type === 'node') {
      const pt = projectPoint(el.lat, el.lon, centerLat, centerLon);
      rawNodes.set(el.id, {
        id: el.id,
        lat: el.lat,
        lon: el.lon,
        x: pt.x,
        y: pt.y,
        tags: el.tags || {},
      });
    }
  }

  const roadWays = [];
  const buildingWays = [];
  const waterWays = [];
  const parkWays = [];

  for (const el of osmData.elements) {
    if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
    const tags = el.tags || {};
    if (tags.highway) {
      if (tags.access === 'private' || tags.tunnel === 'yes' || Number(tags.layer) < 0) continue;
      const tier = classifyHighway(tags.highway);
      if (tier) roadWays.push({ id: el.id, nodes: el.nodes, tags, tier });
    } else if (tags.building && el.nodes.length >= 4) {
      buildingWays.push({ id: el.id, nodes: el.nodes, tags });
    } else if ((tags.natural === 'water' || tags.waterway === 'riverbank') && el.nodes.length >= 4) {
      waterWays.push({ id: el.id, nodes: el.nodes, tags });
    } else if ((tags.leisure === 'park' || tags.landuse === 'grass') && el.nodes.length >= 4) {
      parkWays.push({ id: el.id, nodes: el.nodes, tags });
    }
  }

  if (roadWays.length === 0) {
    throw new Error('此 OSM 資料中沒有可用的道路網路 (highway ways)。');
  }

  const refCount = new Map();
  for (const w of roadWays) {
    for (let i = 0; i < w.nodes.length; i++) {
      const nid = w.nodes[i];
      if (!rawNodes.has(nid)) continue;
      const inc = i === 0 || i === w.nodes.length - 1 ? 2 : 1;
      refCount.set(nid, (refCount.get(nid) || 0) + inc);
    }
  }

  const graphNodes = new Map();
  const edges = [];
  const edgePairSet = new Set();
  const roadLabels = [];
  let edgeIdSeq = 1;

  function ensureGraphNode(rawId) {
    if (graphNodes.has(rawId)) return graphNodes.get(rawId);
    const rn = rawNodes.get(rawId);
    const gn = { id: rawId, x: rn.x, y: rn.y, adj: [], degree: 0, isRoundabout: false };
    graphNodes.set(rawId, gn);
    return gn;
  }

  const roundabouts = [];

  for (const w of roadWays) {
    const validIds = w.nodes.filter((nid) => rawNodes.has(nid));
    if (validIds.length < 2) continue;

    const kept = [validIds[0]];
    for (let i = 1; i < validIds.length - 1; i++) {
      const nid = validIds[i];
      const prev = rawNodes.get(kept[kept.length - 1]);
      const curr = rawNodes.get(nid);
      const isJunction = (refCount.get(nid) || 0) >= 2;
      if (isJunction || dist2D(prev, curr) >= 18) kept.push(nid);
    }
    const lastId = validIds[validIds.length - 1];
    if (kept[kept.length - 1] !== lastId) kept.push(lastId);

    for (let i = 0; i < kept.length - 1; i++) {
      const aId = kept[i];
      const bId = kept[i + 1];
      if (aId === bId) continue;
      const pairKey = aId < bId ? `${aId}_${bId}` : `${bId}_${aId}`;
      if (edgePairSet.has(pairKey)) continue;

      const a = ensureGraphNode(aId);
      const b = ensureGraphNode(bId);
      const len = dist2D(a, b);
      if (len < 4) continue;

      edgePairSet.add(pairKey);
      edges.push({
        id: edgeIdSeq++,
        from: aId,
        to: bId,
        length: len,
        tier: w.tier,
        name: w.tags.name || '',
        width: ROAD_TIER_CONFIG[w.tier].width,
      });
    }

    if (w.tags.name && kept.length >= 2) {
      const midIdx = Math.floor((kept.length - 1) / 2);
      const p1 = rawNodes.get(kept[midIdx]);
      const p2 = rawNodes.get(kept[midIdx + 1]);
      let angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      roadLabels.push({
        name: w.tags.name,
        tier: w.tier,
        x: (p1.x + p2.x) / 2,
        y: (p1.y + p2.y) / 2,
        angle,
      });
    }
  }

  for (const e of edges) {
    graphNodes.get(e.from).adj.push({ to: e.to, edge: e });
    graphNodes.get(e.to).adj.push({ to: e.from, edge: e });
  }

  // Largest connected component near HQ
  const compVisited = new Set();
  let bestComp = null;
  let bestCompScore = -Infinity;
  for (const startId of graphNodes.keys()) {
    if (compVisited.has(startId)) continue;
    const comp = [];
    const queue = [startId];
    compVisited.add(startId);
    let minHqDist = Infinity;
    while (queue.length > 0) {
      const cur = queue.shift();
      const node = graphNodes.get(cur);
      comp.push(cur);
      const d = dist2D(node, hqRawPt);
      if (d < minHqDist) minHqDist = d;
      for (const nb of node.adj) {
        if (!compVisited.has(nb.to)) {
          compVisited.add(nb.to);
          queue.push(nb.to);
        }
      }
    }
    const score = comp.length * 10 - minHqDist * 0.25;
    if (score > bestCompScore) {
      bestCompScore = score;
      bestComp = new Set(comp);
    }
  }

  const finalNodes = new Map();
  for (const id of bestComp) {
    const n = graphNodes.get(id);
    n.adj = n.adj.filter((nb) => bestComp.has(nb.to));
    n.degree = n.adj.length;
    finalNodes.set(id, n);
  }
  const finalEdges = edges.filter((e) => bestComp.has(e.from) && bestComp.has(e.to));

  // Detect major junctions/roundabouts (for authentic urban roundabout plazas!)
  for (const rn of rawNodes.values()) {
    if (rn.tags.junction === 'roundabout' || rn.tags.highway === 'mini_roundabout') {
      roundabouts.push({ x: rn.x, y: rn.y, radius: 22, name: rn.tags.name || '圓環' });
    }
  }

  let hqNode = null;
  let bestHqScore = Infinity;
  for (const n of finalNodes.values()) {
    const d = dist2D(n, hqRawPt);
    const penalty = n.degree >= 3 ? 0 : 40;
    if (d + penalty < bestHqScore) {
      bestHqScore = d + penalty;
      hqNode = n;
    }
  }

  // Ensure at least one focal roundabout visual if map has a central high-degree junction
  if (roundabouts.length === 0) {
    let bestJunc = null;
    for (const n of finalNodes.values()) {
      if (n.id !== hqNode.id && n.degree >= 4 && dist2D(n, hqNode) > 95) {
        bestJunc = n;
        break;
      }
    }
    if (bestJunc) roundabouts.push({ x: bestJunc.x, y: bestJunc.y, radius: 19, name: '圓環廣場' });
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of finalNodes.values()) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }

  const flowField = runReverseDijkstra(hqNode.id, finalNodes, finalEdges);

  // Perimeter monster spawn gateways
  const sectors = new Map();
  for (const n of finalNodes.values()) {
    if (n.id === hqNode.id) continue;
    const roadDist = flowField.dist.get(n.id);
    if (!Number.isFinite(roadDist) || roadDist < 120) continue;
    const ang = Math.atan2(n.y - hqNode.y, n.x - hqNode.x);
    const sector = Math.floor(((ang + Math.PI) / (2 * Math.PI)) * 6) % 6;
    const hasPrimary = n.adj.some((a) => a.edge.tier === 'primary');
    const score = roadDist + (hasPrimary ? 85 : 0);
    const prev = sectors.get(sector);
    if (!prev || score > prev.score) sectors.set(sector, { nodeId: n.id, score });
  }
  const spawnNodeIds = [...sectors.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((s) => s.nodeId);

  if (spawnNodeIds.length === 0) spawnNodeIds.push(hqNode.id);

  // Compile solid buildings with trapped citizens + rooftop turret slots!
  const buildings = [];
  const buildSlots = [];

  for (const bw of buildingWays) {
    const pts = [];
    for (const nid of bw.nodes) {
      const rn = rawNodes.get(nid);
      if (rn) pts.push({ x: rn.x, y: rn.y });
    }
    if (pts.length < 3) continue;
    const uniquePts =
      pts.length > 3 && dist2D(pts[0], pts[pts.length - 1]) < 0.5 ? pts.slice(0, -1) : pts;

    let cx = 0, cy = 0, bMinX = Infinity, bMaxX = -Infinity, bMinY = Infinity, bMaxY = -Infinity;
    for (const p of uniquePts) {
      cx += p.x;
      cy += p.y;
      if (p.x < bMinX) bMinX = p.x;
      if (p.x > bMaxX) bMaxX = p.x;
      if (p.y < bMinY) bMinY = p.y;
      if (p.y > bMaxY) bMaxY = p.y;
    }
    cx /= uniquePts.length;
    cy /= uniquePts.length;

    if (cx < minX - 70 || cx > maxX + 70 || cy < minY - 70 || cy > maxY + 70) continue;

    // Ensure building doesn't sit right on top of the Safe Evacuation Zone
    const distToHq = dist2D({ x: cx, y: cy }, hqNode);
    const area = computePolygonArea(uniquePts);
    let maxR = 0;
    for (const p of uniquePts) maxR = Math.max(maxR, Math.hypot(p.x - cx, p.y - cy));

    // Slightly shrink building collision footprint (~4m sidewalk buffer) so alleys stay generous & fun to run through
    const shrinkFactor = maxR > 16 ? Math.max(0.84, (maxR - 4.5) / maxR) : 0.9;
    const collisionPts = uniquePts.map((p) => ({
      x: cx + (p.x - cx) * shrinkFactor,
      y: cy + (p.y - cy) * shrinkFactor,
    }));

    const parsedLevels = parseInt(bw.tags['building:levels'], 10);
    const levels = Number.isFinite(parsedLevels) && parsedLevels > 0
      ? Math.min(101, parsedLevels)
      : Math.max(4, Math.min(20, Math.round(maxR * 0.28)));

    // Realistic rooftop architectural color tint (concrete / slate / glass / terracotta)
    const roofPalette = ['#384352', '#424b57', '#323e4d', '#4b4c54', '#2e4154', '#524944'];
    const roofTint = levels >= 40 ? '#2f4b66' : roofPalette[bw.id % roofPalette.length];

    // Trapped citizens inside this building (scales with building size & levels — 14 to 48 people!)
    const initialCitizens =
      distToHq < 38
        ? 0
        : Math.max(14, Math.min(48, Math.round(12 + Math.sqrt(Math.max(100, area)) * 0.22 + levels * 0.35)));

    // Generate subtle rooftop architectural details (HVAC units / skylight / helipad)
    const hvacCount = Math.min(4, Math.max(1, Math.floor(area / 900)));

    const bObj = {
      id: bw.id,
      name: bw.tags.name || '',
      points: collisionPts,
      cx,
      cy,
      minX: bMinX,
      maxX: bMaxX,
      minY: bMinY,
      maxY: bMaxY,
      radius: maxR * shrinkFactor,
      levels,
      shadowOffset: Math.min(22, 4 + Math.sqrt(levels) * 1.9),
      roofTint,
      hvacCount,
      hasHelipad: levels >= 35,
      initialCitizens,
      slotId: null,
    };
    buildings.push(bObj);

    if (distToHq >= 38) {
      let minRoadDist = Infinity;
      for (const e of finalEdges) {
        const a = finalNodes.get(e.from);
        const b = finalNodes.get(e.to);
        const res = pointToSegmentDist({ x: cx, y: cy }, a, b);
        if (res.dist < minRoadDist) minRoadDist = res.dist;
      }
      if (minRoadDist >= 9 && minRoadDist <= 120) {
        const tooClose = buildSlots.some((s) => Math.hypot(s.x - cx, s.y - cy) < 28);
        if (!tooClose) {
          const slot = {
            id: `slot_${buildSlots.length + 1}`,
            x: cx,
            y: cy,
            buildingId: bObj.id,
            name: bObj.name || `大樓天台 #${buildSlots.length + 1}`,
            levels,
            rangeBonus: levels >= 20 ? 1.15 : levels >= 10 ? 1.07 : 1.0,
            towerId: null,
          };
          bObj.slotId = slot.id;
          buildSlots.push(slot);
        }
      }
    }
  }

  // Fallback synthetic rooftop pads if live OSM area has sparse building data
  if (buildSlots.length < 8) {
    for (const e of finalEdges) {
      if (e.length < 36) continue;
      const a = finalNodes.get(e.from);
      const b = finalNodes.get(e.to);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const nx = -(b.y - a.y) / e.length;
      const ny = (b.x - a.x) / e.length;
      for (const side of [-1, 1]) {
        const sx = mx + nx * 24 * side;
        const sy = my + ny * 24 * side;
        if (Math.hypot(sx - hqNode.x, sy - hqNode.y) < 42) continue;
        const overlapsRoad = finalEdges.some((oe) => {
          const oa = finalNodes.get(oe.from);
          const ob = finalNodes.get(oe.to);
          return pointToSegmentDist({ x: sx, y: sy }, oa, ob).dist < 14;
        });
        const overlapsSlot = buildSlots.some((s) => Math.hypot(s.x - sx, s.y - sy) < 38);
        if (!overlapsRoad && !overlapsSlot) {
          const bId = 900000 + buildSlots.length;
          const half = 12;
          const pts = [
            { x: sx - half, y: sy - half },
            { x: sx + half, y: sy - half },
            { x: sx + half, y: sy + half },
            { x: sx - half, y: sy + half },
          ];
          const slotId = `slot_${buildSlots.length + 1}`;
          buildings.push({
            id: bId,
            name: `街區建築 #${buildSlots.length + 1}`,
            points: pts,
            cx: sx,
            cy: sy,
            minX: sx - half,
            maxX: sx + half,
            minY: sy - half,
            maxY: sy + half,
            radius: 17,
            levels: 7,
            shadowOffset: 8,
            roofTint: '#3c4654',
            hvacCount: 1,
            hasHelipad: false,
            initialCitizens: 18,
            slotId,
          });
          buildSlots.push({
            id: slotId,
            x: sx,
            y: sy,
            buildingId: bId,
            name: `大樓天台 #${buildSlots.length + 1}`,
            levels: 7,
            rangeBonus: 1.0,
            towerId: null,
          });
        }
        if (buildSlots.length >= 22) break;
      }
      if (buildSlots.length >= 22) break;
    }
  }

  const waterPolygons = [];
  for (const ww of waterWays) {
    const pts = ww.nodes.map((nid) => rawNodes.get(nid)).filter(Boolean).map((n) => ({ x: n.x, y: n.y }));
    if (pts.length >= 3) waterPolygons.push({ name: ww.tags.name || '水域', points: pts });
  }

  const parkPolygons = [];
  for (const pw of parkWays) {
    const pts = pw.nodes.map((nid) => rawNodes.get(nid)).filter(Boolean).map((n) => ({ x: n.x, y: n.y }));
    if (pts.length >= 3) parkPolygons.push({ name: pw.tags.name || '公園綠地', points: pts });
  }

  // Deduplicate road labels
  const dedupLabels = [];
  const seenNames = new Set();
  for (const rl of roadLabels) {
    if (seenNames.has(rl.name)) continue;
    seenNames.add(rl.name);
    dedupLabels.push(rl);
  }

  return {
    id: osmData.id,
    meta,
    centerLat,
    centerLon,
    nodes: finalNodes,
    edges: finalEdges,
    edgeById: new Map(finalEdges.map((e) => [e.id, e])),
    hqNode,
    spawnNodeIds,
    roundabouts,
    flowField,
    buildings,
    buildSlots,
    waterPolygons,
    parkPolygons,
    roadLabels: dedupLabels,
    bounds: { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY },
    tierConfig: ROAD_TIER_CONFIG,
  };
}
