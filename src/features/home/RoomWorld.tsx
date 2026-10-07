import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { catalogById } from "../../config/catalog";
import type { ItemRecord, RoomRecord } from "../../storage/db";
import { createCottageTexture } from "./RoomTextures";
import { createFurnitureModel as furniture } from "./FurnitureModels";
import { placementAtPoint } from "./placement-preview";
import { createRoomPlayer, type WalkDirection } from "./RoomPlayer";
import { ControlIcon } from "../../components/ControlIcon";

export type Station =
  "vision" | "journal" | "shop" | "archive" | "future" | "gallery" | "wallet";
export interface RoomControls {
  reset: () => void;
  zoom: (direction: number) => void;
  capture: () => Promise<Blob>;
  previewPlacement: (
    itemId: string,
    clientX: number,
    clientY: number,
  ) => {
    inside: boolean;
    valid: boolean;
    reason?: string;
  };
  finishPlacement: (commit: boolean) => void;
  walk: (direction: WalkDirection, active: boolean) => void;
}
const stationInfo: {
  id: Station;
  title: string;
  subtitle: string;
  icon: string;
}[] = [
  { id: "vision", title: "愿景板", subtitle: "未来 1–2 年", icon: "✦" },
  { id: "journal", title: "今日手记", subtitle: "把今天告诉 AI", icon: "✎" },
  { id: "shop", title: "家具商店", subtitle: "让家一点点长大", icon: "▧" },
  { id: "archive", title: "生活档案", subtitle: "每一步都算数", icon: "▤" },
  { id: "future", title: "未来的家", subtitle: "看见理想生活", icon: "⌂" },
  { id: "gallery", title: "邻居的家", subtitle: "看看别人的灵感", icon: "❀" },
  { id: "wallet", title: "零钱包", subtitle: "记下生活收支", icon: "◉" },
];

function material(
  color: string,
  extra: THREE.MeshStandardMaterialParameters = {},
) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.83, ...extra });
}
function box(
  parent: THREE.Object3D,
  size: number[],
  position: number[],
  color: string,
  extra: THREE.MeshStandardMaterialParameters = {},
) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(...(size as [number, number, number])),
    material(color, extra),
  );
  mesh.position.set(...(position as [number, number, number]));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function cylinder(
  parent: THREE.Object3D,
  top: number,
  bottom: number,
  height: number,
  position: number[],
  color: string,
  sides = 16,
) {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(top, bottom, height, sides),
    material(color),
  );
  mesh.position.set(...(position as [number, number, number]));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function leaf(
  parent: THREE.Object3D,
  pos: number[],
  scale: number[],
  color = "#72a744",
) {
  const mesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1, 0),
    material(color),
  );
  mesh.position.set(...(pos as [number, number, number]));
  mesh.scale.set(...(scale as [number, number, number]));
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}
function plant(parent: THREE.Object3D, x: number, z: number, large = false) {
  const g = new THREE.Group();
  parent.add(g);
  g.position.set(x, 0, z);
  const s = large ? 1.5 : 0.85;
  cylinder(g, 0.26 * s, 0.19 * s, 0.4 * s, [0, 0.2 * s, 0], "#b66c39");
  cylinder(g, 0.28 * s, 0.28 * s, 0.06 * s, [0, 0.41 * s, 0], "#e6a456");
  for (let i = 0; i < 7; i++) {
    const a = (i * Math.PI * 2) / 7;
    box(
      g,
      [0.025, 0.6 * s, 0.025],
      [Math.cos(a) * 0.12 * s, 0.65 * s, Math.sin(a) * 0.12 * s],
      "#527b2c",
    );
    const l = leaf(
      g,
      [
        Math.cos(a) * 0.27 * s,
        (0.75 + (i % 3) * 0.12) * s,
        Math.sin(a) * 0.27 * s,
      ],
      [0.17 * s, 0.32 * s, 0.1 * s],
      i % 2 ? "#91ba45" : "#447e37",
    );
    l.rotation.z = Math.sin(a) * 0.6;
  }
  return g;
}

