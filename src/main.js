/**
 * Last Rescue TD (Inspired by PS3 "The Last Guy" × Tower Defense)
 * Main Entrypoint & UI Controller
 */

import { PRESET_MAPS, DYNAMIC_SEARCH_SUGGESTIONS } from './osm/presets.js';
import { compileOsmMap } from './osm/compiler.js';
import { geocodeLocation, fetchLiveOsmMap, parseCustomOsmJson, buildOverpassQuery } from './osm/overpassLoader.js';
import { TOWER_DEFS, TOWER_ORDER } from './engine/config.js';
import { StreetViperGame } from './engine/game.js';
import { CyberMapRenderer } from './render/renderer.js';
import { sfx } from './audio/sfx.js';
import { EMBEDDED_ASSETS } from './assets/embeddedAssets.js';

// --- DOM References ---
const canvas = document.getElementById('game-canvas');
const titleOverlay = document.getElementById('title-overlay');
const titleSplashImg = document.getElementById('title-splash-img');
const btnStartMission = document.getElementById('btn-start-mission');
const hudMapName = document.getElementById('hud-map-name');
const hudHp = document.getElementById('hud-hp');
const hudMoney = document.getElementById('hud-money');
const hudLine = document.getElementById('hud-line');
const hudRescued = document.getElementById('hud-rescued');
const hudWave = document.getElementById('hud-wave');
const hudWaveDot = document.getElementById('hud-wave-dot');
const hudTrapped = document.getElementById('hud-trapped');
const turboFill = document.getElementById('turbo-fill');
const btnNextWave = document.getElementById('btn-next-wave');
const btnSpeed = document.getElementById('btn-speed');
const btnThermal = document.getElementById('btn-thermal');
const btnSatToggle = document.getElementById('btn-sat-toggle');
const btnCamMode = document.getElementById('btn-cam-mode');
const btnPause = document.getElementById('btn-pause');
const btnMute = document.getElementById('btn-mute');
const btnBgm = document.getElementById('btn-bgm');
const btnOpenMaps = document.getElementById('btn-open-maps');
const btnHelp = document.getElementById('btn-help');
const gameToast = document.getElementById('game-toast');
const bossCutinEl = document.getElementById('boss-cutin');
const milestoneBannerEl = document.getElementById('milestone-banner');
const towerDock = document.getElementById('tower-dock');
const inspectorBar = document.getElementById('tower-inspector');
const inspTitle = document.getElementById('insp-title');
const inspStats = document.getElementById('insp-stats');
const btnUpgrade = document.getElementById('btn-upgrade');
const btnSell = document.getElementById('btn-sell');

const mapDialog = document.getElementById('map-dialog');
const helpDialog = document.getElementById('help-dialog');
const resultDialog = document.getElementById('result-dialog');
const presetGrid = document.getElementById('preset-grid');

const tutorialBanner = document.getElementById('tutorial-banner');
const tutStepBadge = document.getElementById('tut-step-badge');
const tutDots = document.querySelectorAll('#tut-dots .tut-dot');
const tutTitle = document.getElementById('tut-title');
const tutBody = document.getElementById('tut-body');
const tutTips = document.getElementById('tut-tips');
const tutProgress = document.getElementById('tut-progress');
const btnTutSkip = document.getElementById('btn-tut-skip');
const btnTutLaunch = document.getElementById('btn-tut-launch');
const btnReplayTutorial = document.getElementById('btn-replay-tutorial');

// --- Modern Web Guidance: Fallback for <dialog closedby="any"> ---
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

// --- Core Instances ---
const renderer = new CyberMapRenderer(canvas);
let game = null;
let currentMapId = PRESET_MAPS[0].id;
let wasPausedBeforeModal = false;

function loadOsmData(osmData, startWithTutorial = false) {
  const compiled = compileOsmMap(osmData);
  currentMapId = compiled.id;
  game = new StreetViperGame(compiled, {
    startWithTutorial,
    onStateChange: (status) => {
      if (status === 'victory' || status === 'gameover') {
        openResultDialog(status);
      }
    },
  });
  renderer.resize();
  renderer.fitToMap(compiled);
  hudMapName.textContent = compiled.meta.name;
  renderPresetCards();
  updateHud(true);
}

