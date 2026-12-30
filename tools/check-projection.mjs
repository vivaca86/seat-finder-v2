// Read a local editor backup, regenerate in memory, report counts only.
// No application credentials, network access, writes or seat numbers in output.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { projectFloor } from "../seat-projection.mjs";

export function inspectBackup(backup) {
  if (backup?.format !== "seat-finder-v2-backup" || backup.version !== 1 ||
      !Array.isArray(backup.floors) || backup.floors.length !== 8) throw Error("invalid backup");
  const floors = new Set();
  const rows = [];
  for (const {floor,record,seatCount,sha256} of backup.floors) {
    if (typeof floor !== "string" || !/^[2-9]$/.test(floor) || floors.has(floor)) throw Error("invalid floor");
    floors.add(floor);
    if (record === null && seatCount === 0 && sha256 === null) {
      rows.push({floor,revision:0,seats:0,legacy:0,answers:0});
      continue;
    }
    if (!Number.isSafeInteger(record?.revision) || record.revision < 1 ||
        typeof record.layout !== "string" || createHash("sha256").update(record.layout).digest("hex") !== sha256) {
      throw Error("invalid backup record");
    }
    const layout = JSON.parse(record.layout);
    if (!Array.isArray(layout.seats) || layout.seats.length !== seatCount) throw Error("invalid seat count");
    let legacy = 0;
    for (const seat of layout.seats) {
      if (typeof seat?.id !== "string" || !seat.id.trim() ||
          ![floor + "N",floor + "S"].includes(seat.zone)) throw Error("invalid seat");
      if (SeatCodePolicy.classify(floor,seat) === "legacy") legacy++;
    }
    const docs = projectFloor(floor,record);
    const guide = docs.get("sites/seat-finder/guide/" + floor);
    if (guide.total !== seatCount || JSON.parse(guide.layout).seats.some(s => Object.hasOwn(s,"code"))) {
      throw Error("invalid guide");
    }
    for (const doc of docs.values()) {
      if (!doc.payload) continue;
      const result = JSON.parse(doc.payload);
      if (doc.payload.length > 8192 || (result.nearby?.length ?? 0) > 3) throw Error("invalid answer");
    }
    rows.push({floor,revision:record.revision,seats:seatCount,legacy,answers:docs.size - 1});
  }
  return rows.sort((a,b)=>Number(a.floor)-Number(b.floor));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw Error("usage");
    const rows = inspectBackup(JSON.parse(await readFile(process.argv[2],"utf8")));
    console.table(rows);
    console.log("메모리에서만 검증했습니다. legacy는 문자 번호 등 별도 확인할 좌석 수입니다.");
  } catch {
    console.error("검증 실패. 전체 층 백업 경로와 형식, 검증값, 좌석 수, 층·구역, 중복 번호를 확인하세요.");
    process.exitCode = 1;
  }
}
