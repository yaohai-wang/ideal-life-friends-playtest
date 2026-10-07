import { describe, expect, it } from "vitest";
import { canStandAt, movePlayer, safePlayerPosition, stairAt, stairLandings, walkingObstacles } from "../src/room/player-movement";
import type { ItemRecord, RoomRecord } from "../src/storage/db";
const room: RoomRecord = { id: "room", datasetId: "dataset", chapterId: "chapter", width: 12, height: 10, floors: 3, revision: 0, updatedAt: "2026-10-07" };
const bed: ItemRecord = { id: "bed", datasetId: "dataset", chapterId: "chapter", catalogId: "bed", state: "placed", floorLevel: 2, x: 6, y: 5, purchaseOperationId: "purchase", acquiredAt: "2026-10-07" };

describe("房间人物行走", () => {
  it("贴墙停止，长位移不会穿过家具", () => {
    const obstacles = [{ x: 1, z: 0, width: 1, depth: 2 }];
    const moved = movePlayer(room, obstacles, { x: -2, z: 0 }, 7, 0);
    expect(moved.x).toBeLessThan(.3);
    expect(canStandAt(room, obstacles, moved)).toBe(true);
    const edge = movePlayer(room, [], { x: 0, z: 0 }, 20, 0);
    expect(edge.x).toBeGreaterThan(5.6);
    expect(edge.x).toBeLessThanOrEqual(5.77);
  });
  it("只碰撞当前楼层的家具，地毯可以走过", () => {
    expect(walkingObstacles(room, [bed], 3)).toHaveLength(0);
    expect(walkingObstacles(room, [bed], 2)).toHaveLength(1);
    expect(walkingObstacles(room, [{ ...bed, catalogId: "rug" }], 2)).toHaveLength(0);
    expect(canStandAt(room, walkingObstacles(room, [bed], 2), { x: 1, z: 1 })).toBe(false);
  });
  it("站立点被新家具占据时找到附近空位", () => {
    const obstacles = walkingObstacles(room, [bed], 2);
    const found = safePlayerPosition(room, obstacles, { x: 1, z: 1 });
    expect(canStandAt(room, obstacles, found)).toBe(true);
    expect(Math.hypot(found.x - 1, found.z - 1)).toBeLessThan(2);
  });
  it("只进入已开启的楼层，并区分上楼与下楼入口", () => {
    const stairs = stairLandings(room);
    expect(stairAt(room, 1, stairs.up)).toBe("up");
    expect(stairAt(room, 2, stairs.down)).toBe("down");
    expect(stairAt(room, 3, stairs.up)).toBeNull();
    expect(stairAt(room, 1, stairs.down)).toBeNull();
    expect(stairAt({ ...room, floors: 1 }, 1, stairs.up)).toBeNull();
  });
});