// --- Tower Dock Builder ---
const towerCards = new Map();
function initTowerDock() {
  towerDock.innerHTML = '';
  for (const tid of TOWER_ORDER) {
    const def = TOWER_DEFS[tid];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tower-card';
    btn.dataset.tower = tid;
    btn.innerHTML = `
      <div class="tower-card-top">
        <span class="tower-dot" style="background:${def.color}; box-shadow: 0 0 8px ${def.color};"></span>
        <span class="tower-key">[${def.key}]</span>
      </div>
      <div class="tower-title">${def.shortName}</div>
      <div class="tower-cost">$${def.cost}</div>
      <div class="tower-desc">${def.desc}</div>
    `;
    btn.addEventListener('click', () => {
      sfx.unlock();
      if (game) game.selectTowerType(tid);
      updateHud(true);
    });
    towerDock.appendChild(btn);
    towerCards.set(tid, btn);
  }
}

// --- Preset Map Cards ---
function renderPresetCards() {
  presetGrid.innerHTML = '';
  for (const preset of PRESET_MAPS) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `preset-card${preset.id === currentMapId ? ' current' : ''}`;
    card.innerHTML = `
      <div class="preset-title">${preset.meta.name}</div>
      <div class="preset-sub">${preset.meta.district} · ${preset.meta.difficulty}</div>
      <div class="preset-desc">${preset.meta.description}</div>
      <div style="font-size:11px; color:var(--emerald); margin-top:2px;">撤離區：${preset.meta.hqName}</div>
    `;
    card.addEventListener('click', () => {
      sfx.unlock();
      loadOsmData(preset, false);
      mapDialog.close('selected');
    });
    presetGrid.appendChild(card);
  }
}

// --- Modal Pause Coordination ---
function openModalSafely(dlg) {
  if (game && game.status === 'playing') {
    wasPausedBeforeModal = game.paused;
    game.paused = true;
  }
  dlg.showModal();
}

for (const dlg of [mapDialog, helpDialog]) {
  dlg.addEventListener('close', () => {
    dlg.returnValue = '';
    if (game && game.status === 'playing' && !wasPausedBeforeModal) {
      game.paused = false;
    }
    updateHud(true);
  });
}

function openResultDialog(status) {
  const titleEl = document.getElementById('result-title');
  const subEl = document.getElementById('result-subtitle');
  const btnEndless = document.getElementById('btn-res-endless');
  if (status === 'victory') {
    titleEl.textContent = `🏆 成功守衛 ${game.map.meta.name}！`;
    subEl.textContent = `全部 ${game.maxWaves} 波紅光巨怪已被清除，累計救出 ${game.totalRescued} 名市民！`;
    btnEndless.hidden = false;
  } else {
    titleEl.textContent = `⚠ ${game.map.meta.hqName} 安全區陷落`;
    subEl.textContent = `你堅持到了第 ${game.wave} 波並救出 ${game.totalRescued} 名市民。善用「繞大樓包圍秒救」與屋頂防禦塔再挑戰一次！`;
    btnEndless.hidden = true;
  }
  document.getElementById('res-rescued').textContent = `${game.totalRescued} 人`;
  document.getElementById('res-maxline').textContent = `${game.maxLineLength} 人`;
  document.getElementById('res-kills').textContent = `${game.kills} 隻`;
  document.getElementById('res-encircles').textContent = `${game.encirclements} 棟`;

  const bestEl = document.getElementById('res-best');
  if (bestEl) {
    try {
      const storeKey = 'last_rescue_td_records_v1';
      const all = JSON.parse(localStorage.getItem(storeKey) || '{}');
      const prev = all[game.map.id] || { rescued: 0, maxLine: 0 };
      const isNew = game.totalRescued > prev.rescued || game.maxLineLength > prev.maxLine;
      const next = {
        rescued: Math.max(prev.rescued, game.totalRescued),
        maxLine: Math.max(prev.maxLine, game.maxLineLength),
      };
      all[game.map.id] = next;
      localStorage.setItem(storeKey, JSON.stringify(all));
      bestEl.textContent = isNew
        ? `🎉 新紀錄！本區最高救出 ${next.rescued} 人 · 最長人龍 ${next.maxLine} 人`
        : `本區最佳紀錄：救出 ${next.rescued} 人 · 最長人龍 ${next.maxLine} 人`;
    } catch {
      bestEl.textContent = '';
    }
  }
  resultDialog.showModal();
}

