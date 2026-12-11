// Each item refers to a physical location in the December 11, 2026 audit.
// Registration codes can be corrected or transferred during review.
const seatReviewCatalog = (() => {
  const zone = "검수 당시 좌석번호는 2N인데 도면에서는 이 의자가 2S에 속했습니다. 현장의 N/S 표기를 확인해 주세요.";
  const island = "2S24~26 책상 세 개가 2S23·27이 있는 묶음에서 떨어져 있습니다. 현장에서도 이 위치와 배열인지 확인해 주세요.";
  const join15 = "6N15·16 책상의 연결 모서리가 6N14 쪽 묶음과 어긋나 보입니다. 실제 책상이 붙어 있는지 확인해 주세요.";
  const join62 = "6N62 책상과 6N61·63 쪽 책상 사이의 연결을 확인해 주세요.";
  const join98 = "8N98 책상이 주변 8N97·100 쪽 묶음과 살짝 떨어져 보입니다. 실제 간격을 확인해 주세요.";
  const swap6 = "책상 둘레를 따라 보니 6S9 → 6S11 → 6S10 → 6S12 순서입니다. 10번과 11번의 현장 표기를 확인해 주세요.";
  const swap9 = "9S49와 51 사이에 78번, 9S77과 79 사이에 50번이 있습니다. 두 책상의 현장 표기를 확인해 주세요.";
  function chair(code, reason, seatId, spotId, x, y, deskId = `workstation-${spotId}`, editKind = "seat") {
    const floor = code[0];
    return { id: `f${floor}-${code.slice(1).toLowerCase()}`, floor, code, reason, editKind, seatId, spotId, deskId, x, y };
  }
  return Object.freeze([
    chair("2N63", zone, "f966fa59-ea13-4837-8e5d-e793d1fe04f8",
      "manual-38d7ac1b-50d4-52ee-8136-e19353685dda", 208.655027, 712.01823),
    chair("2N64", zone, "179f6cb2-a55a-43f5-beba-521beb8cceaa",
      "manual-b57ea01d-6ccb-5e61-b23f-d40862bc7c1b", 185.519082, 712.124739),
    chair("2N65", zone, "cb7c7479-828b-448e-a325-457cf4c6860b",
      "manual-78a45ab1-462a-42d5-84da-eff2e06fc99e", 174.059584196975, 735.7409834950005, "manual-cd925b33-14f1-40e9-b388-d189ba4ec586"),
    chair("2N66", zone, "d4cfd7af-7a79-4ed5-9bdc-a365fee846bd",
      "manual-fd1be243-f517-4232-b7f8-23782248295a", 135.43715457644277, 762.225078949565, "manual-e80095ea-e03d-48f2-b17d-d2f1ac1b6b09"),
    chair("2N67", zone, "a44bb364-bfd4-4d70-8750-1cefc55483e2",
      "135:713", 135.194957, 709.613576),
    chair("2N68", zone, "b904a617-3b77-47ee-adff-790560414965",
      "148:686", 146.654455, 685.997371),
    chair("2N69", zone, "7903eeb8-2b8c-4ffe-948b-1f2e6248773f",
      "manual-24e18975-49a2-5702-893a-b3e0b05be1c0", 134.978008, 662.487675),
    chair("2N70", zone, "3f4820da-7583-489e-9a54-a4e53edd24cf",
      "manual-dff3a3fd-98e0-5b16-8fc9-9756421eab5b", 111.842063, 662.594184),
    chair("2N71", zone, "a27540cb-1dda-438e-9c08-606223f1b6b4",
      "manual-81814b64-1ab9-5b02-81fe-12d71ec55aaf", 100.382566, 686.210388),
    chair("2N72", zone, "605feab7-b152-4f8f-bac1-8025f5e07e8f",
      "manual-5f4e4b8d-d3a7-571e-9b86-6644b6a2ba2e", 61.76014, 712.694476),
    chair("2N73", zone, "ef33f522-8312-4694-86fe-47bef9d3d8b3",
      "61:663", 61.517938, 660.08302),
    chair("2N74", zone, "cc5349e7-b474-4bc1-8bf4-32a1ee9a688e",
      "74:635", 72.977436, 636.466816),
    chair("2N90", zone, "b356b4ae-e2be-4ed0-8ad7-e4a734dcd460",
      "manual-7ab052d7-2200-581d-961d-d92cd716a4ab", 173.600434, 636.003588),
    chair("2N91", zone, "9df9a4e2-d17f-47bf-bf22-52e8b1ed16b9",
      "manual-8f4d9b50-74cc-5241-b5b6-17f93e81d4fc", 185.27688, 659.513284),
    chair("2N92", zone, "79ab3ec8-7475-45e9-8cdf-766c71724129",
      "208:661", 208.412825, 659.406775),
    chair("2N93", zone, "b75189f8-e8e0-41eb-915a-46e6cdca324a",
      "manual-7b8f7580-231c-5066-8bcd-f1df62e930ce", 247.277453, 685.534143),
    chair("2N94", zone, "af19d223-c23c-468d-a495-21906f61fe86",
      "manual-39edd88d-1ce8-5414-b10c-46dc84af89dd", 258.953899, 709.043839),
    chair("2S24", island, "e2eb0de4-0ee6-48d3-8ba1-a51cf5133f8f",
      "manual-f4c1e146-808b-44ee-ae98-683f2dfb0232", 743.6912169101918, 1116.792010978867, "manual-faf26a09-0010-4fc1-9fad-14fa881cf060", "desk"),
    chair("2S25", island, "b5381017-9778-4fd6-af2c-2e5886fb240a",
      "manual-54920901-c470-44ca-9be9-fbdedb34557d", 702.8614289799269, 1121.8820200476455, "manual-b91b8171-151c-41ac-b1da-6cadc5c90ef2", "desk"),
    chair("2S26", island, "a70c6daa-2f3f-4579-8cba-5922a5ad4559",
      "manual-0dcd99da-7a03-4019-a046-f3ef9601afe5", 717.3998160287051, 1072.1982976958761, "manual-7e529758-7eb8-4fcd-9abc-94ee7ad73f6d", "desk"),
    { id: "f5-desk", floor: "5", code: "5S88·89 사이 책상", editKind: "desk",
      reason: "5S88·89 옆에 의자나 번호가 연결되지 않은 책상이 있습니다. 실제 좌석인지 보조 상판인지 확인해 주세요.",
      seatId: null, spotId: null, deskId: "manual-a6a38cd7-2b24-4e3c-999f-23fda4585b6d", x: 145.4874278331067, y: 856.9946764206928 },
    chair("6N15", join15, "59ad2a1a-8a20-47c4-afd6-d4052e5a9e82",
      "manual-b3d6be9e-b575-4087-9a67-e130c0f50808", 674.8205712854351, 280.01303838975684, "manual-00a81f80-d359-48c2-b49c-9f8d1526b446", "desk"),
    chair("6N16", join15, "e8a85ff4-0882-4458-a14c-6f54c028f915",
      "manual-5ae31ef8-904d-49d3-8efd-341ad3cfa1ce", 654.6977835642223, 297.4011765635188, "manual-6e7597f8-a7b7-4482-9854-22df49e1a902", "desk"),
    chair("6N62", join62, "3203255a-2ca7-4100-ad41-27877bee9390",
      "manual-ce8e72cc-7a5f-466f-9a55-86de636865e8", 382.44803758678466, 111.94211687489855, "manual-7bd4f823-1965-4756-aaab-d76ce54d69e9", "desk"),
    chair("6S10", swap6, "dea57c04-f415-4898-a4d7-6ca9f34704b3",
      "945:1037", 946.375482, 1033.830557),
    chair("6S11", swap6, "310752f7-6afd-4a71-8bfb-1fca1801ab7d",
      "945:1006", 945.75622, 1007.30239),
    chair("8N98", join98, "01fe9a08-abea-4fb3-b881-3671ec3cc27d",
      "manual-192ee36e-3f4b-423c-9728-10283552f5d6", 337.81828459759225, 161.84388620875558, "manual-0606371b-58a6-41f2-a746-f07518915de0", "desk"),
    chair("9S50", swap9, "e2d383de-57c2-4c43-8a58-fc441f912c55",
      "352:945", 352.974332, 944.604929),
    chair("9S78", swap9, "a22b0311-98a4-472c-b9c0-d959582e7111",
      "424:941", 422.040795, 940.768071),
  ].map(Object.freeze));
})();