export function RoomWorld({
  room,
  items,
  activeFloor,
  editing,
  selectedId,
  onSelect,
  onPlace,
  onStation,
  controlsRef,
  onReady,
  movementEnabled,
  onFloorChange,
  onPlanFloors,
}: {
  room: RoomRecord;
  items: ItemRecord[];
  activeFloor: number;
  editing: boolean;
  selectedId?: string;
  onSelect: (id: string) => void;
  onPlace: (id: string, x: number, y: number) => void;
  onStation: (station: Station) => void;
  controlsRef: RefObject<RoomControls | null>;
  onReady?: () => void;
  movementEnabled: boolean;
  onFloorChange: (floor: number) => void;
  onPlanFloors: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const pins = useRef(new Map<Station, HTMLButtonElement>());
  const api = useRef({
    room,
    items,
    editing,
    activeFloor,
    selectedId,
    onSelect,
    onPlace,
    onStation,
    onReady,
    movementEnabled,
    onFloorChange,
  });
  api.current = {
    room,
    items,
    editing,
    activeFloor,
    selectedId,
    onSelect,
    onPlace,
    onStation,
    onReady,
    movementEnabled,
    onFloorChange,
  };
  const sceneRef = useRef<{
    scene: THREE.Scene;
    furniture: THREE.Group;
    groundDecor: THREE.Group;
    woodTexture: THREE.Texture;
    floor: THREE.Mesh;
    walls: THREE.Mesh[];
    grid: THREE.GridHelper;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    invalidate: () => void;
    cancelPlacement: () => void;
    stairs: THREE.Group;
    downStairs: THREE.Group;
    stopPlayer: () => void;
  } | null>(null);
  const [error, setError] = useState("");
  const upSign = useRef<HTMLElement>(null);
  const downSign = useRef<HTMLElement>(null);
  const [changingFloor, setChangingFloor] = useState<number | null>(null);
  const [placementFeedback, setPlacementFeedback] = useState<{
    valid: boolean;
    text: string;
  } | null>(null);
  useEffect(() => {
    if (!host.current) return;
    setChangingFloor(null);
    const element = host.current;
    const scene = new THREE.Scene();
    const W = room.width,
      H = room.height;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch {
      setError("当前浏览器无法显示三维房间，请在支持 WebGL 的浏览器中打开。");
      api.current.onReady?.();
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.setAttribute("aria-label", "可旋转的三维房间");
    renderer.domElement.setAttribute("role", "img");
    renderer.domElement.tabIndex = 0;
    element.prepend(renderer.domElement);
    let dirty = true;
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    const fitted = new THREE.Vector3();
    const initial = new THREE.Vector3(W * 1.12, W * 1.06, W * 1.45);
    camera.position.copy(initial);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minPolarAngle = 0.35;
    controls.maxPolarAngle = 1.38;
    controls.minDistance = 12;
    controls.maxDistance = 42;
    controls.enablePan = true;
    controls.panSpeed = 0.6;
    controls.rotateSpeed = 0.55;
    controls.maxTargetRadius = 3;
    scene.add(new THREE.HemisphereLight("#fff3d1", "#98754a", 2.0));
    const sun = new THREE.DirectionalLight("#fff0c0", 3.1);
    sun.position.set(-5, 13, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -14;
    sun.shadow.camera.right = 14;
    sun.shadow.camera.top = 14;
    sun.shadow.camera.bottom = -14;
    sun.shadow.bias = -0.001;
    scene.add(sun);
    const root = new THREE.Group();
    scene.add(root);
    const woodTexture = createCottageTexture("wood");
    const floorTexture = createCottageTexture("planks");
    const wallTexture = createCottageTexture("plaster");
    const gardenTexture = createCottageTexture("garden");
    const timber = (
      parent: THREE.Object3D,
      size: number[],
      position: number[],
      color = "#b77832",
    ) => {
      const mesh = box(parent, size, position, color, { map: woodTexture });
      mesh.add(
        new THREE.LineSegments(
          new THREE.EdgesGeometry(mesh.geometry),
          new THREE.LineBasicMaterial({
            color: "#654126",
            transparent: true,
            opacity: 0.28,
          }),
        ),
      );
      return mesh;
    };
    box(root, [W + 0.55, 0.38, H + 0.55], [0, -0.3, 0], "#695642");
    timber(root, [W + 0.35, 0.25, H + 0.35], [0, -0.14, 0], "#965e2d");
    const floor = box(root, [W, 0.14, H], [0, -0.02, 0], "#dfad65", {
      map: floorTexture,
    });
    timber(root, [W + 0.3, 0.12, 0.18], [0, 0.03, H / 2 + 0.04], "#d49a4b");
    timber(root, [0.18, 0.12, H + 0.3], [W / 2 + 0.04, 0.03, 0], "#c58d42");
    const leftWall = new THREE.Group();
    const backWall = new THREE.Group();
    root.add(leftWall, backWall);
    const left = box(leftWall, [0.18, 3.9, H], [-W / 2, 1.99, 0], "#f2dab0", {
      map: wallTexture,
    });
    const back = box(backWall, [W, 3.9, 0.18], [0, 1.99, -H / 2], "#ffe1b3", {
      map: wallTexture,
    });
    timber(leftWall, [0.33, 0.27, H + 0.2], [-W / 2 + 0.03, 3.87, 0]);
    timber(backWall, [W + 0.2, 0.27, 0.33], [0, 3.87, -H / 2 + 0.03]);
    timber(backWall, [W, 0.3, 0.22], [0, 0.21, -H / 2 + 0.12], "#a66b32");
    timber(leftWall, [0.22, 0.3, H], [-W / 2 + 0.12, 0.21, 0], "#a66b32");
    for (const x of [-W / 2 + 0.08, -W / 6, W / 6, W / 2 - 0.08]) {
      timber(backWall, [0.23, 3.65, 0.28], [x, 1.93, -H / 2 + 0.12]);
      timber(backWall, [0.35, 0.5, 0.38], [x, 0.36, -H / 2 + 0.16], "#a86b2e");
      for (const side of [-1, 1]) {
        if (Math.abs(x + side * 0.37) > W / 2) continue;
        const brace = timber(
          backWall,
          [0.18, 0.87, 0.25],
          [x + side * 0.27, 3.46, -H / 2 + 0.13],
        );
        brace.rotation.z = side * -0.65;
      }
    }
    for (const z of [-H / 2 + 0.08, H * 0.22, H / 2 - 0.08]) {
      timber(leftWall, [0.28, 3.65, 0.23], [-W / 2 + 0.12, 1.93, z]);
      timber(leftWall, [0.38, 0.5, 0.35], [-W / 2 + 0.16, 0.36, z], "#a86b2e");
    }
    // The stair landing belongs to the building; every floor can be furnished independently.
    const stairs = new THREE.Group();
    stairs.position.set(W / 2 - 0.86, 0.06, -H / 2 + 1.38);
    for (let i = 0; i < 5; i++) {
      timber(
        stairs,
        [1.0, 0.14 + i * 0.15, 0.32],
        [0, (0.14 + i * 0.15) / 2, 0.64 - i * 0.31],
        "#b77c39",
      );
      timber(
        stairs,
        [1.08, 0.06, 0.34],
        [0, 0.17 + i * 0.15, 0.64 - i * 0.31],
        "#dfa04e",
      );
    }
    for (const z of [-0.64, 0.64])
      timber(stairs, [0.085, 1.16, 0.085], [0.56, 0.9, z], "#714a28");
    const rail = timber(stairs, [0.1, 0.1, 1.56], [0.56, 1.4, 0], "#995f2b");
    rail.rotation.x = 0.44;
    root.add(stairs);
    const downStairs = new THREE.Group();
    downStairs.position.set(W / 2 - 2.45, .09, -H / 2 + 1.45);
    box(downStairs, [1.04, .025, 1.32], [0, 0, 0], "#76502f");
    for (let i = 0; i < 4; i++)
      timber(downStairs, [.88, .04, .26], [0, .018 + i * .009, .46 - i * .27], i % 2 ? "#c69453" : "#a8783e");
    for (const x of [-.57, .57]) {
      timber(downStairs, [.08, .72, .08], [x, .36, -.5], "#895b32");
      timber(downStairs, [.08, .72, .08], [x, .36, .5], "#895b32");
      timber(downStairs, [.09, .08, 1.16], [x, .75, 0], "#bd8745");
    }
    root.add(downStairs);
    const groundDecor = new THREE.Group();
    groundDecor.visible = api.current.activeFloor === 1;
    root.add(groundDecor);
    const stations = new THREE.Group();
    groundDecor.add(stations);
    const anchors = new Map<Station, THREE.Vector3>();
    const station = (id: Station, position: number[]) => {
      const g = new THREE.Group();
      g.position.set(...(position as [number, number, number]));
      g.userData.station = id;
      stations.add(g);
      return g;
    };
    const board = station("vision", [0.2, 2.35, -H / 2 + 0.15]);
    timber(board, [2.55, 1.5, 0.13], [0, 0, 0], "#73492b");
    timber(board, [2.45, 1.4, 0.08], [0, 0, 0.035], "#c28b42");
    box(board, [2.28, 1.23, 0.04], [0, 0, 0.09], "#d8b46e");
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * 0.98 - 0.5,
        y = Math.floor(i / 2) * 0.58 - 0.29;
      const note = box(
        board,
        [0.77, 0.44, 0.025],
        [x, y, 0.13],
        ["#f5ecd6", "#d6dfbd", "#dfc69b", "#faf1db"][i],
      );
      note.rotation.z = i % 2 ? 0.05 : -0.08;
      box(board, [0.08, 0.055, 0.03], [x, y + 0.19, 0.155], "#b28358");
      for (let j = 0; j < 2; j++)
        box(
          board,
          [0.5 - j * 0.12, 0.017, 0.012],
          [x, y + 0.06 - j * 0.12, 0.151],
          "#ac9b80",
        );
    }
    anchors.set("vision", new THREE.Vector3(0.2, 3.35, -H / 2 + 0.3));
    const desk = station("journal", [-W * 0.27, 0, H * 0.12]);
    desk.add(furniture("desk", 2.3, 1.25));
    box(desk, [0.55, 0.08, 0.65], [0.46, 1.06, 0.03], "#6f8977");
    box(desk, [0.5, 0.02, 0.6], [0.46, 1.11, 0.03], "#efe5c7");
    cylinder(desk, 0.1, 0.08, 0.2, [-0.6, 1.16, -0.15], "#eeede0");
    const chair = furniture("chair", 1, 1);
    chair.position.set(0, 0, 1.05);
    desk.add(chair);
    anchors.set("journal", new THREE.Vector3(-W * 0.27, 1.65, H * 0.12));
    const archive = station("archive", [-W * 0.31, 0, -H * 0.34]);
    archive.add(furniture("bookshelf", 1.6, 0.8));
    anchors.set("archive", new THREE.Vector3(-W * 0.31, 2.55, -H * 0.34));
    const crate = station("shop", [W * 0.34, 0, H * 0.33]);
    box(crate, [1.45, 0.8, 1.05], [0, 0.4, 0], "#b38b61");
    box(crate, [1.55, 0.17, 1.13], [0, 0.87, 0], "#c6a175");
    for (const x of [-0.48, 0.48])
      box(crate, [0.11, 0.82, 1.08], [x, 0.42, 0], "#d4b083");
    box(crate, [0.22, 0.19, 0.045], [0, 0.68, 0.56], "#e1c079");
    anchors.set("shop", new THREE.Vector3(W * 0.34, 1.5, H * 0.33));
    const picture = station("future", [W * 0.31, 2.4, -H / 2 + 0.15]);
    box(picture, [1.45, 1.2, 0.12], [0, 0, 0], "#a77f59");
    box(picture, [1.25, 1, 0.03], [0, 0, 0.08], "#59b4db");
    leaf(picture, [0.17, -0.15, 0.13], [0.52, 0.3, 0.02], "#74ad43");
    box(picture, [0.35, 0.4, 0.03], [-0.22, -0.2, 0.14], "#faf0d9");
    const roof = box(
      picture,
      [0.43, 0.43, 0.035],
      [-0.22, 0.08, 0.14],
      "#c96b32",
    );
    roof.rotation.z = Math.PI / 4;
    anchors.set("future", new THREE.Vector3(W * 0.31, 3.3, -H / 2 + 0.3));
    const galleryWindow = station("gallery", [-W / 2 + 0.16, 2.5, -H * 0.02]);
    timber(galleryWindow, [0.12, 1.8, 1.85], [0, 0, 0], "#704726");
    timber(galleryWindow, [0.14, 1.7, 1.75], [0.05, 0, 0], "#b67a30");
    box(galleryWindow, [0.035, 1.44, 1.48], [0.16, 0, 0], "#ffffff", {
      map: gardenTexture,
      emissive: "#77bffd",
      emissiveIntensity: 0.15,
    });
    box(galleryWindow, [0.12, 1.5, 0.07], [0.2, 0, 0], "#ba8037");
    box(galleryWindow, [0.12, 0.07, 1.5], [0.2, 0, 0], "#ba8037");
    box(galleryWindow, [0.4, 0.12, 2], [0.12, -0.9, 0], "#c48d40");
    anchors.set("gallery", new THREE.Vector3(-W / 2 + 0.4, 3.55, -H * 0.02));
    // A few bright panes on the floor echo the sunlit entrance illustration.
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 2; col++) {
        const sunlight = box(
          groundDecor,
          [1.45, 0.006, 0.66],
          [-W / 2 + 1.22 + row * 1.58, 0.078, -0.57 + col * 0.8],
          "#ffe59a",
          {
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
            emissive: "#ffe59a",
            emissiveIntensity: 0.4,
          },
        );
        sunlight.castShadow = false;
      }
    const sillGarden = new THREE.Group();
    groundDecor.add(sillGarden);
    sillGarden.position.set(-W / 2 + 0.28, 1.67, -H * 0.02);
    timber(sillGarden, [0.33, 0.21, 1.46], [0, 0, 0], "#9f6530");
    for (let i = 0; i < 5; i++) {
      leaf(
        sillGarden,
        [0.06, 0.19, -0.56 + i * 0.28],
        [0.18, 0.19, 0.18],
        i % 2 ? "#61973b" : "#8fb53e",
      );
      leaf(
        sillGarden,
        [0.17, 0.33, -0.56 + i * 0.28],
        [0.055, 0.055, 0.055],
        i % 2 ? "#fff1ba" : "#e7b645",
      );
    }
    plant(groundDecor, W * 0.36, -H * 0.15, true);
    const door = new THREE.Group();
    door.position.set(-W / 2 + 0.16, 0.08, H * 0.34);
    groundDecor.add(door);
    timber(door, [0.17, 2.9, 1.65], [0, 1.45, 0], "#6f4729");
    timber(door, [0.2, 2.64, 1.4], [0.08, 1.38, 0], "#b87a31");
    for (let i = 0; i < 4; i++)
      box(door, [0.013, 2.45, 0.02], [0.19, 1.37, -0.53 + i * 0.35], "#78502a");
    for (const y of [0.63, 2.1])
      box(door, [0.07, 0.11, 1.22], [0.2, y, 0], "#63533e");
    cylinder(
      door,
      0.07,
      0.07,
      0.11,
      [0.26, 1.2, -0.4],
      "#eec46a",
      8,
    ).rotation.z = Math.PI / 2;
    box(door, [0.68, 0.08, 1.7], [0.2, 0.03, 0], "#c0aa81");
    const wallet = station("wallet", [-W * 0.32, 0, H * 0.36]);
    timber(wallet, [1.0, 0.78, 0.68], [0, 0.42, 0], "#9d692f");
    timber(wallet, [1.12, 0.12, 0.77], [0, 0.87, 0], "#e0a04b");
    timber(wallet, [0.84, 0.25, 0.06], [0, 0.63, 0.36], "#c4893b");
    box(wallet, [0.12, 0.045, 0.08], [0, 0.63, 0.42], "#f1ce78");
    leaf(wallet, [-0.12, 1.15, 0], [0.3, 0.29, 0.25], "#d59844");
    cylinder(wallet, 0.12, 0.15, 0.13, [-0.12, 1.43, 0], "#9e6632", 8);
    box(wallet, [0.33, 0.04, 0.22], [-0.12, 1.37, 0], "#6d452b");
    for (let i = 0; i < 4; i++) {
      cylinder(
        wallet,
        0.12,
        0.12,
        0.045,
        [0.32, 0.96 + i * 0.045, 0.12],
        "#f8c94b",
        12,
      );
      cylinder(
        wallet,
        0.075,
        0.075,
        0.012,
        [0.32, 0.99 + i * 0.045, 0.12],
        "#ffe496",
        12,
      );
    }
    anchors.set("wallet", new THREE.Vector3(-W * 0.32, 1.85, H * 0.36));
    const rug = cylinder(
      groundDecor,
      1.7,
      1.7,
      0.018,
      [0.2, 0.083, 0.7],
      "#688a3d",
      64,
    );
    rug.scale.z = 0.75;
    const rugInside = cylinder(
      groundDecor,
      1.5,
      1.5,
      0.02,
      [0.2, 0.094, 0.7],
      "#d1bc75",
      64,
    );
    rugInside.scale.z = 0.75;
    const player = createRoomPlayer({
      scene, camera, host: element, canvas: renderer.domElement,
      getContext: () => api.current,
      getSigns: () => ({ up: upSign.current, down: downSign.current }),
      onTransition: setChangingFloor,
    });
    const furnitureGroup = new THREE.Group();
    scene.add(furnitureGroup);
    const grid = new THREE.GridHelper(
      Math.max(W, H),
      Math.max(W, H),
      "#758b70",
      "#b9baa0",
    );
    grid.position.y = 0.082;
    grid.visible = false;
    scene.add(grid);
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    let gesture: { pointerId: number; x: number; y: number } | null = null;
    let nativeDrag: {
      itemId: string;
      offset: THREE.Vector3;
      started: boolean;
    } | null = null;
    let placement: {
      itemId: string;
      floorLevel: number;
      group: THREE.Group;
      fill: THREE.MeshBasicMaterial;
      outline: THREE.LineBasicMaterial;
      inside: boolean;
      valid: boolean;
      x: number;
      y: number;
      clientX: number;
      clientY: number;
      offset?: THREE.Vector3;
    } | null = null;
    const feedback = (valid: boolean, text: string) => {
      setPlacementFeedback((previous) =>
        previous?.valid === valid && previous.text === text
          ? previous
          : { valid, text },
      );
    };
    const cast = (clientX: number, clientY: number) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return false;
      pointer.set(
        ((clientX - bounds.left) / bounds.width) * 2 - 1,
        (-(clientY - bounds.top) / bounds.height) * 2 + 1,
      );
      ray.setFromCamera(pointer, camera);
      return (
        clientX >= bounds.left &&
        clientX <= bounds.right &&
        clientY >= bounds.top &&
        clientY <= bounds.bottom
      );
    };
    const disposePreview = (group: THREE.Group) => {
      group.traverse((object) => {
        if (!(
          object instanceof THREE.Mesh || object instanceof THREE.LineSegments
        ))
          return;
        object.geometry.dispose();
        for (const mat of Array.isArray(object.material)
          ? object.material
          : [object.material])
          mat.dispose();
      });
      scene.remove(group);
    };
    function finishPlacement(commit: boolean) {
      const candidate = placement;
      if (candidate && commit) {
        // Recheck the current inventory before writing: another tab may have changed the layout.
        const check = placementAtPoint(
          api.current.room,
          api.current.items,
          candidate.itemId,
          candidate.floorLevel,
          candidate.group.position.x,
          candidate.group.position.z,
        );
        candidate.valid =
          candidate.valid &&
          check.valid &&
          candidate.floorLevel === api.current.activeFloor &&
          api.current.editing;
      }
      placement = null;
      nativeDrag = null;
      const pointerId = gesture?.pointerId;
      gesture = null;
      if (
        pointerId !== undefined &&
        renderer.domElement.hasPointerCapture(pointerId)
      )
        renderer.domElement.releasePointerCapture(pointerId);
      if (candidate) disposePreview(candidate.group);
      for (const model of furnitureGroup.children) model.visible = true;
      controls.enabled = true;
      renderer.domElement.style.cursor = api.current.editing ? "grab" : "";
      delete element.dataset.placementState;
      delete element.dataset.placementItem;
      delete element.dataset.placementX;
      delete element.dataset.placementY;
      setPlacementFeedback(null);
      dirty = true;
      if (commit && candidate?.inside && candidate.valid)
        api.current.onPlace(candidate.itemId, candidate.x, candidate.y);
    }
    function previewPlacement(
      itemId: string,
      clientX: number,
      clientY: number,
      offset?: THREE.Vector3,
    ) {
      const item = api.current.items.find((entry) => entry.id === itemId);
      const definition = item && catalogById.get(item.catalogId);
      if (
        !api.current.editing ||
        !definition ||
        !definition.width ||
        !definition.height
      ) {
        finishPlacement(false);
        return {
          inside: false,
          valid: false,
          reason: "请在布置房间中拖入家具。",
        };
      }
      if (placement && placement.itemId !== itemId) finishPlacement(false);
      if (!placement) {
        const group = new THREE.Group();
        const ghost = furniture(
          item!.catalogId,
          definition.width * 0.9,
          definition.height * 0.9,
        );
        ghost.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.castShadow = false;
            for (const mat of Array.isArray(object.material)
              ? object.material
              : [object.material]) {
              mat.transparent = true;
              mat.opacity = 0.62;
              mat.depthWrite = false;
            }
          }
          if (object instanceof THREE.Light) object.intensity = 0;
        });
        group.add(ghost);
        const fill = new THREE.MeshBasicMaterial({
          color: "#67b85a",
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
        });
        const plate = new THREE.Mesh(
          new THREE.PlaneGeometry(definition.width, definition.height),
          fill,
        );
        plate.rotation.x = -Math.PI / 2;
        plate.position.y = 0.11;
        group.add(plate);
        const outline = new THREE.LineBasicMaterial({
          color: "#a9ef7c",
          depthTest: false,
          transparent: true,
          opacity: 0.95,
        });
        const borderGeometry = new THREE.BoxGeometry(
          definition.width,
          0.035,
          definition.height,
        );
        const edges = new THREE.EdgesGeometry(borderGeometry);
        borderGeometry.dispose();
        const border = new THREE.LineSegments(edges, outline);
        border.position.y = 0.12;
        border.renderOrder = 10;
        group.add(border);
        scene.add(group);
        placement = {
          itemId,
          floorLevel: api.current.activeFloor,
          group,
          fill,
          outline,
          inside: false,
          valid: false,
          x: 0,
          y: 0,
          clientX,
          clientY,
        };
      }
      const insideCanvas =
        cast(clientX, clientY) &&
        document.elementFromPoint(clientX, clientY) === renderer.domElement;
      const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
      const inside = insideCanvas && Boolean(point);
      placement.clientX = clientX;
      placement.clientY = clientY;
      placement.offset = offset?.clone();
      placement.inside = inside;
      placement.group.visible = inside;
      controls.enabled = false;
      renderer.domElement.style.cursor = "grabbing";
      for (const model of furnitureGroup.children)
        if (model.userData.itemId === itemId) model.visible = !inside;
      if (!inside || !point) {
        placement.valid = false;
        element.dataset.placementState = "outside";
        element.dataset.placementItem = itemId;
        delete element.dataset.placementX;
        delete element.dataset.placementY;
        feedback(false, "拖到房间的空位，松手即可放入 · Esc 取消");
        dirty = true;
        return { inside: false, valid: false, reason: "请拖到房间内的空位。" };
      }
      if (offset) point.add(offset);
      const result = placementAtPoint(
        api.current.room,
        api.current.items,
        itemId,
        api.current.activeFloor,
        point.x,
        point.z,
      );
      placement.x = result.x;
      placement.y = result.y;
      placement.valid = result.valid;
      placement.group.position.set(
        result.x + definition.width / 2 - W / 2,
        0,
        result.y + definition.height / 2 - H / 2,
      );
      placement.fill.color.set(result.valid ? "#67b85a" : "#e05247");
      placement.outline.color.set(result.valid ? "#b7f38d" : "#ff8877");
      element.dataset.placementState = result.valid ? "valid" : "invalid";
      element.dataset.placementItem = itemId;
      element.dataset.placementX = String(result.x);
      element.dataset.placementY = String(result.y);
      feedback(
        result.valid,
        result.valid ? "松手放在这里 · Esc 取消" : result.reason!,
      );
      dirty = true;
      return { inside: true, valid: result.valid, reason: result.reason };
    }
    const cancel = () => finishPlacement(false);
    const lostCapture = (event: PointerEvent) => {
      if (event.pointerId === gesture?.pointerId) cancel();
    };
    sceneRef.current = {
      stairs, downStairs, stopPlayer: player.stop,
      scene,
      furniture: furnitureGroup,
      groundDecor,
      woodTexture,
      floor,
      walls: [left, back],
      grid,
      camera,
      renderer,
      controls,
      invalidate: () => {
        dirty = true;
      },
      cancelPlacement: cancel,
    };
    controlsRef.current = {
      walk: player.press,
      previewPlacement,
      finishPlacement,
      reset: () => {
        cancel();
        camera.position.copy(fitted);
        controls.target.set(0, 1, 0);
        controls.update();
      },
      zoom: (direction) => {
        cancel();
        camera.position
          .sub(controls.target)
          .multiplyScalar(direction > 0 ? 0.88 : 1.12)
          .add(controls.target);
        controls.update();
      },
      capture: () =>
        new Promise((resolve, reject) => {
          cancel();
          const background = scene.background;
          scene.background = new THREE.Color("#ecdfbc");
          renderer.render(scene, camera);
          renderer.domElement.toBlob(
            (blob) =>
              blob ? resolve(blob) : reject(new Error("房间截图失败。")),
            "image/png",
          );
          scene.background = background;
          dirty = true;
        }),
    };
    const resize = () => {
      cancel();
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.position
        .copy(initial)
        .sub(controls.target)
        .multiplyScalar(Math.max(1, 1.22 / camera.aspect))
        .add(controls.target);
      fitted.copy(camera.position);
      camera.updateProjectionMatrix();
      dirty = true;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    const findData = (
      object: THREE.Object3D,
      key: string,
    ): string | undefined => {
      let target: THREE.Object3D | null = object;
      while (target) {
        if (target.userData[key]) return target.userData[key];
        target = target.parent;
      }
      return undefined;
    };
    const start = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return;
      if (placement) cancel();
      gesture = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
      cast(event.clientX, event.clientY);
      if (!api.current.editing) return;
      const hit = ray
        .intersectObjects(furnitureGroup.children, true)
        .find((intersection) =>
          Boolean(findData(intersection.object, "itemId")),
        );
      const itemId = hit && findData(hit.object, "itemId");
      if (!itemId) return;
      const model = furnitureGroup.children.find(
        (child) => child.userData.itemId === itemId,
      );
      const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
      if (!model || !point) return;
      nativeDrag = {
        itemId,
        offset: model.position.clone().sub(point),
        started: false,
      };
      api.current.onSelect(itemId);
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (!gesture || gesture.pointerId !== event.pointerId || !nativeDrag)
        return;
      if (
        Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 6 &&
        !nativeDrag.started
      )
        return;
      nativeDrag.started = true;
      previewPlacement(
        nativeDrag.itemId,
        event.clientX,
        event.clientY,
        nativeDrag.offset,
      );
    };
    const end = (event: PointerEvent) => {
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      const moved = Math.hypot(
        event.clientX - gesture.x,
        event.clientY - gesture.y,
      );
      if (nativeDrag) {
        if (nativeDrag.started) {
          previewPlacement(
            nativeDrag.itemId,
            event.clientX,
            event.clientY,
            nativeDrag.offset,
          );
          finishPlacement(true);
        } else cancel();
        return;
      }
      gesture = null;
      if (moved > 6) return;
      if (api.current.editing && api.current.selectedId) {
        previewPlacement(api.current.selectedId, event.clientX, event.clientY);
        finishPlacement(true);
        return;
      }
      cast(event.clientX, event.clientY);
      if (api.current.activeFloor !== 1 || api.current.editing) return;
      const hit = ray.intersectObjects(stations.children, true)[0];
      const picked = hit && findData(hit.object, "station");
      if (picked) api.current.onStation(picked as Station);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Home") { event.preventDefault(); controlsRef.current?.reset(); }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (placement || nativeDrag)) {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    renderer.domElement.addEventListener("pointerdown", start, true);
    renderer.domElement.addEventListener("pointermove", move);
    renderer.domElement.addEventListener("pointerup", end);
    renderer.domElement.addEventListener("pointercancel", cancel);
    renderer.domElement.addEventListener("lostpointercapture", lostCapture);
    renderer.domElement.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    let frame = 0;
    let reportedReady = false;
    let lastTime = performance.now();
    const tick = () => {
      const now = performance.now();
      const delta = Math.min((now - lastTime) / 1000, .05);
      lastTime = now;
      frame = requestAnimationFrame(tick);
      const changed = controls.update();
      const playerChanged = player.update(delta);
      if (!changed && !dirty && !playerChanged) return;
      dirty = false;
      leftWall.visible = camera.position.x > -W / 2;
      backWall.visible = camera.position.z > -H / 2;
      renderer.render(scene, camera);
      if (!reportedReady) {
        reportedReady = true;
        api.current.onReady?.();
      }
      const placedPins: {
        x: number;
        y: number;
        width: number;
        height: number;
      }[] = [];
      const bounds = element.getBoundingClientRect();
      for (const [id, anchor] of anchors) {
        const pin = pins.current.get(id);
        if (!pin) continue;
        const v = anchor.clone().project(camera);
        const width = pin.offsetWidth,
          height = pin.offsetHeight;
        let x = Math.max(
          width / 2 + 8,
          Math.min(
            bounds.width - width / 2 - 8,
            ((v.x + 1) / 2) * bounds.width,
          ),
        );
        let y = ((-v.y + 1) / 2) * bounds.height;
        for (let attempt = 0; attempt < 6; attempt++) {
          const collision = placedPins.find(
            (other) =>
              Math.abs(x - other.x) < (width + other.width) / 2 + 6 &&
              Math.abs(y - other.y) < (height + other.height) / 2 + 8,
          );
          if (!collision) break;
          const candidate =
            collision.x +
            (x < collision.x ? -1 : 1) * ((width + collision.width) / 2 + 7);
          if (
            candidate > width / 2 + 8 &&
            candidate < bounds.width - width / 2 - 8
          )
            x = candidate;
          else y -= height + 12;
        }
        y = Math.max(height + 10, y);
        placedPins.push({ x, y, width, height });
        pin.style.left = `${x}px`;
        pin.style.top = `${y}px`;
        pin.style.visibility =
          Math.abs(v.x) < 0.95 &&
          Math.abs(v.y) < 0.92 &&
          !api.current.editing &&
          api.current.activeFloor === 1
            ? "visible"
            : "hidden";
      }
    };
    tick();
    return () => {
      cancel();
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      player.dispose();
      renderer.domElement.removeEventListener("pointerdown", start, true);
      renderer.domElement.removeEventListener("pointermove", move);
      renderer.domElement.removeEventListener("pointerup", end);
      renderer.domElement.removeEventListener("pointercancel", cancel);
      renderer.domElement.removeEventListener(
        "lostpointercapture",
        lostCapture,
      );
      renderer.domElement.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
      const disposedTextures = new Set<THREE.Texture>();
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.LineSegments
        ) {
          object.geometry.dispose();
          for (const m of Array.isArray(object.material)
            ? object.material
            : [object.material]) {
            for (const value of Object.values(m))
              if (
                value instanceof THREE.Texture &&
                !disposedTextures.has(value)
              ) {
                value.dispose();
                disposedTextures.add(value);
              }
            m.dispose();
          }
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
      controlsRef.current = null;
    };
  }, [room.width, room.height, controlsRef]);
  useEffect(() => {
    sceneRef.current?.cancelPlacement();
    sceneRef.current?.stopPlayer();
  }, [activeFloor, editing, room.id, movementEnabled]);
  useEffect(() => {
    const current = sceneRef.current;
    if (!current) return;
    const group = current.furniture;
    current.groundDecor.visible = activeFloor === 1;
    current.stairs.visible = activeFloor < (room.floors ?? 1) || (room.floors ?? 1) === 1;
    current.downStairs.visible = activeFloor > 1;
    for (const child of [...group.children]) {
      child.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.LineSegments
        ) {
          object.geometry.dispose();
          for (const m of Array.isArray(object.material)
            ? object.material
            : [object.material])
            m.dispose();
        }
      });
      group.remove(child);
    }
    const wall = items.find((item) => item.state === "wall");
    const floor = items.find((item) => item.state === "floor");
    (current.floor.material as THREE.MeshStandardMaterial).color.set(
      catalogById.get(floor?.catalogId ?? "")?.color ?? "#dfad65",
    );
    for (const [index, mesh] of current.walls.entries())
      (mesh.material as THREE.MeshStandardMaterial).color.set(
        catalogById.get(wall?.catalogId ?? "")?.color ??
          (index ? "#ffe1b3" : "#f2dab0"),
      );
    for (const item of items.filter(
      (item) =>
        item.state === "placed" && (item.floorLevel ?? 1) === activeFloor,
    )) {
      const def = catalogById.get(item.catalogId);
      if (!def) continue;
      const model = furniture(
        item.catalogId,
        def.width * 0.9,
        def.height * 0.9,
      );
      model.position.set(
        (item.x ?? 0) + def.width / 2 - room.width / 2,
        0,
        (item.y ?? 0) + def.height / 2 - room.height / 2,
      );
      model.userData.itemId = item.id;
      model.userData.footprint = { width: def.width, height: def.height };
      group.add(model);
      if (item.id === selectedId && editing) {
        const helper = new THREE.BoxHelper(model, "#d39b48");
        group.add(helper);
      }
    }
    current.grid.visible = editing;
    current.invalidate();
  }, [items, activeFloor, selectedId, editing, room.width, room.height, room.floors]);
  return (
    <div
      className={`room-world ${editing ? "room-world--editing" : ""}`}
      ref={host}
      data-floor={activeFloor}
      data-furnished-count={
        items.filter(
          (item) =>
            item.state === "placed" && (item.floorLevel ?? 1) === activeFloor,
        ).length
      }
    >
      {movementEnabled && !error && <>
        {(activeFloor < (room.floors ?? 1) || (room.floors ?? 1) === 1) && (
          (room.floors ?? 1) === 1
            ? <button className="stair-sign stair-sign--locked" ref={upSign as React.RefObject<HTMLButtonElement>} onClick={onPlanFloors}><ControlIcon name="plus" /><span>开启二层</span></button>
            : <span className="stair-sign" ref={upSign}><ControlIcon name="up" /><span>{activeFloor + 1} 层</span></span>
        )}
        {activeFloor > 1 && <span className="stair-sign stair-sign--down" ref={downSign}><ControlIcon name="down" /><span>{activeFloor - 1} 层</span></span>}
      </>}
      {changingFloor !== null && <div className="room-floor-transition" role="status"><span>走向 {changingFloor} 层</span></div>}
      {placementFeedback && (
        <div
          className={`room-placement-feedback ${placementFeedback.valid ? "is-valid" : "is-invalid"}`}
          role="status"
        >
          {placementFeedback.text}
        </div>
      )}
      {error && (
        <div className="room-webgl-error" role="alert">
          {error}
        </div>
      )}
      {!error &&
        activeFloor === 1 &&
        stationInfo.map((station) => (
          <button
            key={station.id}
            ref={(node) => {
              if (node) pins.current.set(station.id, node);
              else pins.current.delete(station.id);
            }}
            className={`room-pin room-pin--${station.id}`}
            onClick={() => onStation(station.id)}
            aria-label={station.title}
            title={station.subtitle}
          >
            <span className="room-pin__icon">{station.icon}</span>
            <span>
              <strong>{station.title}</strong>
            </span>
            <span className="room-pin__arrow">↗</span>
          </button>
        ))}
    </div>
  );
}
