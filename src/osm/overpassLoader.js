/**
 * Live OpenStreetMap dynamic map loader (Nominatim geocoding + Overpass API).
 * Supports searching any real-world location or parsing user-supplied Overpass JSON.
 */

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

export function buildOverpassQuery(lat, lon, radiusMeters = 420) {
  const r = Math.max(220, Math.min(750, Math.round(radiusMeters)));
  return `[out:json][timeout:20];
(
  way["highway"~"^(primary|secondary|tertiary|residential|pedestrian|living_street|unclassified)$"](around:${r},${lat},${lon});
  way["building"](around:${r},${lat},${lon});
  way["natural"="water"](around:${r},${lat},${lon});
  node["shop"="convenience"](around:${r},${lat},${lon});
  node["amenity"~"^(cafe|restaurant|fast_food|cinema)$"](around:${r},${lat},${lon});
  node["railway"~"^(subway_entrance|station)$"](around:${r},${lat},${lon});
  node["tourism"~"^(attraction|museum|viewpoint)$"](around:${r},${lat},${lon});
);
out body;
>;
out skel qt;`;
}

export async function geocodeLocation(query) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=zh-TW,en&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`地名搜尋失敗 (HTTP ${res.status})`);
  }
  const results = await res.json();
  return results.map((r) => ({
    displayName: r.display_name,
    shortName: (r.display_name || query).split(',')[0],
    lat: parseFloat(r.lat),
    lon: parseFloat(r.lon),
  }));
}

export async function fetchLiveOsmMap({ name, lat, lon, radiusMeters = 420, onProgress }) {
  const query = buildOverpassQuery(lat, lon, radiusMeters);
  let lastError = null;

  for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
    const endpoint = OVERPASS_ENDPOINTS[i];
    if (onProgress) onProgress(`連線 OpenStreetMap 節點 (${i + 1}/${OVERPASS_ENDPOINTS.length})...`);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 18000);
      const res = await fetch(endpoint, {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = new Error(`Overpass 回應 HTTP ${res.status}`);
        continue;
      }
      const data = await res.json();
      if (!data || !Array.isArray(data.elements) || data.elements.length === 0) {
        throw new Error('該區域未取得足夠的 OSM 道路資料，請嘗試加大半徑或更換地標。');
      }
      return {
        id: `live_${lat.toFixed(4)}_${lon.toFixed(4)}`,
        meta: {
          name: name || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
          district: `OSM 即時載入 (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
          hqName: `${name || '核心地標'} 防禦樞紐`,
          difficulty: '動態街區・即時編譯',
          description: `由 OpenStreetMap Overpass API 即時擷取半徑 ${radiusMeters}m 路網與建築輪廓。`,
          centerLat: lat,
          centerLon: lon,
          hqLat: lat,
          hqLon: lon,
          radiusMeters,
          source: 'OpenStreetMap Live API',
        },
        elements: data.elements,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `無法直接連線至 OpenStreetMap (${lastError?.message || '網路受限'})。若目前處於沙盒預覽環境，可使用下方「匯入 OSM JSON」貼上 Overpass 資料，或直接遊玩內建精選台灣地標！`
  );
}

export function parseCustomOsmJson(rawText, customName = '自訂 OSM 街區') {
  const parsed = JSON.parse(rawText);
  const elements = Array.isArray(parsed.elements) ? parsed.elements : null;
  if (!elements || elements.length === 0) {
    throw new Error('無效的 OSM JSON：找不到 elements 陣列。');
  }
  const nodes = elements.filter((e) => e.type === 'node' && typeof e.lat === 'number' && typeof e.lon === 'number');
  if (nodes.length < 4) {
    throw new Error('OSM JSON 中的座標節點過少，無法建立路網。');
  }
  let sumLat = 0;
  let sumLon = 0;
  for (const n of nodes) {
    sumLat += n.lat;
    sumLon += n.lon;
  }
  const centerLat = sumLat / nodes.length;
  const centerLon = sumLon / nodes.length;
  return {
    id: `custom_${Date.now()}`,
    meta: {
      name: customName,
      district: `自訂匯入 (${centerLat.toFixed(4)}, ${centerLon.toFixed(4)})`,
      hqName: `${customName} 核心`,
      difficulty: '自訂街區',
      description: '由使用者匯入的真實 OpenStreetMap JSON 編譯而成。',
      centerLat,
      centerLon,
      hqLat: centerLat,
      hqLon: centerLon,
      radiusMeters: 500,
      source: 'Custom OSM JSON',
    },
    elements,
  };
}
