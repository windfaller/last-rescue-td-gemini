/**
 * Pre-baked OpenStreetMap (Overpass-compatible) datasets for iconic Taiwan landmarks.
 * All presets emit exact OSM Overpass JSON (`{ elements: [node|way] }`) so they pass
 * through the exact same `compileOsmMap` pipeline as live Overpass API responses.
 */

function createOsmBuilder() {
  let nextId = 100000;
  const elements = [];
  const nodeMap = new Map();

  function addNode(key, lat, lon, tags = undefined) {
    if (key && nodeMap.has(key)) {
      const existing = nodeMap.get(key);
      if (tags) existing.tags = { ...(existing.tags || {}), ...tags };
      return existing.id;
    }
    const id = nextId++;
    const el = { type: 'node', id, lat, lon };
    if (tags && Object.keys(tags).length > 0) el.tags = tags;
    elements.push(el);
    if (key) nodeMap.set(key, el);
    return id;
  }

  function addWay(nodeIds, tags) {
    const id = nextId++;
    elements.push({ type: 'way', id, nodes: nodeIds, tags });
    return id;
  }

  function addBuildingRect(latCenter, lonCenter, halfLat, halfLon, tags = {}) {
    const n1 = addNode(null, latCenter + halfLat, lonCenter - halfLon);
    const n2 = addNode(null, latCenter + halfLat, lonCenter + halfLon);
    const n3 = addNode(null, latCenter - halfLat, lonCenter + halfLon);
    const n4 = addNode(null, latCenter - halfLat, lonCenter - halfLon);
    return addWay([n1, n2, n3, n4, n1], { building: 'commercial', ...tags });
  }

  function addPolygonWay(points, tags) {
    const ids = points.map(([lat, lon]) => addNode(null, lat, lon));
    if (ids.length > 0) ids.push(ids[0]);
    return addWay(ids, tags);
  }

  return { addNode, addWay, addBuildingRect, addPolygonWay, elements };
}

/**
 * 1. 西門町 (Ximending, Taipei)
 * Dense pedestrian alleys, small blocks, bordered by Zhonghua Rd & Chengdu Rd.
 */
