// These older runs identify worktop objects in saved copies of the original floor plans.
const westUpperDesks = [
  [[25, 107], [43, 96], [63, 108], [84, 96], [99, 107]],
  [[63, 108], [63, 137], [40, 150], [27, 142]],
  [[40, 150], [40, 174], [25, 183], [36, 193]],
  [[40, 174], [55, 185]],
  [[63, 137], [85, 150], [101, 143]],
  [[85, 150], [85, 176], [71, 185]],
  [[85, 176], [99, 186], [90, 193]],
  [[117, 59], [137, 67], [156, 55]],
  [[137, 67], [137, 91], [121, 101]],
  [[137, 91], [153, 101], [153, 124], [134, 136], [115, 126]],
  [[134, 136], [134, 159], [154, 170]],
  [[134, 159], [117, 169], [117, 184], [131, 194]],
  [[117, 184], [105, 192]]
];

const eastUpperDesks = [
  [[366, 62], [388, 52], [411, 67], [430, 61]],
  [[411, 67], [411, 93], [389, 107], [366, 94], [366, 80]],
  [[389, 107], [389, 131], [370, 142], [369, 155]],
  [[389, 131], [413, 145], [416, 156]],
  [[437, 60], [451, 67], [465, 58]],
  [[451, 67], [451, 94], [473, 107], [487, 98], [487, 66]],
  [[473, 107], [473, 131], [451, 145], [441, 151]],
  [[473, 131], [487, 141], [487, 155]]
];

const westLowerDesks = [
  [[30, 433], [43, 441], [55, 434]],
  [[43, 441], [43, 464], [63, 477], [83, 465], [83, 442], [95, 433]],
  [[30, 472], [43, 464]], [[63, 477], [63, 496]], [[71, 434], [83, 442]],
  [[83, 465], [95, 474]],
  [[109, 440], [121, 448], [145, 434], [155, 440]],
  [[121, 448], [121, 472], [110, 479]],
  [[121, 472], [141, 485], [156, 476], [161, 466]],
  [[141, 485], [141, 504]]
];

const middleLowerDesks = [
  [[205, 458], [217, 469], [242, 483], [266, 469], [279, 458]],
  [[217, 469], [215, 453]], [[266, 469], [267, 452]],
  [[242, 483], [242, 510], [218, 524], [199, 512], [199, 496]],
  [[242, 510], [266, 524], [285, 512], [285, 497]],
  [[218, 524], [218, 550], [194, 564], [181, 555]],
  [[266, 524], [266, 550], [289, 564], [303, 556]],
  [[218, 550], [232, 559]], [[266, 550], [252, 559]],
  [[194, 564], [194, 580]], [[289, 564], [289, 580]]
];

const eastLowerDesks = [
  [[365, 479], [385, 489], [405, 476], [418, 482]],
  [[385, 489], [385, 514], [407, 528], [418, 520]],
  [[385, 514], [370, 526], [367, 543]],
  [[407, 528], [407, 551], [386, 565], [373, 558]],
  [[407, 551], [422, 560]], [[386, 565], [386, 581]],
  [[439, 480], [455, 490], [477, 476], [488, 466]],
  [[455, 490], [455, 515], [434, 528], [433, 541]],
  [[455, 515], [476, 528], [487, 520]],
  [[476, 528], [476, 554], [488, 565]],
  [[455, 577], [455, 560], [476, 554]], [[455, 560], [441, 553]]
];

function shiftRuns(paths, dx = 0, dy = 0, scaleX = 1, scaleY = 1) {
  return paths.map(path => path.map(([x, y]) => [x * scaleX + dx, y * scaleY + dy]));
}

function worktops(parts, paths) {
  parts.runs("desk", paths, 10.5, { originalWorktop: true });
}

function roundTableLayout(parts, x, y, diameter, chairs) {
  parts.dot("table", x, y, diameter, { shape: "oval" });
  for (let i = 0; i < chairs; i++) {
    const angle = i * 2 * Math.PI / chairs;
    const reach = diameter / 2 + 4;
    parts.dot("chair", x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, 4.7,
      { rotation: angle * 180 / Math.PI });
  }
}