document.getElementById('btn-res-restart').addEventListener('click', () => {
  resultDialog.close();
  if (game) {
    game.reset(false);
    renderer.fitToMap(game.map);
    updateHud(true);
  }
});

document.getElementById('btn-res-endless').addEventListener('click', () => {
  resultDialog.close();
  if (game) {
    game.continueEndless();
    updateHud(true);
  }
});

document.getElementById('btn-res-maps').addEventListener('click', () => {
  resultDialog.close();
  openModalSafely(mapDialog);
});

// --- Map Modal Tabs & Live OSM Loader ---
const tabBtns = mapDialog.querySelectorAll('.tab-btn');
const tabPanels = {
  presets: document.getElementById('tab-presets'),
  live: document.getElementById('tab-live'),
  json: document.getElementById('tab-json'),
};

for (const tb of tabBtns) {
  tb.addEventListener('click', () => {
    const target = tb.dataset.tab;
    for (const b of tabBtns) {
      const active = b.dataset.tab === target;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    }
    for (const [key, el] of Object.entries(tabPanels)) {
      const show = key === target;
      el.hidden = !show;
      el.style.display = show ? (key === 'presets' ? 'block' : 'flex') : 'none';
    }
  });
}

const osmQuickChips = document.getElementById('osm-quick-chips');
const osmLatInput = document.getElementById('osm-lat');
const osmLonInput = document.getElementById('osm-lon');
const osmRadiusInput = document.getElementById('osm-radius');
const osmSearchInput = document.getElementById('osm-search-input');
const osmSearchResults = document.getElementById('osm-search-results');
const osmLiveStatus = document.getElementById('osm-live-status');
let selectedLiveName = '台北車站';

function setLiveStatus(msg, isError = false) {
  osmLiveStatus.hidden = false;
  osmLiveStatus.className = isError ? 'status-banner error' : 'status-banner';
  osmLiveStatus.textContent = msg;
}

for (const sug of DYNAMIC_SEARCH_SUGGESTIONS) {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'chip-btn';
  chip.textContent = sug.label;
  chip.addEventListener('click', () => {
    selectedLiveName = sug.label;
    osmLatInput.value = sug.lat;
    osmLonInput.value = sug.lon;
    osmRadiusInput.value = sug.radius;
    osmSearchInput.value = sug.label;
    setLiveStatus(`已選擇「${sug.label}」(${sug.lat}, ${sug.lon})，點擊「即時生成地圖」載入實景衛星與真實街區。`);
  });
  osmQuickChips.appendChild(chip);
}

document.getElementById('btn-osm-search').addEventListener('click', async () => {
  const q = osmSearchInput.value.trim();
  if (!q) return;
  osmSearchResults.innerHTML = '';
  setLiveStatus(`正在向 OpenStreetMap Nominatim 搜尋「${q}」...`);
  try {
    const items = await geocodeLocation(q);
    if (items.length === 0) {
      setLiveStatus(`找不到「${q}」，請嘗試其他關鍵字或直接輸入經緯度。`, true);
      return;
    }
    setLiveStatus(`找到 ${items.length} 筆地點，點選下方結果再按「即時生成地圖」：`);
    for (const item of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip-btn';
      b.textContent = `${item.shortName} (${item.lat.toFixed(3)}, ${item.lon.toFixed(3)})`;
      b.addEventListener('click', () => {
        selectedLiveName = item.shortName;
        osmLatInput.value = item.lat.toFixed(5);
        osmLonInput.value = item.lon.toFixed(5);
        setLiveStatus(`已鎖定「${item.shortName}」，點擊「即時生成地圖」立即開戰！`);
      });
      osmSearchResults.appendChild(b);
    }
  } catch (err) {
    setLiveStatus(`地名搜尋連線失敗 (${err.message})。若目前處於離線預覽環境，請改用精選台灣地標或「匯入自訂 OSM JSON」。`, true);
  }
});

