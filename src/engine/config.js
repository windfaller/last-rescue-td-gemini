/**
 * Tower definitions, giant red-glowing monster archetypes, and wave compositions
 * for The Last Guy × Tower Defense gameplay.
 */

export const TOWER_DEFS = {
  pulse: {
    id: 'pulse',
    key: '1',
    name: '聲波壓制塔',
    shortName: '壓制塔',
    cost: 60,
    color: '#00f0ff',
    desc: '高射速牽制・強緩速怪物',
    stats: [
      { range: 125, damage: 22, fireRate: 2.1, slow: 0.36, upgradeCost: 75 },
      { range: 142, damage: 36, fireRate: 2.5, slow: 0.44, upgradeCost: 115 },
      { range: 160, damage: 56, fireRate: 2.9, slow: 0.52, upgradeCost: 0 },
    ],
  },
  railgun: {
    id: 'railgun',
    key: '2',
    name: '高樓雷射砲',
    shortName: '雷射砲',
    cost: 110,
    color: '#ff4d8d',
    desc: '超長射程貫穿・專剋巨怪',
    stats: [
      { range: 195, damage: 52, fireRate: 0.72, pierce: 4, upgradeCost: 125 },
      { range: 225, damage: 85, fireRate: 0.85, pierce: 6, upgradeCost: 180 },
      { range: 260, damage: 132, fireRate: 1.0, pierce: 8, upgradeCost: 0 },
    ],
  },
  tesla: {
    id: 'tesla',
    key: '3',
    name: '電磁干擾塔',
    shortName: '電磁塔',
    cost: 95,
    color: '#ffd166',
    desc: '連鎖電弧・震盪掩護人龍',
    stats: [
      { range: 115, damage: 26, fireRate: 1.3, chains: 3, upgradeCost: 105 },
      { range: 132, damage: 42, fireRate: 1.5, chains: 4, upgradeCost: 155 },
      { range: 150, damage: 64, fireRate: 1.75, chains: 6, upgradeCost: 0 },
    ],
  },
  relay: {
    id: 'relay',
    key: '4',
    name: '前線撤離站',
    shortName: '撤離站',
    cost: 100,
    color: '#00e68a',
    desc: '就地撤離 +20% 獎金',
    stats: [
      { range: 86, damage: 14, fireRate: 0.85, evacBonus: 1.20, evacRadius: 68, upgradeCost: 110 },
      { range: 98, damage: 24, fireRate: 1.05, evacBonus: 1.35, evacRadius: 82, upgradeCost: 160 },
      { range: 112, damage: 38, fireRate: 1.25, evacBonus: 1.55, evacRadius: 96, upgradeCost: 0 },
    ],
  },
};

export const TOWER_ORDER = ['pulse', 'railgun', 'tesla', 'relay'];

export const MONSTER_DEFS = {
  stalker: {
    id: 'stalker',
    name: '赤紅獵犬',
    hp: 68,
    speed: 44,
    bounty: 14,
    hqDamage: 1,
    radius: 10.5,
    glowRadius: 34,
    color: '#ff2e4c',
  },
  behemoth: {
    id: 'behemoth',
    name: '巨型紅光怪獸',
    hp: 210,
    speed: 25,
    bounty: 30,
    hqDamage: 2,
    radius: 17,
    glowRadius: 56,
    color: '#ff1738',
  },
  overlord: {
    id: 'overlord',
    name: '赤紅母體巨怪',
    hp: 860,
    speed: 19,
    bounty: 140,
    hqDamage: 5,
    radius: 24,
    glowRadius: 84,
    color: '#ff0828',
  },
};

export function getWavePlan(waveNum) {
  const hpScale = 1 + (waveNum - 1) * 0.24;
  const groups = [];

  if (waveNum === 1) {
    groups.push({ type: 'stalker', count: 5, interval: 1.5 });
    groups.push({ type: 'behemoth', count: 1, interval: 3.0, delay: 3.0 });
  } else if (waveNum === 2) {
    groups.push({ type: 'stalker', count: 7, interval: 1.25 });
    groups.push({ type: 'behemoth', count: 2, interval: 3.2, delay: 2.0 });
  } else if (waveNum % 5 === 0) {
    const bosses = Math.floor(waveNum / 5);
    groups.push({ type: 'overlord', count: bosses, interval: 7.0 });
    groups.push({ type: 'behemoth', count: 3 + bosses, interval: 2.8, delay: 1.8 });
    groups.push({ type: 'stalker', count: 8 + bosses * 2, interval: 0.95, delay: 2.5 });
  } else {
    groups.push({ type: 'stalker', count: 6 + waveNum * 2, interval: Math.max(0.55, 1.15 - waveNum * 0.05) });
    groups.push({ type: 'behemoth', count: 2 + Math.floor(waveNum * 0.65), interval: 2.6, delay: 1.5 });
  }

  return { waveNum, hpScale, groups };
}