function meetingLayout(parts, x, y, w, h, count = 3) {
  parts.box("table", x, y, w, h);
  for (let i = 1; i <= count; i++) {
    if (w >= h) {
      const seatX = x + w * (i - .5) / count;
      for (const seatY of [y - 3, y + h + 3]) parts.dot("chair", seatX, seatY, 4.4);
    } else {
      const seatY = y + h * (i - .5) / count;
      for (const seatX of [x - 3, x + w + 3]) parts.dot("chair", seatX, seatY, 4.4);
    }
  }
}

function focusBooth(parts, x, y) {
  parts.room("booth", x, y, 27, 32);
  parts.box("sofa", x + 4, y + 5, 19, 6);
  parts.box("table", x + 7, y + 14, 10, 11);
  parts.dot("chair", x + 20, y + 23, 5);
}

function floorOutline(parts, step, cut = false) {
  // The sheet stays square even when the actual lower wall is outside the reference.
  const north = [[13, 13], [step, 13], [step, 28], [step + 26, 28], [step + 26, 13], [607, 13]];
  const south = cut ? [] : [[607, 606], [530, 606], [530, 593], [502, 593], [502, 606], [13, 606]];
  parts.runs("wall", [north, south, [[13, 13], [13, cut ? 538 : 606]], [[607, 13], [607, cut ? 538 : 606]]], 2.1);
}

function eastWing(parts, edge, cut = false) {
  const w = 606 - edge;
  const core = (x, y, width, height, extra) => parts.room("service", x, y, width, height, extra);
  const room = (y, h, label = "") => core(edge, y, w, h, { label });
  const segment = (y, h) => core(edge, y, w, h, { light: true });
  core(edge + 23, 16, w - 25, 48);
  parts.box("stairs", edge + 30, 21, w - 39, 29);
  core(edge, 68, w, 65, { label: "공조실" });
  room(137, 43);
  for (let i = 0; i < 4; i++) {
    const x = edge + 7 + i * (w - 12) / 4;
    core(x, 142, (w - 12) / 4 - 2, 28, { light: true, label: i === 2 ? "화장실" : "" });
  }
  room(186, 76);
  core(edge + 5, 192, w * .36, 31, { light: true });
  core(edge + 5, 228, w * .37, 28, { light: true });
  core(edge + w * .46, 192, w * .49, 63, { light: true });
  for (const y of [269, 337]) {
    segment(y - 3, 35);
    for (let i = 0; i < 3; i++) {
      parts.box("elevator", edge + 6 + i * w / 3, y + 2, w / 3 - 10, 25);
    }
  }
  parts.room("hall", edge, 304, w, 28, { light: true, label: "엘리베이터 홀" });
  room(376, 58);
  core(edge + 5, 380, w * .36, 48, { light: true });
  for (let i = 0; i < 3; i++) {
    core(edge + w * .45, 380 + i * 16, w * .48, 14, { light: true });
  }
  room(444, 48);
  parts.box("elevator", edge + w * .48, 451, w * .34, 29);
  segment(496, cut ? 31 : 26);
  if (!cut) room(527, 71, "공조실");
}

function southStairs(parts, x = 16, y = 519, w = 120) {
  parts.room("service", x, y, w, 606 - y);
  parts.room("service", x + 18, y + 8, w - 26, 51, { light: true });
  parts.box("stairs", x + 25, y + 16, w - 41, 32, { label: "계단" });
  parts.runs("wall", [[[x + 43, y + 60], [x + 43, 606]]], 1.15, { light: true });
}

function northwestLounge(parts) {
  parts.room("common", 15, 15, 66, 47, { light: true });
  parts.box("sofa", 44, 36, 29, 9);
  parts.box("cabinet", 54, 22, 20, 8);
  roundTableLayout(parts, 33, 40, 8, 3);
}