document.getElementById('btn-osm-fetch').addEventListener('click', async () => {
  const lat = parseFloat(osmLatInput.value);
  const lon = parseFloat(osmLonInput.value);
  const radiusMeters = parseInt(osmRadiusInput.value, 10) || 420;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    setLiveStatus('請輸入有效的經緯度數值。', true);
    return;
  }
  const fetchBtn = document.getElementById('btn-osm-fetch');
  fetchBtn.disabled = true;
  setLiveStatus(`正在從 OpenStreetMap 下載 (${lat.toFixed(4)}, ${lon.toFixed(4)}) 半徑 ${radiusMeters}m 真實街道與大樓...`);
  try {
    const rawOsm = await fetchLiveOsmMap({
      name: osmSearchInput.value.trim() || selectedLiveName,
      lat,
      lon,
      radiusMeters,
      onProgress: (m) => setLiveStatus(m),
    });
    loadOsmData(rawOsm, false);
    mapDialog.close('live');
  } catch (err) {
    setLiveStatus(err.message, true);
  } finally {
    fetchBtn.disabled = false;
  }
});

const customJsonStatus = document.getElementById('osm-json-status');
const customJsonText = document.getElementById('custom-osm-text');
const customNameInput = document.getElementById('custom-osm-name');

function setJsonStatus(msg, isError = false) {
  customJsonStatus.hidden = false;
  customJsonStatus.className = isError ? 'status-banner error' : 'status-banner';
  customJsonStatus.textContent = msg;
}

document.getElementById('btn-copy-overpass-ql').addEventListener('click', async () => {
  const lat = parseFloat(osmLatInput.value) || 25.0422;
  const lon = parseFloat(osmLonInput.value) || 121.5071;
  const ql = buildOverpassQuery(lat, lon, 420);
  try {
    await navigator.clipboard.writeText(ql);
    setJsonStatus('已複製 Overpass QL 查詢語法！可貼到 overpass-turbo.eu 執行並匯出 JSON。');
  } catch {
    customJsonText.value = ql;
    setJsonStatus('已將 Overpass QL 語法填入下方文字框供複製。');
  }
});

document.getElementById('custom-osm-file').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    customJsonText.value = String(reader.result || '');
    customNameInput.value = file.name.replace(/\.json$/i, '');
    setJsonStatus(`已讀取檔案「${file.name}」，請點擊「編譯並進入街區」。`);
  };
  reader.readAsText(file);
});

document.getElementById('btn-load-custom-json').addEventListener('click', () => {
  try {
    const raw = parseCustomOsmJson(customJsonText.value, customNameInput.value.trim() || '自訂 OSM 街區');
    loadOsmData(raw, false);
    mapDialog.close('custom');
  } catch (err) {
    setJsonStatus(err.message, true);
  }
});

// --- Top HUD & Tutorial Buttons ---
btnOpenMaps.addEventListener('click', () => {
  sfx.unlock();
  openModalSafely(mapDialog);
});

btnHelp.addEventListener('click', () => {
  sfx.unlock();
  openModalSafely(helpDialog);
});

btnNextWave.addEventListener('click', () => {
  sfx.unlock();
  if (!game) return;
  game.triggerNextWaveEarly();
  updateHud(true);
});

btnTutSkip.addEventListener('click', () => {
  sfx.unlock();
  if (game) game.skipTutorial(false);
  updateHud(true);
});

btnTutLaunch.addEventListener('click', () => {
  sfx.unlock();
  if (game) game.skipTutorial(true);
  updateHud(true);
});

