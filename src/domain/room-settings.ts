import { db, type LifeDB, type RoomRecord } from "../storage/db";
import { changeRoomShape, RuleError } from "./actions";

export const defaultFloorNames = ["日常小屋", "自由工作室", "梦想阁楼"];

export function floorName(room: Pick<RoomRecord, "floorNames">, floor: number) {
  return room.floorNames?.[floor - 1] || defaultFloorNames[floor - 1] || `${floor} 层`;
}

export async function saveRoomSettings(input: {
  chapterId: string;
  expectedRevision: number;
  width: number;
  height: number;
  floors: number;
  floorNames: string[];
  database?: LifeDB;
}) {
  const database = input.database ?? db;
  const names = Array.from({ length: input.floors }, (_, index) =>
    (input.floorNames[index] || defaultFloorNames[index] || "").trim(),
  );
  if (names.some((name) => !name || name.length > 20))
    throw new RuleError("每层的名字请填写 1～20 个字。");
  return database.transaction("rw", database.meta, database.rooms, database.items, async () => {
    const room = await changeRoomShape({ ...input, database });
    const updated = { ...room, floorNames: names };
    await database.rooms.put(updated);
    return updated;
  });
}