function suite(parts, x, y, width, height, variant = "u") {
  parts.room("common", x, y, width, height, { light: true });
  const split = y + height * .53;
  const size = width / 3;
  for (let i = 0; i < 3; i++) {
    parts.room("meeting", x + i * size + 2, split + 2, size - 4, height * .47 - 4, { light: true });
    meetingLayout(parts, x + i * size + size * .31, split + 11, size * .38, Math.max(8, height * .47 - 23), 2);
  }
  if (variant === "u") {
    parts.box("table", x + width * .14, y + 8, width * .38, height * .36, { shape: "south" });
    for (const [dx, dy] of [[.12, .15], [.12, .29], [.22, .07], [.36, .07], [.51, .15], [.54, .29]]) {
      parts.dot("chair", x + width * dx, y + height * dy, 4.5);
    }
    meetingLayout(parts, x + width * .7, y + 10, width * .15, height * .33, 3);
  } else {
    for (let i = 0; i < 3; i++) meetingLayout(parts, x + i * size + size * .29, y + 9, size * .42, height * .31, 2);
  }
}

function pillars(parts, points) {
  for (const [x, y] of points) parts.dot("pillar", x, y, 9.3);
}

function lowerCommons(parts, y = 430) {
  parts.box("sofa", 219, y, 96, 8);
  meetingLayout(parts, 258, y - 2, 28, 10, 4);
  for (const x of [190, 337]) roundTableLayout(parts, x, y + 4, 6, 3);
}

function secondFloor(parts) {
  northwestLounge(parts);
  parts.box("opening", 181, 66, 161, 345, { shape: "south", label: "중앙 오픈 공간", labelOffset: .29 });
  parts.add(floorPart("stairs", 261, 210, 157, 18, { rotation: 90 }));
  worktops(parts, westUpperDesks);
  worktops(parts, shiftRuns(eastUpperDesks, 10, -20));
  worktops(parts, [
    [[28, 267], [41, 279], [68, 295], [97, 280], [109, 269]],
    [[68, 295], [68, 323], [93, 338], [113, 325], [128, 333]],
    [[68, 323], [43, 337], [29, 329]], [[43, 337], [43, 357], [29, 367]],
    [[93, 338], [93, 359], [78, 370]], [[93, 359], [111, 372], [129, 366]]
  ]);
  focusBooth(parts, 88, 212);
  focusBooth(parts, 88, 391);
  for (const y of [225, 412]) {
    for (const x of [47, 156]) roundTableLayout(parts, x, y, 8, 3);
    parts.box("cabinet", 59, y - 5, 20, 10);
  }
  suite(parts, 378, 173, 88, 100);
  suite(parts, 381, 332, 86, 105, "rect");
  worktops(parts, shiftRuns(westLowerDesks, 1, 5));
  worktops(parts, [
    [[218, 483], [242, 493], [263, 505], [288, 491], [306, 480]],
    [[242, 493], [242, 518], [225, 532]], [[288, 491], [288, 517], [306, 531]],
    [[242, 518], [255, 528]], [[288, 517], [275, 530]],
    [[373, 503], [398, 494], [414, 503], [414, 523], [400, 535]],
    [[448, 500], [467, 493], [483, 502], [483, 526]], [[467, 493], [467, 519], [454, 532]]
  ]);
  parts.line("wall", [12, 537], [111, 537], 1.7);
  lowerCommons(parts, 442);
  pillars(parts, [[29, 31], [178, 28], [350, 29], [178, 210], [348, 210], [26, 211],
    [26, 419], [177, 423], [347, 423], [492, 211], [492, 428]]);
}