btnReplayTutorial.addEventListener('click', () => {
  sfx.unlock();
  helpDialog.close();
  if (game) {
    game.startTutorial();
    renderer.fitToMap(game.map);
    updateHud(true);
  }
});

btnSpeed.addEventListener('click', () => {
  sfx.unlock();
  if (game) game.cycleSpeed();
  updateHud(true);
});

btnThermal.addEventListener('click', () => {
  sfx.unlock();
  if (game) game.toggleThermal();
  updateHud(true);
});

btnSatToggle.addEventListener('click', () => {
  renderer.satelliteEnabled = !renderer.satelliteEnabled;
  btnSatToggle.textContent = renderer.satelliteEnabled ? '🛰 衛星' : '🛰 航照';
  btnSatToggle.classList.toggle('active-toggle', renderer.satelliteEnabled);
});

btnCamMode.addEventListener('click', () => {
  renderer.cam.followHero = !renderer.cam.followHero;
  if (!renderer.cam.followHero && game) renderer.fitToMap(game.map);
  else if (renderer.cam.followHero) {
    renderer.cam.zoom = Math.max(renderer.cam.zoom, 1.45);
    renderer.cam.targetZoom = renderer.cam.zoom;
  }
  btnCamMode.textContent = renderer.cam.followHero ? '跟隨 [C]' : '全區 [C]';
  btnCamMode.classList.toggle('active-toggle', renderer.cam.followHero);
});

btnPause.addEventListener('click', () => {
  if (!game || game.status !== 'playing') return;
  game.paused = !game.paused;
  updateHud(true);
});

btnMute.addEventListener('click', () => {
  const muted = sfx.toggleMute();
  btnMute.textContent = muted ? '🔇' : '🔊';
});

if (btnBgm) {
  btnBgm.addEventListener('click', () => {
    sfx.unlock();
    const on = sfx.toggleBgm();
    btnBgm.classList.toggle('active-toggle', on);
    btnBgm.textContent = on ? '🎵' : '🎵✕';
    btnBgm.style.opacity = on ? '' : '0.6';
  });
}

btnUpgrade.addEventListener('click', () => {
  sfx.unlock();
  if (game) game.upgradeSelectedTower();
  updateHud(true);
});

btnSell.addEventListener('click', () => {
  sfx.unlock();
  if (game) game.sellSelectedTower();
  updateHud(true);
});

// --- Keyboard Controls (360° Free-Roam Action!) ---
window.addEventListener('keydown', (e) => {
  if (titleOverlay && !titleOverlay.hidden) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      startMission();
    }
    return;
  }
  if (mapDialog.open || helpDialog.open || resultDialog.open) return;
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

  sfx.unlock();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
    e.preventDefault();
  }
  if (!game) return;

  game.setKey(e.key, true);

  const k = e.key.toLowerCase();
  if (k === '1') game.selectTowerType('pulse');
  else if (k === '2') game.selectTowerType('railgun');
  else if (k === '3') game.selectTowerType('tesla');
  else if (k === '4') game.selectTowerType('relay');
  else if (k === 'u') game.upgradeSelectedTower();
  else if (k === 'x') game.sellSelectedTower();
  else if (k === 'c') btnCamMode.click();
  else if (k === 'f') btnSpeed.click();
  else if (k === 't') btnThermal.click();
  else if (k === 'p') btnPause.click();
  else if (k === 'm') btnMute.click();
  else if (k === 'b' && btnBgm) btnBgm.click();
  else if (k === 'escape') game.selectedTowerId = null;

  updateHud(true);
});

window.addEventListener('keyup', (e) => {
  if (game) game.setKey(e.key, false);
});

for (const btn of document.querySelectorAll('#touch-pad .pad-btn')) {
  const dir = btn.dataset.dir;
  const mapKey = { up: 'w', down: 's', left: 'a', right: 'd', sprint: 'shift' }[dir];
  const down = (e) => {
    e.preventDefault();
    sfx.unlock();
    if (game) game.setKey(mapKey, true);
  };
  const up = (e) => {
    e.preventDefault();
    if (game) game.setKey(mapKey, false);
  };
  btn.addEventListener('pointerdown', down);
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointerleave', up);
  btn.addEventListener('pointercancel', up);
}