function resolveSeatReview(issue, layout, plan) {
  const parts = layout.objects ?? plan.objects;
  const desk = parts.find(part => part.kind === "desk" && part.id === issue.deskId) ??
    (issue.spotId && parts.find(part => part.kind === "desk" && part.spotId === issue.spotId)) ?? null;
  function findSpot(id) {
    if (!id) return null;
    const custom = layout.customSpots.find(point => point.id === id);
    if (custom || layout.removedSpotIds.includes(id)) return custom ?? null;
    return floors.get(issue.floor)?.spots.find(point => point.id === id) ?? null;
  }
  const spot = findSpot(issue.spotId) ?? findSpot(desk?.spotId);
  const spotId = spot?.id ?? desk?.spotId ?? issue.spotId;
  const anchor = spot ?? issue;
  // Older registrations may lack a spot ID. Match their audited UUID only
  // while they still occupy this chair, even if the old code is reused elsewhere.
  const seat = (spotId && layout.seats.find(item => item.spotId === spotId)) ||
    layout.seats.find(item => item.id === issue.seatId && !item.spotId &&
      Math.hypot(item.x - anchor.x, item.y - anchor.y) < 0.001) || null;
  const point = (issue.seatId && (spot ?? seat)) || (desk && plan.fromBoard(desk)) || issue;
  return { x: point.x, y: point.y, label: seat?.code ?? issue.code, seat, spot, desk };
}