function thirdFloor(parts) {
  northwestLounge(parts);
  parts.box("opening", 177, 212, 166, 196, { shape: "oval" });
  parts.box("stairs", 215, 319, 86, 8, { rotation: 90 });
  parts.box("stairs", 227, 319, 86, 8, { rotation: 90 });
  parts.box("opening", 20, 218, 62, 185);
  worktops(parts, shiftRuns(westUpperDesks, 3, -2));
  worktops(parts, [
    [[205, 44], [227, 50], [246, 66], [246, 93], [223, 106], [213, 99]],
    [[246, 93], [268, 105], [290, 92], [290, 65], [313, 49], [327, 55]],
    [[290, 92], [314, 108], [319, 137], [299, 150], [283, 141]],
    [[268, 105], [268, 130], [244, 145], [222, 133], [218, 145]],
    [[244, 145], [244, 166], [258, 166], [281, 151]],
    [[319, 137], [330, 148]], [[347, 58], [370, 44], [389, 54]],
    [[370, 44], [370, 72], [354, 81]], [[370, 72], [380, 92], [369, 110], [354, 120]],
    [[369, 110], [381, 130], [371, 155], [353, 147]]
  ]);
  focusBooth(parts, 171, 100);
  focusBooth(parts, 318, 102);
  suite(parts, 405, 16, 58, 119, "rect");
  suite(parts, 375, 166, 90, 120);
  suite(parts, 375, 329, 90, 122, "rect");
  for (const y of [276, 349]) roundTableLayout(parts, 121, y, 26, 6);
  for (const y of [267, 326, 374]) parts.box("cabinet", 150, y, 8, 27);
  parts.room("auditorium", 170, 450, 180, 143, { shape: "south" });
  parts.box("table", 222, 459, 76, 36, { shape: "south", label: "대강당" });
  for (let row = 0; row < 9; row++) {
    const radius = 41 + row * 8.2;
    const seats = 9 + row;
    for (let i = 0; i < seats; i++) {
      const angle = .51 + Math.PI * .68 * (i + .5) / seats;
      parts.dot("chair", 260 + Math.cos(angle) * radius * .8, 489 + Math.sin(angle) * radius * .87,
        3.5, { rotation: angle * 180 / Math.PI - 90 });
    }
  }
  parts.room("common", 375, 454, 103, 151, { light: true });
  for (let y = 472; y < 592; y += 22) meetingLayout(parts, 394, y, 56, 6, 7);
  parts.room("common", 15, 453, 100, 50, { light: true });
  for (const x of [22, 54, 86]) meetingLayout(parts, x, 464, 18, 31, 2);
  southStairs(parts, 15, 504, 115);
  lowerCommons(parts, 179);
  pillars(parts, [[28, 27], [175, 26], [346, 25], [25, 204], [173, 209], [346, 209],
    [25, 416], [173, 419], [346, 420], [348, 591], [494, 207], [491, 415]]);
}

function fifthFloor(parts) {
  parts.box("opening", 180, 15, 158, 45);
  parts.box("opening", 181, 99, 156, 306, { shape: "south", label: "중앙 오픈 공간" });
  parts.box("opening", 20, 213, 124, 189);
  worktops(parts, [
    [[27, 46], [51, 55], [79, 42], [84, 31]],
    [[51, 55], [51, 80], [29, 96], [29, 119], [51, 134], [72, 121], [77, 137], [65, 151]],
    [[126, 38], [148, 50], [166, 40]], [[148, 50], [148, 77], [128, 92]],
    [[148, 77], [166, 92], [166, 119], [144, 132], [128, 120], [128, 105]],
    [[144, 132], [144, 148], [127, 154]],
    [[360, 41], [379, 50], [396, 42]], [[379, 50], [379, 76], [359, 91], [357, 117]],
    [[357, 117], [380, 133], [398, 123]], [[380, 133], [380, 153]],
    [[440, 46], [460, 57], [485, 42]], [[460, 57], [460, 82], [480, 95], [480, 119]],
    [[480, 119], [458, 132], [447, 123]], [[458, 132], [483, 150]],
    [[34, 232], [35, 249], [56, 263], [76, 250], [79, 234]],
    [[56, 263], [56, 278], [38, 291]], [[56, 278], [71, 288]],
    [[34, 313], [35, 330], [56, 344], [76, 331], [77, 312]], [[56, 344], [41, 362]],
    [[37, 426], [37, 445], [59, 462], [82, 449], [82, 427]],
    [[59, 462], [59, 488], [41, 501]], [[59, 488], [79, 499]],
    [[112, 428], [115, 449], [136, 462], [160, 449], [160, 430]],
    [[136, 462], [136, 484], [115, 500]], [[136, 484], [157, 500]],
    [[186, 432], [187, 451], [209, 464], [226, 451], [225, 431]],
    [[209, 464], [208, 489], [226, 502]],
    [[268, 468], [268, 482], [288, 496], [315, 478], [315, 469]],
    [[288, 496], [288, 521], [306, 535], [305, 557], [282, 574], [269, 567]],
    [[328, 471], [345, 484], [369, 470], [386, 480]], [[345, 484], [345, 511], [369, 527], [388, 514]],
    [[369, 527], [369, 553], [348, 569], [335, 560]], [[369, 553], [390, 568]],
    [[445, 472], [454, 485], [475, 471]], [[454, 485], [454, 511], [478, 526], [482, 546]],
    [[478, 526], [458, 546], [457, 566], [441, 577]]
  ]);
  focusBooth(parts, 87, 103);
  focusBooth(parts, 408, 102);
  focusBooth(parts, 405, 487);
  for (const y of [175, 204]) {
    meetingLayout(parts, 37, y, 53, 8, 5);
    meetingLayout(parts, 104, y, 52, 8, 5);
  }
  meetingLayout(parts, 48, 387, 81, 10, 6);
  suite(parts, 402, 169, 60, 130);
  suite(parts, 402, 329, 63, 124, "rect");
  southStairs(parts, 16, 519, 115);
  parts.box("room", 137, 520, 45, 83, { light: true });
  parts.room("meeting", 185, 520, 68, 84);
  meetingLayout(parts, 203, 548, 26, 39, 4);
  pillars(parts, [[24, 29], [175, 26], [346, 26], [25, 204], [172, 206], [347, 206],
    [25, 418], [174, 418], [346, 417], [350, 591], [490, 417]]);
}