// --- Canvas Pointer Interaction (Build / Select / Pan / Zoom / Right-Click Sprint) ---
let isPanning = false;
let panMoved = false;
let lastPointer = { x: 0, y: 0 };

function findSlotAtWorld(wx, wy) {
  if (!game) return null;
  let best = null;
  let bestD = 24;
  for (const s of game.map.buildSlots) {
    const d = Math.hypot(s.x - wx, s.y - wy);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  sfx.unlock();
  if (!game) return;
  if (e.button === 2) {
    game.setKey('shift', true);
    return;
  }
  isPanning = true;
  panMoved = false;
  lastPointer = { x: e.clientX, y: e.clientY };
});

canvas.addEventListener('pointermove', (e) => {
  if (!game) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  if (isPanning) {
    const dx = e.clientX - lastPointer.x;
    const dy = e.clientY - lastPointer.y;
    if (Math.hypot(dx, dy) > 4) panMoved = true;
    if (panMoved) {
      renderer.panByScreen(dx, dy);
      btnCamMode.textContent = '全區 [C]';
      btnCamMode.classList.remove('active-toggle');
    }
    lastPointer = { x: e.clientX, y: e.clientY };
  }

  const world = renderer.screenToWorld(sx, sy);
  const slot = findSlotAtWorld(world.x, world.y);
  game.hoveredSlotId = slot ? slot.id : null;
  canvas.style.cursor = slot ? 'pointer' : isPanning && panMoved ? 'grabbing' : 'crosshair';
});

window.addEventListener('pointerup', (e) => {
  if (!game) return;
  if (e.button === 2) {
    game.setKey('shift', false);
    return;
  }
  if (!isPanning) return;
  isPanning = false;
  if (!panMoved && e.target === canvas) {
    const rect = canvas.getBoundingClientRect();
    const world = renderer.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    const slot = findSlotAtWorld(world.x, world.y);
    if (slot) {
      game.clickSlot(slot.id);
    } else {
      game.selectedTowerId = null;
    }
    updateHud(true);
  }
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    renderer.adjustZoom(e.deltaY, e.clientX - rect.left, e.clientY - rect.top);
  },
  { passive: false }
);

window.addEventListener('resize', () => {
  renderer.resize();
});