function buildXimendingOsm() {
  const b = createOsmBuilder();

  // Road grid intersections (real approximate WGS84 coordinates)
  // Columns (West -> East):
  // c0: 康定路, c1: 昆明街, c2: 西寧南路, c3: 漢中街, c4: 中華路一段
  // Rows (North -> South):
  // r0: 開封街二段, r1: 漢口街二段, r2: 武昌街二段, r3: 峨眉街, r4: 成都路, r5: 內江街, r6: 長沙街二段
  const lats = [25.0462, 25.0451, 25.0441, 25.0432, 25.0422, 25.0409, 25.0398];
  const baseLons = [121.5023, 121.5041, 121.5057, 121.5071, 121.5088];

  // Subtle realistic street slant (Zhonghua Rd angles slightly SSW)
  const gridKey = (r, c) => `g_${r}_${c}`;
  for (let r = 0; r < lats.length; r++) {
    for (let c = 0; c < baseLons.length; c++) {
      let lon = baseLons[c];
      let lat = lats[r];
      if (c === 4) lon -= r * 0.00014; // Zhonghua Rd slight angle
      if (c === 3 && r >= 4) lon -= (r - 3) * 0.0001; // Hanzhong curves near Red House
      if (r === 4 && c <= 2) lat -= (2 - c) * 0.00012; // Chengdu Rd slopes slightly SW
      b.addNode(gridKey(r, c), lat, lon);
    }
  }

  // Extra diagonal pedestrian lane inside Ximending core (漢中街50巷 / 西門徒步區斜巷)
  const diagMid = b.addNode('diag_mid', 25.04365, 121.5064);
  const redHouseSq = b.addNode('red_house_sq', 25.0419, 121.5069);

  // Horizontal streets (E-W)
  const ewSpecs = [
    { r: 0, name: '開封街二段', highway: 'tertiary' },
    { r: 1, name: '漢口街二段', highway: 'secondary' },
    { r: 2, name: '武昌街二段 (電影街)', highway: 'pedestrian' },
    { r: 3, name: '峨眉街', highway: 'pedestrian' },
    { r: 4, name: '成都路', highway: 'primary' },
    { r: 5, name: '內江街', highway: 'tertiary' },
    { r: 6, name: '長沙街二段', highway: 'secondary' },
  ];
  for (const s of ewSpecs) {
    // Split pedestrian vs vehicle on Wuchang/Emei where appropriate
    if (s.r === 2 || s.r === 3) {
      b.addWay([b.addNode(gridKey(s.r, 0)), b.addNode(gridKey(s.r, 1))], {
        highway: 'tertiary',
        name: s.name,
      });
      b.addWay(
        [1, 2, 3, 4].map((c) => b.addNode(gridKey(s.r, c))),
        { highway: 'pedestrian', name: s.name }
      );
    } else {
      b.addWay(
        [0, 1, 2, 3, 4].map((c) => b.addNode(gridKey(s.r, c))),
        { highway: s.highway, name: s.name }
      );
    }
  }

  // Vertical streets (N-S)
  const nsSpecs = [
    { c: 0, name: '康定路', highway: 'secondary' },
    { c: 1, name: '昆明街', highway: 'tertiary' },
    { c: 2, name: '西寧南路', highway: 'secondary' },
    { c: 3, name: '漢中街', highway: 'pedestrian' },
    { c: 4, name: '中華路一段', highway: 'primary' },
  ];
  for (const s of nsSpecs) {
    b.addWay(
      [0, 1, 2, 3, 4, 5, 6].map((r) => b.addNode(gridKey(r, s.c))),
      { highway: s.highway, name: s.name }
    );
  }

  // Interior pedestrian shortcuts
  b.addWay([b.addNode(gridKey(2, 2)), diagMid, b.addNode(gridKey(3, 3))], {
    highway: 'pedestrian',
    name: '西門徒步廣場巷',
  });
  b.addWay([b.addNode(gridKey(4, 3)), redHouseSq, b.addNode(gridKey(5, 2))], {
    highway: 'pedestrian',
    name: '紅樓北廣場',
  });

  // Iconic Buildings (rooftop build slots!)
  const buildings = [
    // Block between r0-r1
    [25.04565, 121.5032, 0.00034, 0.00055, { name: '電影公園文創區', 'building:levels': '4' }],
    [25.04565, 121.5049, 0.00034, 0.00048, { name: '漢口商旅大樓', 'building:levels': '9' }],
    [25.04565, 121.5064, 0.00034, 0.00045, { name: '獅子林商業大樓', 'building:levels': '10' }],
    [25.04565, 121.5079, 0.00034, 0.00045, { name: '中華商業大廈', 'building:levels': '12' }],
    // Block between r1-r2
    [25.0446, 121.5032, 0.0003, 0.00055, { name: 'in89 豪華影城', 'building:levels': '6' }],
    [25.0446, 121.5049, 0.0003, 0.00048, { name: '誠品生活武昌', 'building:levels': '7' }],
    [25.0446, 121.5064, 0.0003, 0.00046, { name: '唐吉訶德西門店', 'building:levels': '8' }],
    [25.0446, 121.5078, 0.0003, 0.00045, { name: '中華電信西門局', 'building:levels': '10' }],
    // Block between r2-r3
    [25.04365, 121.5032, 0.00028, 0.00054, { name: '樂聲影城', 'building:levels': '6' }],
    [25.04365, 121.5049, 0.00028, 0.00048, { name: '萬年商業大樓', 'building:levels': '10' }],
    [25.04365, 121.5077, 0.00028, 0.00042, { name: '阿宗麵線街廓', 'building:levels': '6' }],
    // Block between r3-r4
    [25.0427, 121.5032, 0.00028, 0.00054, { name: '西門星聚點', 'building:levels': '8' }],
    [25.0427, 121.5049, 0.00028, 0.00048, { name: '誠品西門館', 'building:levels': '7' }],
    [25.0427, 121.5064, 0.00028, 0.00045, { name: '真善美戲院大樓', 'building:levels': '11' }],
    [25.0427, 121.5077, 0.00028, 0.00042, { name: '6號出口霓虹大樓', 'building:levels': '12' }],
    // Block between r4-r5
    [25.04145, 121.5032, 0.00036, 0.00054, { name: '國賓大戲院', 'building:levels': '9' }],
    [25.04145, 121.5049, 0.00036, 0.00048, { name: '內江商業大樓', 'building:levels': '8' }],
    [25.04145, 121.5076, 0.00032, 0.00042, { name: '中山堂西側商辦', 'building:levels': '11' }],
    // Block between r5-r6
    [25.04035, 121.5032, 0.00034, 0.00054, { name: '台大醫院北護院區', 'building:levels': '8' }],
    [25.04035, 121.5049, 0.00034, 0.00048, { name: '長沙街角大廈', 'building:levels': '7' }],
    [25.04035, 121.5063, 0.00034, 0.00046, { name: '西門國軍英雄館', 'building:levels': '9' }],
    [25.04035, 121.5075, 0.00034, 0.00042, { name: '遠百寶慶館', 'building:levels': '12' }],
  ];
  for (const [lat, lon, hl, hlo, tags] of buildings) {
    b.addBuildingRect(lat, lon, hl, hlo, tags);
  }

  // POIs & Roundabout
  b.addNode(null, 25.0422, 121.5082, { railway: 'subway_entrance', junction: 'roundabout', name: '西門圓環 / 6號出口' });
  b.addNode(null, 25.0419, 121.5071, { tourism: 'attraction', name: '西門紅樓' });
  b.addNode(null, 25.0409, 121.5081, { railway: 'subway_entrance', name: '捷運西門站 1號出口' });
  b.addNode(null, 25.0441, 121.5085, { railway: 'subway_entrance', name: '捷運北門方向通道' });
  b.addNode(null, 25.0432, 121.5071, { amenity: 'fast_food', name: '阿宗麵線' });
  b.addNode(null, 25.0441, 121.5057, { shop: 'convenience', name: '7-ELEVEN 武昌門市' });
  b.addNode(null, 25.0451, 121.5041, { shop: 'convenience', name: '全家 漢口門市' });
  b.addNode(null, 25.0422, 121.5041, { amenity: 'cafe', name: '蜂大咖啡' });
  b.addNode(null, 25.0432, 121.5041, { amenity: 'restaurant', name: '老天祿滷味' });
  b.addNode(null, 25.0409, 121.5057, { shop: 'convenience', name: '7-ELEVEN 內江門市' });
  b.addNode(null, 25.0441, 121.5023, { amenity: 'cinema', name: '西門電影街口' });

  return {
    id: 'ximending',
    meta: {
      name: '西門町 Ximending',
      district: '台北市萬華區',
      hqName: '西門紅樓 / 6號出口',
      difficulty: '標準・巷戰圈地',
      description: '密集行人徒步區與小街廓，適合高頻率穿梭採集與電弧連鎖防線。',
      centerLat: 25.0429,
      centerLon: 121.5056,
      hqLat: 25.0422,
      hqLon: 121.5071,
      radiusMeters: 480,
      source: 'OSM Pre-baked (WGS84)',
    },
    elements: b.elements,
  };
}