function upperLounge(parts, floor) {
  if (floor === 6) {
    worktops(parts, [
      [[26, 50], [43, 45], [64, 57], [75, 51]], [[64, 57], [64, 82], [43, 96], [28, 89]],
      [[43, 96], [43, 119], [66, 134], [88, 120], [88, 92]],
      [[43, 119], [25, 134], [25, 160], [43, 175], [42, 188]],
      [[66, 134], [66, 158], [83, 174], [84, 185]], [[43, 175], [53, 182]],
      [[102, 42], [119, 47], [133, 63], [133, 86], [111, 100], [98, 92]],
      [[133, 63], [152, 49], [165, 55], [165, 80], [152, 91]], [[152, 91], [177, 104]],
      [[133, 86], [153, 101], [153, 126], [173, 140], [173, 163], [161, 175]],
      [[153, 126], [131, 140], [113, 128]], [[131, 140], [131, 165], [110, 179]],
      [[131, 165], [146, 178]], [[100, 142], [114, 156], [114, 183]]
    ]);
    for (const x of [230, 291]) roundTableLayout(parts, x, 62, 28, 8);
    parts.box("stairs", 245, 134, 94, 17);
  } else if (floor === 7) {
    parts.box("opening", 14, 13, 326, 192);
    parts.box("stairs", 255, 132, 84, 19);
  } else {
    worktops(parts, [
      [[31, 56], [48, 45], [69, 50], [82, 63], [82, 89], [73, 99]],
      [[48, 45], [48, 74], [34, 85], [30, 101]],
      [[100, 64], [115, 48], [137, 44], [157, 56], [167, 78]],
      [[137, 44], [137, 71], [148, 87], [155, 101]], [[115, 48], [115, 76], [108, 94]],
      [[28, 143], [47, 132], [65, 143], [74, 138]], [[47, 132], [47, 158], [29, 170], [42, 182], [57, 195]],
      [[48, 159], [68, 172], [60, 193]],
      [[123, 141], [139, 133], [159, 145], [163, 165], [143, 181], [143, 195]],
      [[139, 133], [139, 158], [124, 172], [132, 192]]
    ]);
    focusBooth(parts, 80, 145);
    parts.box("opening", 183, 14, 154, 44);
    for (const [x, y] of [[226, 101], [251, 121], [277, 101], [245, 149], [305, 153]]) {
      roundTableLayout(parts, x, y, 11, 4);
    }
    parts.box("table", 230, 127, 53, 54, { shape: "south" });
  }
  if (floor !== 7) {
    for (const x of [191, 328]) {
      for (const y of [48, 84, 115, 173]) roundTableLayout(parts, x, y, 6, 4);
    }
    meetingLayout(parts, 222, 184, 89, 8, 6);
  }
}