// --- HUD Refresh ---
let lastHudSync = 0;
function updateHud(force = false) {
  if (!game) return;
  const now = performance.now();
  if (!force && now - lastHudSync < 100) return;
  lastHudSync = now;

  hudHp.textContent = `${game.hqHp} / ${game.hqMaxHp}`;
  hudMoney.textContent = `$${game.money}`;

  const lineStats = game.getLineStats();
  hudLine.textContent =
    lineStats.count > 0
      ? `${lineStats.count} 人 (×${lineStats.multiplier.toFixed(1)})`
      : '0 人';
  hudRescued.textContent = `${game.totalRescued} 人`;
  hudTrapped.textContent = `待救 ${game.getTotalTrappedCitizens()}人`;

  if (game.tutorial && game.tutorial.active) {
    hudWave.textContent = '新手教學中';
    hudWaveDot.className = 'status-dot';
    btnNextWave.disabled = false;
  } else if (game.waveState === 'prep') {
    hudWave.textContent = `W${game.wave + 1} 倒數 ${Math.max(0, game.waveTimer).toFixed(1)}s`;
    hudWaveDot.className = 'status-dot prep';
    btnNextWave.disabled = false;
  } else {
    const rem = game.monsters.filter((m) => m.role === 'assault').length + game.spawnQueue.length;
    hudWave.textContent = game.endless
      ? `無盡 W${game.wave} (剩 ${rem})`
      : `W${game.wave}/${game.maxWaves} (剩 ${rem})`;
    hudWaveDot.className = 'status-dot active';
    btnNextWave.disabled = true;
  }

  btnSpeed.textContent = `${game.gameSpeed}x`;
  btnSpeed.classList.toggle('active-toggle', game.gameSpeed > 1);
  const thermalOn = game.isThermalActive();
  btnThermal.classList.toggle('active-toggle', thermalOn);
  btnThermal.textContent = '📡 熱像';

  if (game.toast) {
    gameToast.hidden = false;
    gameToast.textContent = game.toast.text;
    gameToast.className = `game-toast ${game.toast.kind || 'info'}`;
  } else {
    gameToast.hidden = true;
  }

  if (bossCutinEl) {
    if (game.bossCutIn) {
      const fxId = String(game.bossCutIn.id);
      if (bossCutinEl.dataset.fxId !== fxId) {
        bossCutinEl.dataset.fxId = fxId;
        bossCutinEl.innerHTML = '<div class="cutin-title"></div><div class="cutin-sub"></div>';
        bossCutinEl.querySelector('.cutin-title').textContent = game.bossCutIn.text;
        bossCutinEl.querySelector('.cutin-sub').textContent = game.bossCutIn.sub;
        bossCutinEl.hidden = false;
      }
    } else if (!bossCutinEl.hidden) {
      bossCutinEl.hidden = true;
      delete bossCutinEl.dataset.fxId;
    }
  }

  if (milestoneBannerEl) {
    if (game.milestoneBanner) {
      const fxId = String(game.milestoneBanner.id);
      if (milestoneBannerEl.dataset.fxId !== fxId) {
        milestoneBannerEl.dataset.fxId = fxId;
        milestoneBannerEl.style.setProperty('--ms-color', game.milestoneBanner.color || '#00f0ff');
        milestoneBannerEl.innerHTML = '<div class="milestone-title"></div><div class="milestone-sub"></div>';
        milestoneBannerEl.querySelector('.milestone-title').textContent = game.milestoneBanner.text;
        milestoneBannerEl.querySelector('.milestone-sub').textContent = game.milestoneBanner.sub;
        milestoneBannerEl.hidden = false;
      }
    } else if (!milestoneBannerEl.hidden) {
      milestoneBannerEl.hidden = true;
      delete milestoneBannerEl.dataset.fxId;
    }
  }

  // Interactive 4-Step Tutorial Sync
  if (game.tutorial && game.tutorial.active) {
    tutorialBanner.hidden = false;
    const step = game.tutorial.step;
    tutStepBadge.textContent = `新手教學 ${step + 1} / 4`;
    tutDots.forEach((dot, i) => {
      dot.classList.toggle('done', i < step);
      dot.classList.toggle('active', i === step);
    });
    if (step === 0) {
      tutTitle.textContent = '步驟 1：貼近、畫線加速或繞圈全救 10 名市民';
      tutBody.innerHTML = '用 <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 或方向鍵穿梭街道！青色<strong>套索軌跡</strong>會隨包圍弧度加快拉人（25% 起即可遠距牽引），大弧可同時框住多棟，繞滿一圈或將軌跡<strong>交會封閉</strong>更能秒救圈內所有大樓！';
      tutTips.hidden = true;
      btnTutLaunch.hidden = true;
      tutProgress.textContent = `人龍進度：${Math.min(10, game.line.length)} / 10 人`;
    } else if (step === 1) {
      tutTitle.textContent = '步驟 2：帶白色人龍回「安全撤離區」換錢';
      tutBody.innerHTML = '太棒了！沿綠色虛線把身後的白色人龍帶進中央<strong>安全撤離區</strong>，市民撤離後會立刻轉化為建塔資金（人龍越長獎金越高）。';
      tutTips.hidden = true;
      btnTutLaunch.hidden = true;
      tutProgress.textContent = `跟隨人龍：${lineStats.count} 人 (預估 +$${lineStats.estimatedCash})`;
    } else if (step === 2) {
      tutTitle.textContent = '步驟 3：左鍵點屋頂蓋下第一座防禦塔';
      tutBody.innerHTML = '資金入帳！用滑鼠<strong>左鍵點擊大樓屋頂的發光（＋）</strong>架設防禦塔來壓制紅光巨怪（可用 <kbd>1</kbd>~<kbd>4</kbd> 切換塔種）。';
      tutTips.hidden = true;
      btnTutLaunch.hidden = true;
      tutProgress.textContent = `可用資金：$${game.money} · 等待部署防禦塔`;
    } else {
      tutTitle.textContent = '步驟 4：教學完成！3 個生存關鍵技巧';
      tutBody.textContent = '你已掌握「救出人龍 → 撤離賺錢 → 屋頂塔防」核心玩法，隨時開戰：';
      tutTips.hidden = false;
      btnTutLaunch.hidden = false;
      tutProgress.textContent = '✔ 已就緒，準備守衛街區';
    }
  } else {
    tutorialBanner.hidden = true;
  }

  turboFill.style.width = `${Math.round(game.hero.stamina)}%`;
  btnPause.textContent = game.paused ? '▶ 繼續' : '暫停';

  for (const [tid, btn] of towerCards.entries()) {
    const def = TOWER_DEFS[tid];
    btn.classList.toggle('active', game.selectedTowerType === tid && !game.selectedTowerId);
    btn.classList.toggle('cant-afford', game.money < def.cost);
  }

  const selTower = game.towers.find((t) => t.id === game.selectedTowerId);
  if (selTower) {
    const def = TOWER_DEFS[selTower.type];
    const st = def.stats[selTower.level - 1];
    const range = Math.round(st.range * selTower.rangeBonus);
    inspectorBar.hidden = false;
    inspTitle.textContent = `${def.name} LV.${selTower.level}`;
    inspStats.textContent = `射程 ${range} · 傷害 ${st.damage}${selTower.rangeBonus > 1.05 ? ' (含高樓加成)' : ''}`;
    if (selTower.level < 3) {
      btnUpgrade.disabled = game.money < st.upgradeCost;
      btnUpgrade.textContent = `升級 LV.${selTower.level + 1} ($${st.upgradeCost}) [U]`;
    } else {
      btnUpgrade.disabled = true;
      btnUpgrade.textContent = '已滿級 MAX';
    }
    btnSell.textContent = `拆除 +$${Math.round(selTower.totalSpent * 0.7)} [X]`;
  } else {
    inspectorBar.hidden = true;
  }
}

