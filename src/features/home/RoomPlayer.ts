import * as THREE from "three";
import { movePlayer, safePlayerPosition, stairAt, stairLandings, walkingObstacles, WALK_SPEED, type Position } from "../../room/player-movement";
import type { ItemRecord, RoomRecord } from "../../storage/db";

export type WalkDirection = "up" | "down" | "left" | "right";
export interface PlayerContext {
  room: RoomRecord;
  items: ItemRecord[];
  activeFloor: number;
  movementEnabled: boolean;
  onFloorChange: (floor: number) => void;
}

export function createRoomPlayer(input: {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  getContext: () => PlayerContext;
  getSigns: () => { up: HTMLElement | null; down: HTMLElement | null };
  onTransition: (floor: number | null) => void;
}) {
  const { scene, camera, host, canvas, getContext } = input;
  const person = new THREE.Group();
  scene.add(person);
  const body = new THREE.Group();
  person.add(body);
  const cube = (parent: THREE.Group, size: number[], pos: number[], color: string) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size as [number, number, number]), new THREE.MeshStandardMaterial({ color, roughness: .88 }));
    mesh.position.set(...pos as [number, number, number]); mesh.castShadow = true; parent.add(mesh); return mesh;
  };
  cube(body, [.42, .57, .28], [0, .79, 0], "#588b40");
  cube(body, [.36, .38, .33], [0, 1.25, 0], "#edc6a3");
  cube(body, [.4, .16, .37], [0, 1.48, 0], "#664e39");
  cube(body, [.41, .13, .08], [0, 1.37, -.16], "#664e39");
  const legs: THREE.Group[] = [], arms: THREE.Group[] = [];
  for (const x of [-.12, .12]) {
    const leg = new THREE.Group(); leg.position.set(x, .53, 0); body.add(leg); legs.push(leg);
    cube(leg, [.15, .45, .19], [0, -.23, 0], "#4c7091");
    cube(leg, [.2, .1, .29], [0, -.43, .03], "#76604a");
    const arm = new THREE.Group(); arm.position.set(x * 2.45, .99, 0); body.add(arm); arms.push(arm);
    cube(arm, [.12, .44, .17], [0, -.21, 0], "#d6b18e");
  }
  for (const x of [-.085, .085]) cube(body, [.034, .04, .018], [x, 1.28, .173], "#6a5142");
  const ring = new THREE.Mesh(new THREE.RingGeometry(.3, .35, 32), new THREE.MeshBasicMaterial({ color: "#fff0aa", transparent: true, opacity: .72, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = .115; person.add(ring);
  const directions = new Set<WalkDirection>();
  const keyDirections: Record<string, WalkDirection> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  const positions = new Map<number, Position>();
  let currentFloor = getContext().activeFloor;
  let position: Position = { x: .1, z: .8 };
  let previousItems: ItemRecord[] | undefined;
  let obstacles = walkingObstacles(getContext().room, getContext().items, currentFloor);
  let previousFloorCount = getContext().room.floors;
  let stairArmed = true;
  let walkPhase = 0;
  let wasWalking = false;
  let transition: { target: number; elapsed: number; from: Position; stair: "up" | "down"; switched: boolean } | null = null;
  const enabled = () => getContext().movementEnabled && !host.closest("[inert]") && !document.hidden;
  const stop = () => { directions.clear(); };
  const press = (direction: WalkDirection, active: boolean) => {
    if (!active) { directions.delete(direction); return; }
    if (enabled() && !transition) directions.add(direction);
  };
  const keyDown = (event: KeyboardEvent) => {
    const direction = keyDirections[event.key];
    if (!direction || !enabled() || event.altKey || event.ctrlKey || event.metaKey ||
      (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true], [role=textbox]"))) return;
    event.preventDefault();
    if (!event.repeat) press(direction, true);
  };
  const keyUp = (event: KeyboardEvent) => { const direction = keyDirections[event.key]; if (direction) directions.delete(direction); };
  const blur = () => stop();
  window.addEventListener("keydown", keyDown);
  window.addEventListener("keyup", keyUp);
  window.addEventListener("blur", blur);
  document.addEventListener("visibilitychange", blur);

  function update(delta: number) {
    const context = getContext();
    let changed = false;
    if (context.items !== previousItems || context.activeFloor !== currentFloor || context.room.floors !== previousFloorCount) {
      obstacles = walkingObstacles(context.room, context.items, context.activeFloor);
      if (context.activeFloor !== currentFloor) {
        positions.set(currentFloor, position);
        currentFloor = context.activeFloor;
        const landing = stairLandings(context.room)[transition?.stair === "up" ? "down" : "up"];
        position = transition ? { x: landing.x, z: landing.z + .95 } : positions.get(currentFloor) ?? { x: .1, z: .8 };
        if (!transition) stop();
        stairArmed = false;
      }
      position = safePlayerPosition(context.room, obstacles, position);
      previousItems = context.items;
      previousFloorCount = context.room.floors;
      changed = true;
    }
    let walking = false;
    if (!enabled()) stop();
    if (transition) {
      if (!enabled()) {
        transition = null; input.onTransition(null); person.position.y = 0; stop();
      } else {
        transition.elapsed += delta;
        if (!transition.switched) {
          const p = Math.min(1, transition.elapsed / .42);
          person.position.set(transition.from.x, Math.sin(p * Math.PI / 2) * .6, transition.from.z - p * .5);
          person.rotation.y = Math.PI;
          if (p === 1) { transition.switched = true; context.onFloorChange(transition.target); }
        } else {
          person.position.set(position.x, 0, position.z);
        }
        if (transition.elapsed >= .85) { transition = null; input.onTransition(null); }
        changed = true;
      }
    } else if (directions.size && enabled()) {
      const forward = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
      const right = new THREE.Vector3(-forward.z, 0, forward.x);
      const movement = forward.multiplyScalar(Number(directions.has("up")) - Number(directions.has("down")))
        .add(right.multiplyScalar(Number(directions.has("right")) - Number(directions.has("left"))));
      if (movement.lengthSq()) {
        movement.normalize().multiplyScalar(WALK_SPEED * Math.min(delta, .05));
        const next = movePlayer(context.room, obstacles, position, movement.x, movement.z);
        walking = Math.hypot(next.x - position.x, next.z - position.z) > .0001;
        position = next;
        person.rotation.y = Math.atan2(movement.x, movement.z);
      }
      const stair = stairAt(context.room, currentFloor, position);
      if (!stair) stairArmed = true;
      if (walking && stairArmed && stair) {
        const target = currentFloor + (stair === "up" ? 1 : -1);
        transition = { target, elapsed: 0, from: { ...position }, stair, switched: false };
        stairArmed = false; stop(); input.onTransition(target);
      }
      changed = true;
    }
    if (!transition) person.position.set(position.x, 0, position.z);
    if (walking || wasWalking || transition) {
      walkPhase += delta * 10;
      const amount = walking || transition ? Math.sin(walkPhase) * .5 : 0;
      legs[0].rotation.x = amount; legs[1].rotation.x = -amount;
      arms[0].rotation.x = -amount * .65; arms[1].rotation.x = amount * .65;
      body.position.y = walking ? Math.abs(Math.sin(walkPhase)) * .035 : 0;
      changed = true;
    }
    wasWalking = walking;
    host.dataset.playerX = position.x.toFixed(3);
    host.dataset.playerZ = position.z.toFixed(3);
    host.dataset.playerWalking = String(walking);
    const signs = input.getSigns();
    const landings = stairLandings(context.room);
    const bounds = host.getBoundingClientRect();
    for (const direction of ["up", "down"] as const) {
      const sign = signs[direction];
      if (!sign) continue;
      const landing = landings[direction];
      const projected = new THREE.Vector3(landing.x, direction === "up" ? 1.9 : 1.0, landing.z - .55).project(camera);
      sign.style.left = `${Math.max(48, Math.min(bounds.width - 48, (projected.x + 1) / 2 * bounds.width))}px`;
      sign.style.top = `${Math.max(30, (1 - projected.y) / 2 * bounds.height)}px`;
      sign.style.visibility = enabled() && !transition && Math.abs(projected.x) < .98 && Math.abs(projected.y) < .95 ? "visible" : "hidden";
    }
    return changed;
  }
  return {
    group: person, update, stop, press,
    dispose() {
      stop();
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", blur);
      // The room owns and disposes the player's Three.js geometry and materials.
    },
  };
}