function sixthToEighth(parts, floor) {
  upperLounge(parts, floor);
  parts.box("opening", 176, 216, 163, 189, { shape: "east", label: "중앙 오픈 공간" });
  parts.box("opening", 15, 214, 126, 191);
  if (floor === 7) parts.box("opening", 141, 216, 35, 189);
  worktops(parts, shiftRuns(eastUpperDesks, floor === 7 ? -3 : 0, floor === 8 ? 2 : 0));
  if (floor !== 7) focusBooth(parts, 407, 116);
  const centerX = floor === 7 ? 408 : 376;
  const centerW = floor === 7 ? 56 : 91;
  suite(parts, centerX, 169, centerW, 116);
  suite(parts, centerX, 327, centerW, 123, "rect");
  lowerCommons(parts, 429);
  worktops(parts, shiftRuns(westLowerDesks, floor === 7 ? -3 : 0, 0));
  southStairs(parts, 15, 514, floor === 7 ? 115 : 117);
  const narrower = floor === 7;
  worktops(parts, shiftRuns(middleLowerDesks, narrower ? 22 : -1, 11, narrower ? .91 : 1.13, 1));
  focusBooth(parts, 174, 481);
  focusBooth(parts, 316, 480);
  worktops(parts, shiftRuns(eastLowerDesks, floor === 6 ? 3 : 0, -1));
  pillars(parts, [[25, 26], [174, 25], [346, 27], [25, 203], [173, 207], [348, 207],
    [25, 415], [173, 416], [346, 416], [347, 591], [491, 213], [490, 415], [492, 590]]);
}

function ninthFloor(parts) {
  parts.box("opening", 180, 14, 161, 45);
  parts.box("opening", 179, 99, 161, 112);
  parts.box("opening", 179, 212, 161, 195, { shape: "oval", label: "중앙 오픈 공간" });
  parts.dot("stairs", 258, 134, 51, { shape: "spiral" });
  parts.room("meeting", 84, 14, 88, 38);
  meetingLayout(parts, 98, 29, 29, 9);
  parts.room("common", 84, 99, 76, 95, { shape: "oval" });
  parts.box("sofa", 91, 139, 62, 9, { rotation: 51 });
  for (const [x, y] of [[109, 116], [132, 164], [107, 170]]) roundTableLayout(parts, x, y, 10, 3);
  for (const [y, height] of [[81, 112], [198, 111], [310, 103]]) {
    parts.room("meeting", 14, y, 46, height);
    for (let yy = y + 9; yy < y + height - 10; yy += 26) meetingLayout(parts, 26, yy, 18, 9, 2);
  }
  for (const [y, height] of [[217, 56], [274, 38], [316, 96]]) {
    parts.room("meeting", 86, y, 73, height);
    meetingLayout(parts, 105, y + 15, 37, 12, 4);
  }
  parts.room("common", 354, 92, 62, 70);
  parts.room("common", 426, 92, 54, 70);
  parts.room("common", 358, 216, 107, 75);
  for (const [x, y] of [[366, 111], [393, 133], [439, 109], [453, 138], [374, 239], [419, 245]]) {
    roundTableLayout(parts, x, y, 11, 3);
  }
  meetingLayout(parts, 379, 186, 64, 13, 6);
  parts.box("room", 372, 309, 99, 125, { shape: "oval" });
  for (let i = 0; i < 13; i++) {
    const angle = (-1.4 + i * .43);
    const x = 419 + Math.cos(angle) * 38, y = 370 + Math.sin(angle) * 50;
    parts.add(floorPart("desk", x, y, 16, 9, { rotation: angle * 180 / Math.PI }));
    parts.dot("chair", 419 + Math.cos(angle) * 29, 370 + Math.sin(angle) * 38, 5);
  }
  lowerCommons(parts, 430);
  worktops(parts, [
    [[28, 442], [42, 451], [57, 438]], [[42, 451], [42, 474], [25, 491], [42, 507]],
    [[42, 474], [65, 492], [83, 479], [83, 448], [73, 441]],
    [[118, 450], [131, 459], [143, 445]], [[131, 459], [131, 487], [115, 503], [130, 509]],
    [[131, 487], [151, 498], [169, 485], [169, 455], [158, 449]]
  ]);
  worktops(parts, shiftRuns(middleLowerDesks, 24, 14, .96, 1));
  worktops(parts, shiftRuns(eastLowerDesks, 2, 3));
  focusBooth(parts, 323, 483);
  southStairs(parts, 16, 521, 131);
  parts.room("meeting", 150, 523, 56, 83);
  parts.box("table", 173, 540, 25, 43, { shape: "east" });
  for (const y of [544, 555, 568, 581]) parts.dot("chair", 196, y, 4.5);
  pillars(parts, [[29, 26], [175, 25], [348, 25], [25, 209], [175, 210], [347, 210],
    [25, 420], [175, 418], [347, 420], [347, 592], [493, 418]]);
}

