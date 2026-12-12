function pointInPolygon(points, { x, y }) {
  let inside = false;
  for (let index = 0; index < points.length; index += 1) {
    const [ax, ay] = points[index];
    const [bx, by] = points[(index + 1) % points.length];
    const cross = (x - ax) * (by - ay) - (y - ay) * (bx - ax);
    if (Math.abs(cross) < 0.0001 && x >= Math.min(ax, bx) && x <= Math.max(ax, bx) &&
        y >= Math.min(ay, by) && y <= Math.max(ay, by)) return true;
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) inside = !inside;
  }
  return inside;
}

const floorPlan = (() => {
  // Coordinates use the same reference for the photo, the drawing, and saved seats.
  const frame = { x: 182, y: 158, width: 3060, height: 2498 };
  const envelope = { left: 258, top: 218, right: 3164, bottom: 2591 };
  // A square drawing, with saved positions still expressed in the reference coordinates.
  const horizontalScale = (envelope.bottom - envelope.top) / (envelope.right - envelope.left);
  const divider = [
    [182, 1478], [230, 1471], [300, 1467], [1300, 1467], [1400, 1462],
    [1500, 1452], [1600, 1450], [1700, 1434], [1800, 1420], [1900, 1406],
    [2000, 1396], [2100, 1395], [2200, 1381], [2300, 1371], [2400, 1369],
    [2500, 1355], [2600, 1355], [2700, 1360], [2800, 1369], [2900, 1380],
    [3000, 1396], [3100, 1410], [3200, 1421], [3242, 1421]
  ];

  // Landmark areas describe parts of the floor independently of individual desks.
  const landmarkAreas = [
    {
      id: "north-left", zone: "4N", label: "4N 서쪽", landmark: "중앙 오픈 공간 북서쪽",
      bounds: { x: 282, y: 246, width: 816, height: 751 }
    },
    {
      id: "north-center", zone: "4N", label: "4N 가운데", landmark: "중앙 오픈 공간 북쪽",
      bounds: { x: 1106, y: 268, width: 739, height: 752 }
    },
    {
      id: "north-right", zone: "4N", label: "4N 동쪽", landmark: "동쪽 계단에서 서쪽",
      bounds: { x: 1861, y: 278, width: 754, height: 609 }
    },
    {
      id: "south-left", zone: "4S", label: "4S 서쪽", landmark: "서쪽 계단에서 북쪽",
      bounds: { x: 314, y: 1855, width: 712, height: 366 }
    },
    {
      id: "south-center", zone: "4S", label: "4S 가운데", landmark: "중앙 오픈 공간 남쪽",
      bounds: { x: 1037, y: 1970, width: 849, height: 606 }
    },
    {
      id: "south-right", zone: "4S", label: "4S 동쪽", landmark: "엘리베이터 홀에서 남서쪽",
      bounds: { x: 1892, y: 1970, width: 701, height: 596 }
    }
  ];

  const seatingAreas = [
    {
      zone: "4N",
      points: [
        [273, 948], [250, 707], [276, 559], [302, 492], [317, 473], [459, 493],
        [557, 495], [607, 477], [648, 451], [649, 398], [619, 304], [628, 266],
        [715, 207], [753, 204], [897, 218], [983, 250], [1038, 283], [1061, 396],
        [1111, 501], [1135, 673], [1148, 787], [1155, 851], [1105, 984],
        [1074, 1000], [916, 1003], [636, 997], [325, 978], [279, 969]
      ]
    },
    {
      zone: "4N",
      points: [
        [1044, 278], [1203, 270], [1519, 271], [1696, 285], [1799, 304],
        [1846, 356], [1852, 491], [1854, 595], [1844, 664], [1828, 765],
        [1802, 898], [1787, 951], [1751, 968], [1634, 994], [1516, 1024],
        [1334, 1030], [1275, 1012], [1225, 963], [1177, 900], [1153, 841],
        [1148, 752], [1136, 631], [1119, 499], [1072, 387]
      ]
    },
    {
      zone: "4N",
      points: [
        [1799, 310], [1840, 266], [1975, 226], [2227, 199], [2327, 200],
        [2487, 238], [2595, 266], [2601, 347], [2611, 449], [2638, 561],
        [2653, 691], [2655, 804], [2626, 826], [2521, 850], [2276, 887],
        [2061, 887], [1969, 878], [1871, 859], [1842, 846], [1859, 702],
        [1875, 636], [1854, 590], [1816, 515], [1799, 462], [1797, 365]
      ]
    },
    {
      zone: "4S",
      points: [
        [279, 1807], [341, 1770], [423, 1758], [806, 1758], [903, 1772],
        [1012, 1806], [1052, 1833], [1055, 1915], [1040, 1972], [1096, 1970],
        [1214, 1952], [1410, 1958], [1515, 1972], [1741, 1973], [1888, 1960],
        [1996, 1959], [2146, 1931], [2295, 1920], [2425, 1921], [2531, 1944],
        [2596, 1994], [2649, 2044], [2677, 2097], [2671, 2206], [2653, 2320],
        [2640, 2399], [2614, 2495], [2576, 2547], [2518, 2575], [2346, 2597],
        [2141, 2598], [1961, 2581], [1799, 2575], [1621, 2602], [1433, 2608],
        [1317, 2610], [1192, 2600], [1102, 2576], [1042, 2541], [1007, 2492],
        [1043, 2401], [1065, 2333], [1054, 2248], [1037, 2221], [979, 2215],
        [900, 2214], [684, 2204], [552, 2190], [467, 2170], [406, 2138],
        [358, 2081], [325, 1984], [288, 1876], [270, 1845]
      ]
    }
  ];

  function dividerAt(x) {
    for (let index = 1; index < divider.length; index += 1) {
      const [rightX, rightY] = divider[index];
      if (x > rightX) continue;
      const [leftX, leftY] = divider[index - 1];
      const amount = Math.max(0, (x - leftX) / (rightX - leftX));
      return leftY + amount * (rightY - leftY);
    }
    return divider.at(-1)[1];
  }

  function sideAt(point) {
    return point.y < dividerAt(point.x) ? "4N" : "4S";
  }

  function seatZone(point) {
    const zone = sideAt(point);
    return seatingAreas.some(area => area.zone === zone && pointInPolygon(area.points, point)) ? zone : null;
  }

  const outline = [
    [envelope.left, envelope.top], [2668, envelope.top], [2668, 320],
    [2790, 320], [2790, envelope.top], [envelope.right, envelope.top],
    [envelope.right, envelope.bottom], [2715, envelope.bottom], [2715, 2530],
    [2595, 2530], [2595, envelope.bottom], [envelope.left, envelope.bottom]
  ];

  // Desk runs follow the connected worktops visible in the reference.
  const deskRuns = [
    [[352, 555], [409, 526], [511, 587], [613, 531], [654, 553]],
    [[511, 587], [511, 707], [410, 766], [355, 735]],
    [[410, 766], [410, 888], [357, 918]], [[410, 888], [455, 914]],
    [[511, 707], [615, 766], [658, 741]],
    [[615, 766], [615, 891], [569, 917]], [[615, 891], [660, 917]],
    [[720, 311], [720, 360], [816, 417], [914, 363], [914, 322], [952, 322]],
    [[816, 417], [816, 543], [918, 603], [1021, 545], [1021, 483]],
    [[816, 543], [763, 573]], [[918, 603], [918, 719], [817, 778], [762, 749]],
    [[817, 778], [817, 891], [770, 918]], [[817, 891], [866, 922]],
    [[918, 719], [1027, 778], [1027, 834]],

    [[2006, 380], [2064, 348], [2168, 405], [2207, 382]],
    [[2168, 405], [2168, 538], [2064, 601], [1960, 540], [1960, 485]],
    [[1960, 540], [1909, 569]], [[2064, 601], [2064, 711], [1956, 772], [1911, 746]],
    [[2064, 711], [2105, 735]], [[1956, 772], [1956, 829]],
    [[2308, 386], [2352, 410], [2396, 383]],
    [[2352, 410], [2352, 533], [2447, 592], [2547, 535], [2547, 407], [2500, 379]],
    [[2447, 592], [2447, 711], [2402, 742]], [[2447, 711], [2547, 769], [2547, 820]],

    [[376, 1934], [420, 1961], [468, 1934]], [[420, 1961], [420, 2074], [518, 2132], [618, 2074], [618, 1960], [662, 1934]],
    [[575, 1934], [618, 1960]], [[374, 2100], [420, 2074]], [[618, 2074], [661, 2100]],
    [[518, 2132], [518, 2177]],
    [[772, 1926], [820, 1952], [920, 1897], [973, 1926]],
    [[820, 1952], [820, 2067], [771, 2098]], [[820, 2067], [916, 2126], [967, 2098]],
    [[916, 2126], [916, 2184]],

    [[1372, 2042], [1372, 2095], [1470, 2151], [1570, 2095], [1570, 2040]],
    [[1324, 2120], [1372, 2095]], [[1570, 2095], [1619, 2121]],
    [[1470, 2151], [1470, 2269], [1368, 2327], [1274, 2272], [1274, 2211]],
    [[1368, 2327], [1368, 2424], [1270, 2478], [1222, 2451]], [[1368, 2424], [1414, 2449]],
    [[1270, 2478], [1270, 2524]],
    [[1470, 2269], [1570, 2328], [1664, 2272], [1664, 2210]],
    [[1570, 2328], [1570, 2424], [1660, 2478], [1712, 2448]], [[1570, 2424], [1519, 2451]],
    [[1660, 2478], [1660, 2524]],

    [[1975, 2130], [2028, 2160], [2128, 2106], [2171, 2131]],
    [[2028, 2160], [2028, 2265], [1923, 2325], [1923, 2368]],
    [[2028, 2265], [2125, 2322], [2174, 2296]], [[2125, 2322], [2125, 2422], [2025, 2482], [1973, 2453]],
    [[2125, 2422], [2172, 2449]],
    [[2267, 2147], [2315, 2118], [2315, 2077]], [[2315, 2118], [2412, 2175], [2519, 2115], [2519, 2072]],
    [[2412, 2175], [2412, 2285], [2313, 2342], [2267, 2317]],
    [[2412, 2285], [2516, 2346], [2516, 2437], [2460, 2472]],
    [[2313, 2342], [2313, 2433], [2262, 2465]], [[2313, 2433], [2363, 2465]]
  ];

  // Keep the original fourth-floor seat coordinates while using the common drawing canvas.
  const parts = new FloorParts();
  const boardX = x => (x - frame.x) * boardSize / frame.width;
  const boardY = y => (y - frame.y) * boardSize / frame.height;
  const convertPaths = paths => paths.map(path => path.map(([x, y]) => [boardX(x), boardY(y)]));
  const box = (kind, x, y, w, h, opts) =>
    parts.box(kind, boardX(x), boardY(y), w * boardSize / frame.width, h * boardSize / frame.height, opts);
  const room = (use, x, y, w, h, opts) =>
    parts.room(use, boardX(x), boardY(y), w * boardSize / frame.width, h * boardSize / frame.height, opts);
  const dot = (kind, x, y, w, opts) => parts.dot(kind, boardX(x), boardY(y), w * boardSize / frame.height, opts);

  parts.runs("wall", convertPaths([[...outline, outline[0]]]), 2.3);
  box("opening", 633, 1050, 1219, 764, { shape: "east", curve: .68, label: "중앙 오픈 공간" });
  box("opening", 293, 1043, 205, 768);
  parts.runs("wall", convertPaths([
    [[273, 1017], [1835, 1017]], [[1859, 275], [1859, 1024]],
    [[1100, 274], [1100, 1010]], [[502, 1843], [1895, 1843], [1895, 1050]],
    [[2620, 330], [2620, 858]], [[2600, 930], [2600, 1970]],
    [[2585, 2010], [2585, 2540]], [[726, 2476], [726, 2568]]
  ]), 1.3, { light: true });
  for (const [x, y] of [[315, 285], [1908, 315], [340, 1014], [1055, 1014], [1900, 1037],
    [345, 1848], [1060, 1848], [1893, 1852], [1884, 2532], [2553, 2518]]) {
    dot("pillar", x, y, 47);
  }

  room("common", 280, 241, 320, 184);
  const serviceRooms = [
    [2800, 280, 340, 162], [2668, 348, 117, 87],
    [2714, 482, 418, 260, "공조실"], [2658, 754, 464, 147], [2648, 960, 458, 275],
    [2646, 1259, 449, 121], [2646, 1538, 449, 121], [2636, 1670, 457, 271],
    [2657, 1996, 430, 155], [2653, 2169, 416, 87], [2700, 2270, 362, 275, "공조실"]
  ];
  for (const [x, y, w, h, label] of serviceRooms) room("service", x, y, w, h, { label });
  room("common", 2040, 893, 406, 476);
  room("common", 2030, 1517, 410, 459);
  room("service", 322, 2256, 609, 317);
  for (const [x, y, w, h, label] of [
    [2671, 766, 105, 123], [2799, 768, 160, 117, "화장실"],
    [2660, 974, 105, 93], [2776, 974, 153, 131], [2680, 1115, 252, 105],
    [2654, 1686, 214, 76], [2654, 1774, 117, 151], [2734, 2016, 135, 111]
  ]) room("service", x, y, w, h, { light: true, label });
  room("meeting", 2056, 1111, 243, 241, { light: true, label: "회의실" });
  room("meeting", 2315, 1111, 116, 241, { light: true });
  room("service", 492, 2281, 353, 195, { light: true });
  room("hall", 2646, 1415, 449, 95, { light: true, label: "엘리베이터 홀" });

  box("stairs", 2825, 298, 225, 121, { label: "계단" });
  box("stairs", 524, 2316, 293, 130, { label: "계단" });
  box("elevator", 2878, 2016, 191, 111);
  for (const y of [1259, 1538]) {
    for (const x of [2673, 2809, 2945]) box("elevator", x, y + 15, 111, 90);
  }
  for (const x of [2973, 3020, 3067]) room("service", x, 775, 43, 78, { light: true });
  for (const y of [983, 1039, 1097, 1155]) room("service", 2957, y, 128, 49, { light: true });
  for (const y of [1687, 1748, 1809, 1870]) room("service", 2883, y, 197, 50, { light: true });
  for (const x of [2056, 2190, 2324]) {
    room("meeting", x, 913, 109, 179, { light: true });
    meetingLayout(parts, boardX(x + 28), boardY(940), 12, 33, 4);
  }
  meetingLayout(parts, boardX(2345), boardY(1160), 12, 36, 4);
  for (const [x, y] of [[2075, 1620], [2212, 1562], [2345, 1562]]) {
    box("cabinet", x - 80, y + 83, 214, 48, { rotation: 90 });
  }
  box("cabinet", 2080, 1882, 316, 50);
  for (const [x, y] of [[2179, 608], [1069, 2123], [1758, 2120]]) focusBooth(parts, boardX(x), boardY(y));
  for (const [x, y] of [[1335, 451], [1619, 453]]) {
    dot("table", x, y, 162, { shape: "oval" });
    dot("table", x, y, 94, { shape: "oval" });
  }
  for (const [x, y] of [[1337, 630], [1480, 634], [1622, 636]]) dot("table", x, y, 64, { shape: "oval" });
  for (const [x, y] of [[372, 352], [1162, 408], [1162, 591], [1162, 771], [1801, 420], [1801, 602],
    [1798, 775], [1340, 769], [1481, 777], [1627, 778], [1409, 335], [1550, 343],
    [1133, 2053], [1823, 2054], [1136, 2461], [1822, 2459], [1832, 1097], [1826, 1784]]) {
    dot("table", x, y, 35, { shape: "oval" });
  }
  box("sofa", 469, 316, 99, 49);
  box("sofa", 316, 376, 77, 27);
  for (const y of [930, 1900]) {
    box("sofa", 1248, y, 158, 40);
    box("sofa", 1560, y, 150, 40);
    meetingLayout(parts, boardX(1411), boardY(y), 29, 10, 4);
  }
  for (const [x, y] of [[1122, 486], [1122, 666], [1763, 495], [1763, 674], [544, 1308],
    [544, 1383], [550, 1531], [1099, 2293], [1099, 2360], [1780, 2289], [1780, 2356]]) {
    box("cabinet", x, y, 76, 31);
  }
  parts.runs("desk", convertPaths(deskRuns), 12.5);

  function drawLandmarkArea(ctx, area) {
    const { x, y, width, height } = area.bounds;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 26);
    paintPart(ctx, "#486dff38", "#fff", 13);
    paintPart(ctx, null, planInk.edit, 7);
    ctx.restore();
  }

  return objectFloor({ frame, horizontalScale, objects: parts.items, roomUses: parts.roomUses, suggestZone: sideAt, seatZone, landmarkAreas, drawLandmarkArea });
})();