/**
 * 2. 信義計畫區 (Xinyi District / Taipei 101)
 * Grand grid boulevards, mega city blocks, Xiangti Ave pedestrian spine, tall skyscrapers.
 */
function buildXinyiOsm() {
  const b = createOsmBuilder();

  // Rows (North -> South):
  // r0: 忠孝東路五段, r1: 松高路, r2: 松壽路, r3: 松廉路, r4: 信義路五段
  const lats = [25.0407, 25.0391, 25.0364, 25.0348, 25.0330];
  // Cols (West -> East):
  // c0: 基隆路一段, c1: 市府路, c2: 松智路, c3: 香堤大道, c4: 松仁路, c5: 松勇路
  const lons = [121.5618, 121.5636, 121.5656, 121.5672, 121.5689, 121.5707];

  const gk = (r, c) => `xy_${r}_${c}`;
  for (let r = 0; r < lats.length; r++) {
    for (let c = 0; c < lons.length; c++) {
      let lon = lons[c];
      let lat = lats[r];
      if (c === 0) lon -= r * 0.00028; // Keelung Rd angles SW
      b.addNode(gk(r, c), lat, lon);
    }
  }

  // Extra cross pedestrian plaza linking City Hall & Xiangti
  const plazaMid = b.addNode('xy_plaza', 25.0377, 121.5672);
  const plazaW = b.addNode('xy_plaza_w', 25.0377, 121.5656);
  const plazaE = b.addNode('xy_plaza_e', 25.0377, 121.5689);

  // E-W Boulevards
  b.addWay([0, 1, 2, 3, 4, 5].map((c) => b.addNode(gk(0, c))), { highway: 'primary', name: '忠孝東路五段' });
  b.addWay([0, 1, 2, 3, 4, 5].map((c) => b.addNode(gk(1, c))), { highway: 'secondary', name: '松高路' });
  b.addWay([0, 1, 2, 3, 4, 5].map((c) => b.addNode(gk(2, c))), { highway: 'secondary', name: '松壽路' });
  b.addWay([1, 2, 3, 4, 5].map((c) => b.addNode(gk(3, c))), { highway: 'tertiary', name: '松廉路' });
  b.addWay([0, 1, 2, 3, 4, 5].map((c) => b.addNode(gk(4, c))), { highway: 'primary', name: '信義路五段' });
  b.addWay([plazaW, plazaMid, plazaE], { highway: 'pedestrian', name: '香堤廣場橫軸' });

  // N-S Boulevards
  b.addWay([0, 1, 2, 3, 4].map((r) => b.addNode(gk(r, 0))), { highway: 'primary', name: '基隆路一段' });
  b.addWay([0, 1, 2, 3, 4].map((r) => b.addNode(gk(r, 1))), { highway: 'secondary', name: '市府路' });
  b.addWay([0, 1, 2, 3, 4].map((r) => b.addNode(gk(r, 2))), { highway: 'secondary', name: '松智路' });
  b.addWay([b.addNode(gk(0, 3)), b.addNode(gk(1, 3)), plazaMid, b.addNode(gk(2, 3)), b.addNode(gk(3, 3))], {
    highway: 'pedestrian',
    name: '香堤大道徒步區',
  });
  b.addWay([0, 1, 2, 3, 4].map((r) => b.addNode(gk(r, 4))), { highway: 'primary', name: '松仁路' });
  b.addWay([0, 1, 2, 3, 4].map((r) => b.addNode(gk(r, 5))), { highway: 'tertiary', name: '松勇路' });

  // Skyscrapers & Mega Malls (real building levels -> visual 2.5D height + range bonus!)
  const buildings = [
    [25.0399, 121.5646, 0.00052, 0.00065, { name: '市府轉運站 / 統一時代', 'building:levels': '31' }],
    [25.0399, 121.5664, 0.00052, 0.00055, { name: '國泰置地廣場', 'building:levels': '46' }],
    [25.0399, 121.5680, 0.00052, 0.00055, { name: 'BELLAVITA 寶麗廣塲', 'building:levels': '10' }],
    [25.0399, 121.5698, 0.00052, 0.00055, { name: '微風信義東棟', 'building:levels': '28' }],

    [25.0377, 121.5625, 0.00088, 0.00058, { name: '國父紀念館商辦', 'building:levels': '22' }],
    [25.0377, 121.5646, 0.00088, 0.00065, { name: '台北市政府大樓', 'building:levels': '14' }],
    [25.0384, 121.5664, 0.00044, 0.00052, { name: '微風松高', 'building:levels': '20' }],
    [25.0384, 121.5680, 0.00044, 0.00052, { name: '新光三越 A4', 'building:levels': '12' }],
    [25.0370, 121.5664, 0.00044, 0.00052, { name: '新光三越 A8', 'building:levels': '11' }],
    [25.0370, 121.5680, 0.00044, 0.00052, { name: '新光三越 A9', 'building:levels': '11' }],
    [25.0377, 121.5698, 0.00088, 0.00055, { name: '遠百信義 A13', 'building:levels': '16' }],

    [25.0356, 121.5622, 0.00052, 0.0006, { name: '台北世貿一館', 'building:levels': '8' }],
    [25.0356, 121.5664, 0.00052, 0.00055, { name: 'ATT 4 FUN', 'building:levels': '12' }],
    [25.0356, 121.5680, 0.00052, 0.00055, { name: '台北信義威秀影城', 'building:levels': '9' }],
    [25.0356, 121.5698, 0.00052, 0.00055, { name: '台北天空塔 (The Sky)', 'building:levels': '51' }],

    [25.0339, 121.5620, 0.00055, 0.00062, { name: '君悅酒店', 'building:levels': '25' }],
    [25.0339, 121.5646, 0.0006, 0.00062, { name: '台北 101 金融大樓', 'building:levels': '101' }],
    [25.0339, 121.5664, 0.00055, 0.00055, { name: '微風南山', 'building:levels': '48' }],
    [25.0339, 121.5680, 0.00055, 0.00055, { name: '台北南山廣場', 'building:levels': '48' }],
    [25.0339, 121.5698, 0.00055, 0.00055, { name: '信義豪宅特區', 'building:levels': '34' }],
  ];
  for (const [lat, lon, hl, hlo, tags] of buildings) {
    b.addBuildingRect(lat, lon, hl, hlo, tags);
  }

  // POIs
  b.addNode(null, 25.0330, 121.5636, { railway: 'subway_entrance', name: '捷運台北101/世貿站' });
  b.addNode(null, 25.0407, 121.5656, { railway: 'subway_entrance', name: '捷運市政府站' });
  b.addNode(null, 25.0330, 121.5707, { railway: 'subway_entrance', name: '捷運象山站方向' });
  b.addNode(null, 25.0377, 121.5672, { tourism: 'attraction', junction: 'roundabout', name: '香堤圓環廣場' });
  b.addNode(null, 25.0364, 121.5672, { amenity: 'cinema', name: '信義威秀中庭' });
  b.addNode(null, 25.0391, 121.5672, { amenity: 'cafe', name: 'BELLAVITA 咖啡廣場' });
  b.addNode(null, 25.0348, 121.5656, { shop: 'convenience', name: '7-ELEVEN 101門市' });
  b.addNode(null, 25.0364, 121.5636, { shop: 'convenience', name: '全家 市府門市' });
  b.addNode(null, 25.0348, 121.5689, { amenity: 'restaurant', name: '松仁路美食商圈' });

  return {
    id: 'xinyi',
    meta: {
      name: '信義計畫區 Xinyi 101',
      district: '台北市信義區',
      hqName: '台北 101 核心節點',
      difficulty: '進階・寬幅大道',
      description: '高速棋盤幹道與超高大樓林立！善用霓虹穿透砲掃射筆直大道，並在香堤大道安全採集。',
      centerLat: 25.0368,
      centerLon: 121.5662,
      hqLat: 25.0348,
      hqLon: 121.5656,
      radiusMeters: 560,
      source: 'OSM Pre-baked (WGS84)',
    },
    elements: b.elements,
  };
}