function worktopGroupDistance(x, y, [left, top, right, bottom]) {
  return Math.max(0, left - x, x - right) ** 2 + Math.max(0, top - y, y - bottom) ** 2;
}

function unchangedWorktop(saved, original) {
  return saved?.kind === original.kind && Object.keys(saved).length === Object.keys(original).length &&
    Object.entries(original).every(([key, value]) => typeof value === "number" ?
      Math.abs(saved[key] - value) < 1e-6 : saved[key] === value);
}

function upgradeSavedWorktops(objects, groups) {
  const saved = new Map(objects.map(object => [object.id, object]));
  // If someone moved or removed a worktop, keep their version of that group.
  const updates = groups.filter(group => group.original.length &&
    group.original.every(object => unchangedWorktop(saved.get(object.id), object)) &&
    group.aligned.every(object => !saved.has(object.id)));
  if (!updates.length) return objects;
  for (const group of updates) {
    for (const object of group.original) saved.delete(object.id);
    for (const object of group.aligned) saved.set(object.id, object);
  }
  return [...saved.values()];
}

function alignedFloorFurniture(number, original, referenceSize) {
  const scale = boardSize / referenceSize;
  const groups = additionalWorktopRuns[number].map(({ bounds, paths }, index) => {
    const pieces = new FloorParts();
    const boardPaths = paths.map(path => path.map(([x, y]) => [x * scale, y * scale]));
    pieces.runs("desk", boardPaths, 9.8);
    const aligned = pieces.items.map((part, piece) => ({ ...part, id: `worktop-${index + 1}-${piece + 1}` }));
    return { bounds, original: [], aligned };
  });
  const furniture = [];
  for (const { originalWorktop, ...object } of original) {
    if (!originalWorktop) {
      furniture.push(object);
      continue;
    }
    const distance = group => worktopGroupDistance(object.x / scale, object.y / scale, group.bounds);
    const group = groups.reduce((closest, candidate) => distance(candidate) < distance(closest) ? candidate : closest);
    group.original.push(object);
  }
  return {
    objects: furniture.concat(groups.flatMap(group => group.aligned)),
    upgradeWorktops: objects => upgradeSavedWorktops(objects, groups)
  };
}

function additionalFloor(number, coordinates) {
  const edge = { 2: 505, 3: 505, 5: 496, 6: 503, 7: 496, 8: 500, 9: 502 }[number];
  const parts = new FloorParts();
  floorOutline(parts, edge - 3, number === "2");
  eastWing(parts, edge, number === "2");
  if (number === "2") secondFloor(parts);
  else if (number === "3") thirdFloor(parts);
  else if (number === "5") fifthFloor(parts);
  else if (number === "9") ninthFloor(parts);
  else sixthToEighth(parts, Number(number));

  const zones = [`${number}N`, `${number}S`];
  const referenceSize = 1240;
  const suggestZone = ({ y }) => zones[y < referenceSize / 2 ? 0 : 1];
  const plan = objectFloor({
    frame: { x: 0, y: 0, width: referenceSize, height: referenceSize },
    ...alignedFloorFurniture(number, parts.items, referenceSize), roomUses: parts.roomUses, suggestZone,
    coverageNote: number === "2" ? "원본 도면에서 남쪽 일부는 확인되지 않았습니다." : ""
  });
  const spots = coordinates.map(([x, y]) => ({ id: `${x}:${y}`, x, y, zone: suggestZone({ y }) }));
  return [number, { plan, spots, zones }];
}