// --- Fixed-Timestep Main Loop ---
let lastFrame = performance.now();
let accumulator = 0;
const FIXED_DT = 1 / 60;

function tick(now) {
  const frameDt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  if (game) {
    accumulator += frameDt * (game.gameSpeed || 1);
    while (accumulator >= FIXED_DT) {
      game.step(FIXED_DT);
      accumulator -= FIXED_DT;
    }
    sfx.setMusicState({
      waveActive: game.waveState === 'active',
      fever: game.line.length >= 30,
      bossAlive: game.monsters.some((m) => m.type === 'overlord' && m.hp > 0),
      paused: game.paused || (titleOverlay ? !titleOverlay.hidden : false) || game.status !== 'playing',
    });
    renderer.render(game);
    updateHud(false);
  }
  requestAnimationFrame(tick);
}

function startMission() {
  if (!titleOverlay || titleOverlay.hidden || titleOverlay.classList.contains('is-leaving')) return;
  sfx.unlock();
  sfx.waveStart();
  if (game) game.paused = false;
  titleOverlay.classList.add('is-leaving');
  setTimeout(() => {
    titleOverlay.hidden = true;
    titleOverlay.classList.remove('is-leaving');
  }, 320);
  updateHud(true);
}

if (btnStartMission) {
  btnStartMission.addEventListener('click', startMission);
}

// --- Boot ---
if (titleSplashImg) {
  titleSplashImg.src = EMBEDDED_ASSETS.TITLE_SPLASH;
}
initTowerDock();
loadOsmData(PRESET_MAPS[0], true);
if (titleOverlay && !titleOverlay.hidden && game) {
  game.paused = true;
  updateHud(true);
}
requestAnimationFrame(tick);
