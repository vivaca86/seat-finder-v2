// Synthetic numbers and positions for the editor-only review panel.
export const reviewFixture = [
  ...["N901", "N902", "N903", "S904", "S905"].map((number, index) => ({
    id: "f6-" + number.toLowerCase(), floor: "6", code: "6" + number, editKind: "seat",
    reason: "가상 의자 위치 확인", seatId: "seat-" + index, spotId: "spot-" + index,
    deskId: "desk-" + index, x: 10 + index * 3, y: 20 + index * 4
  })),
  { id: "f8-desk", floor: "8", code: "가상 책상", editKind: "desk", reason: "가상 책상 위치 확인",
    seatId: null, spotId: null, deskId: "spare-desk", x: 2, y: 9 }
];