/**
 * 3. 淡水老街 (Tamsui Old Street, New Taipei)
 * Organic curved waterfront layout along Tamsui River!
 */
function buildTamsuiOsm() {
  const b = createOsmBuilder();

  // Organic curved waterfront promenade (金色水岸) -> Middle Old Street (中正路) -> Upper Hillside (中山路)
  const riverPts = [
    [25.1674, 121.4452],
    [25.1684, 121.4437],
    [25.1695, 121.4422],
    [25.1707, 121.4408],
    [25.1719, 121.4395],
  ];
  const oldStPts = [
    [25.1682, 121.4458],
    [25.1692, 121.4443],
    [25.1703, 121.4428],
    [25.1715, 121.4414],
    [25.1726, 121.4401],
  ];
  const upperPts = [
    [25.1691, 121.4465],
    [25.1702, 121.4451],
    [25.1713, 121.4436],
    [25.1725, 121.4422],
    [25.1736, 121.4409],
  ];

  const rIds = riverPts.map(([la, lo], i) => b.addNode(`ts_r_${i}`, la, lo));
  const oIds = oldStPts.map(([la, lo], i) => b.addNode(`ts_o_${i}`, la, lo));
  const uIds = upperPts.map(([la, lo], i) => b.addNode(`ts_u_${i}`, la, lo));

  b.addWay(rIds, { highway: 'pedestrian', name: '淡水金色水岸步道' });
  b.addWay(oIds, { highway: 'secondary', name: '中正路 (淡水老街)' });
  b.addWay(uIds, { highway: 'primary', name: '中山路' });

  // Cross alleys connecting riverfront <-> old street <-> hillside
  const crossNames = ['公明街 (捷運廣場)', '中正路8巷', '重建街階梯巷', '三民街', '文化路'];
  for (let i = 0; i < 5; i++) {
    b.addWay([rIds[i], oIds[i]], { highway: 'pedestrian', name: crossNames[i] });
    b.addWay([oIds[i], uIds[i]], { highway: i === 0 || i === 4 ? 'secondary' : 'tertiary', name: crossNames[i] });
  }

  // Water polygon (Tamsui River on the SW side!)
  b.addPolygonWay(
    [
      [25.1666, 121.4446],
      [25.1714, 121.4388],
      [25.1695, 121.4370],
      [25.1650, 121.4426],
    ],
    { natural: 'water', name: '淡水河' }
  );

  // Buildings nestled between the curved roads
  for (let i = 0; i < 4; i++) {
    const midROLat = (riverPts[i][0] + riverPts[i + 1][0] + oldStPts[i][0] + oldStPts[i + 1][0]) / 4;
    const midROLon = (riverPts[i][1] + riverPts[i + 1][1] + oldStPts[i][1] + oldStPts[i + 1][1]) / 4;
    b.addBuildingRect(midROLat, midROLon, 0.00028, 0.00038, {
      name: ['渡船頭商圈', '阿給魚丸老店街廓', '淡水福佑宮廣場', '紅毛城方向老屋'][i],
      'building:levels': String(3 + (i % 3)),
    });

    const midOULat = (oldStPts[i][0] + oldStPts[i + 1][0] + upperPts[i][0] + upperPts[i + 1][0]) / 4;
    const midOULon = (oldStPts[i][1] + oldStPts[i + 1][1] + upperPts[i][1] + upperPts[i + 1][1]) / 4;
    b.addBuildingRect(midOULat, midOULon, 0.00032, 0.00042, {
      name: ['大都會廣場', '英專路夜市口', '重建街文創屋', '淡江中學山坡'][i],
      'building:levels': String(6 + i),
    });
  }

  b.addNode(null, 25.1682, 121.4458, { railway: 'subway_entrance', name: '捷運淡水站' });
  b.addNode(null, 25.1703, 121.4428, { tourism: 'attraction', name: '淡水福佑宮' });
  b.addNode(null, 25.1695, 121.4422, { amenity: 'restaurant', name: '淡水渡船頭阿給' });
  b.addNode(null, 25.1715, 121.4414, { amenity: 'cafe', name: '河岸夕陽咖啡' });
  b.addNode(null, 25.1692, 121.4443, { shop: 'convenience', name: '7-ELEVEN 老街門市' });

  return {
    id: 'tamsui',
    meta: {
      name: '淡水老街 Tamsui',
      district: '新北市淡水區',
      hqName: '淡水福佑宮 / 老街核心',
      difficulty: '特化・狹長水岸',
      description: '依河岸彎曲展開的狹長防線！北側山坡幹道壓境，南側水岸步道成為蛇的高速補給帶。',
      centerLat: 25.1704,
      centerLon: 121.4428,
      hqLat: 25.1703,
      hqLon: 121.4428,
      radiusMeters: 480,
      source: 'OSM Pre-baked (WGS84)',
    },
    elements: b.elements,
  };
}

export const PRESET_MAPS = [buildXimendingOsm(), buildXinyiOsm(), buildTamsuiOsm()];

export const DYNAMIC_SEARCH_SUGGESTIONS = [
  { label: '台北車站', lat: 25.0478, lon: 121.5170, radius: 420 },
  { label: '忠孝復興東區', lat: 25.0416, lon: 121.5438, radius: 420 },
  { label: '士林夜市', lat: 25.0880, lon: 121.5242, radius: 380 },
  { label: '逢甲夜市', lat: 24.1788, lon: 120.6467, radius: 380 },
  { label: '高雄駁二特區', lat: 22.6200, lon: 120.2816, radius: 440 },
  { label: '東京澀谷十字路口', lat: 35.6595, lon: 139.7004, radius: 380 },
];
