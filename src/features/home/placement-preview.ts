import { catalogById } from "../../config/catalog";
import type { ItemRecord, RoomRecord } from "../../storage/db";

/** Snap the centre of a dragged model to the same cells used by saved layouts. */
export function placementAtPoint(
  room: RoomRecord,
  items: ItemRecord[],
  itemId: string,
  floorLevel: number,
  worldX: number,
  worldZ: number,
) {
  const item = items.find((entry) => entry.id === itemId);
  const definition = item && catalogById.get(item.catalogId);
  if (!definition || definition.width === 0 || definition.height === 0)
    return { x: 0, y: 0, valid: false, reason: "这件物品不能摆放在地面上。" };
  const x = Math.round(worldX + room.width / 2 - definition.width / 2);
  const y = Math.round(worldZ + room.height / 2 - definition.height / 2);
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isInteger(floorLevel) ||
    floorLevel < 1 ||
    floorLevel > (room.floors ?? 1) ||
    x < 0 ||
    y < 0 ||
    x + definition.width > room.width ||
    y + definition.height > room.height
  )
    return {
      x,
      y,
      valid: false,
      reason: "再往房间里挪一点，家具要完整放在地板上。",
    };
  const collision = items.some((other) => {
    if (
      other.id === itemId ||
      other.state !== "placed" ||
      (other.floorLevel ?? 1) !== floorLevel
    )
      return false;
    const otherDefinition = catalogById.get(other.catalogId);
    return Boolean(
      otherDefinition &&
      x < (other.x ?? 0) + otherDefinition.width &&
      x + definition.width > (other.x ?? 0) &&
      y < (other.y ?? 0) + otherDefinition.height &&
      y + definition.height > (other.y ?? 0),
    );
  });
  return collision
    ? { x, y, valid: false, reason: "这里已经有家具了，挪到旁边试试。" }
    : { x, y, valid: true, reason: undefined };
}
