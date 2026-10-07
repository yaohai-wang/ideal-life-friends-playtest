import { catalogById } from "../config/catalog";
import type { ItemRecord, RoomRecord } from "../storage/db";

export interface Position { x: number; z: number }
export interface Obstacle { x: number; z: number; width: number; depth: number }
export const PLAYER_RADIUS = 0.23;
export const WALK_SPEED = 2.8;

export function stairLandings(room: Pick<RoomRecord, "width" | "height">) {
  return {
    up: { x: room.width / 2 - 0.86, z: -room.height / 2 + 2.18 },
    down: { x: room.width / 2 - 2.45, z: -room.height / 2 + 2.18 },
  };
}

export function walkingObstacles(room: RoomRecord, items: ItemRecord[], floor: number): Obstacle[] {
  const obstacles: Obstacle[] = [];
  if (floor === 1) {
    obstacles.push(
      { x: -room.width * .27, z: room.height * .12, width: 2.3, depth: 1.25 },
      { x: -room.width * .27, z: room.height * .12 + 1.05, width: .8, depth: .8 },
      { x: -room.width * .31, z: -room.height * .34, width: 1.6, depth: .8 },
      { x: room.width * .34, z: room.height * .33, width: 1.55, depth: 1.13 },
      { x: -room.width * .32, z: room.height * .36, width: 1.12, depth: .77 },
      { x: room.width * .36, z: -room.height * .15, width: .7, depth: .7 },
    );
  }
  for (const item of items) {
    if (item.state !== "placed" || (item.floorLevel ?? 1) !== floor) continue;
    const def = catalogById.get(item.catalogId);
    if (item.catalogId === 'rug' || def?.model === 'rug' || def?.model === 'roundrug') continue;
    if (!def || !def.width || !def.height) continue;
    obstacles.push({ x: (item.x ?? 0) + def.width / 2 - room.width / 2, z: (item.y ?? 0) + def.height / 2 - room.height / 2, width: def.width * .9, depth: def.height * .9 });
  }
  return obstacles;
}

export function canStandAt(room: Pick<RoomRecord, "width" | "height">, obstacles: Obstacle[], point: Position) {
  const radius = PLAYER_RADIUS;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z) ||
    Math.abs(point.x) > room.width / 2 - radius || Math.abs(point.z) > room.height / 2 - radius) return false;
  return !obstacles.some((obstacle) =>
    Math.abs(point.x - obstacle.x) < obstacle.width / 2 + radius &&
    Math.abs(point.z - obstacle.z) < obstacle.depth / 2 + radius);
}

/** Small axis steps prevent tunnelling and let the player slide along furniture. */
export function movePlayer(room: Pick<RoomRecord, "width" | "height">, obstacles: Obstacle[], from: Position, dx: number, dz: number): Position {
  const result = { ...from };
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / .08));
  for (let i = 0; i < steps; i++) {
    const nextX = { x: result.x + dx / steps, z: result.z };
    if (canStandAt(room, obstacles, nextX)) result.x = nextX.x;
    const nextZ = { x: result.x, z: result.z + dz / steps };
    if (canStandAt(room, obstacles, nextZ)) result.z = nextZ.z;
  }
  return result;
}

export function safePlayerPosition(room: Pick<RoomRecord, "width" | "height">, obstacles: Obstacle[], preferred: Position): Position {
  if (canStandAt(room, obstacles, preferred)) return preferred;
  for (let radius = .4; radius < Math.max(room.width, room.height) * 1.5; radius += .4)
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 12) {
      const candidate = { x: preferred.x + Math.cos(angle) * radius, z: preferred.z + Math.sin(angle) * radius };
      if (canStandAt(room, obstacles, candidate)) return candidate;
    }
  return { x: 0, z: 0 };
}

export function stairAt(room: RoomRecord, floor: number, point: Position): "up" | "down" | null {
  const stairs = stairLandings(room);
  const near = (position: Position) => Math.abs(point.x - position.x) < .5 && Math.abs(point.z - position.z) < .42;
  if (floor < (room.floors ?? 1) && near(stairs.up)) return "up";
  if (floor > 1 && near(stairs.down)) return "down";
  return null;
}
