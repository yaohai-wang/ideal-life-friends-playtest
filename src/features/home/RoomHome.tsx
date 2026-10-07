import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type ItemRecord, type readCurrentContext } from "../../storage/db";
import { catalog, catalogById, type ItemCategory } from "../../config/catalog";
import { cottageFurniture, furnitureCollections, type FurnitureCollection } from "../../config/cottage-furniture";
import {
  purchaseItem,
  saveRoomLayout,
  type ItemPlacement,
} from "../../domain/actions";
import {
  grantStarterPoints,
  localDay,
  saveDailyEvaluation,
  saveLifePlan,
  type LifePlanInput,
} from "../../domain/life-journal";
import { furniturePrice } from "../../domain/economy";
import { defaultFloorNames, floorName, saveRoomSettings } from "../../domain/room-settings";
import {
  beginAiOperation,
  updateAiOperation,
} from "../../domain/ai-operations";
import {
  acknowledgeOperation,
  ApiRequestError,
  awaitOperation,
  getOperation,
  submitOperation,
} from "../../ai/client";
import { completeRoom } from "../../domain/room-completion";
import { ArchivePage } from "../archive/ArchivePage";
import { GalleryPage } from "../gallery/GalleryPage";
import { FuturePage } from "../future/FuturePage";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { RoomWorld, type RoomControls, type Station } from "./RoomWorld";
import { FurniturePreview } from "./FurniturePreview";
import { PocketWallet } from "./PocketWallet";
import { ControlIcon } from "../../components/ControlIcon";
import { FirstUseTip, pointsHelp, pricesHelp } from "../../components/FirstUseTip";
import { useFirstUseHints } from "../../hooks/useFirstUseHints";
import { useFurnitureDrag } from "./useFurnitureDrag";
import "./home.css";
import "./cottage-theme.css";
import "./furniture-drag.css";
import "./room-controls.css";
import "./quiet-ui.css";

const SettingsPage = lazy(() =>
  import("../settings/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);
export type HomeRoute =
  | "space"
  | "life"
  | "goals"
  | "future"
  | "gallery"
  | "archive"
  | "settings"
  | "shop"
  | "furnish"
  | "wallet"
  | "welcome"
  | "onboarding";
const panelNames: Partial<Record<HomeRoute, string>> = {
  life: "愿景板",
  goals: "今日手记",
  future: "未来的家",
  gallery: "邻居的家",
  archive: "生活档案",
  settings: "设置与备份",
  shop: "家具商店",
  furnish: "布置房间",
  wallet: "零钱包",
  onboarding: "愿景板",
};
const stationRoutes: Record<Station, HomeRoute> = {
  vision: "life",
  journal: "goals",
  shop: "shop",
  archive: "archive",
  future: "future",
  gallery: "gallery",
  wallet: "wallet",
};
const categories: { id: ItemCategory | "all"; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "furniture", label: "家具" },
  { id: "plant", label: "植物" },
  { id: "decor", label: "装饰" },
  { id: "wallpaper", label: "墙纸" },
  { id: "floor", label: "地板" },
];
const placement = (item: ItemRecord): ItemPlacement => ({
  itemId: item.id,
  state: item.state,
  x: item.x,
  y: item.y,
  floorLevel: item.floorLevel,
});
function Icon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    home: (
      <>
        <path d="m3 11 9-8 9 8M5 10v10h14V10" />
        <path d="M10 20v-7h4v7" />
      </>
    ),
    vision: (
      <>
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <path d="m8 15 3-4 3 2 3-5M8 8h2" />
      </>
    ),
    journal: (
      <>
        <path d="M5 3h12v18H5zM9 7h5M9 11h5M9 15h3" />
        <path d="m17 14 4-4 2 2-4 4-3 1z" />
      </>
    ),
    shop: (
      <>
        <path d="M4 9h16v12H4zM3 4h18v5H3zM9 4v5M15 4v5M10 13h4" />
      </>
    ),
    furnish: (
      <>
        <path d="M5 12V5h14v7M3 12h18v5H3zM5 17v4M19 17v4" />
        <path d="M8 8h8" />
      </>
    ),
    future: (
      <>
        <path d="m3 11 9-8 9 8M5 10v10h14V10M10 20v-7h4v7" />
        <path d="M18 2v4M16 4h4" />
      </>
    ),
    archive: (
      <>
        <path d="M4 5h16v5H4zM5 10v11h14V10M9 14h6" />
      </>
    ),
    gallery: (
      <>
        <path d="M3 12 8 7l5 5M5 10v10h6V10M12 6l4-4 6 6M14 6v7h6V6" />
      </>
    ),
    settings: (
      <>
        <path d="m10 3 4 0 1 3 3 1 3 3-2 3 0 3-3 3-3-2-3 0-3-3 2-3 0-3z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M18 18l1 1M5 19l1-1M18 6l1-1" />
      </>
    ),
    coin: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="m12 6 4 6-4 6-4-6z" />
      </>
    ),
    wallet: (
      <>
        <path d="M4 7V5l14-2v4M3 7h18v14H3z" />
        <path d="M21 12h-7v5h7M17 14.5h.1" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.home}
    </svg>
  );
}

export function RoomHome({
  context,
  route,
  onSceneReady,
}: {
  context: Awaited<ReturnType<typeof readCurrentContext>>;
  route: HomeRoute;
  onSceneReady?: () => void;
}) {
  const { chapter, room, wallet, meta } = context;
  const { seen: seenHints, dismiss: dismissHint } = useFirstUseHints(meta.activeDatasetId);
  const items =
    useLiveQuery(
      () => db.items.where("chapterId").equals(chapter.id).toArray(),
      [chapter.id],
    ) ?? [];
  const goals =
    useLiveQuery(
      () => db.goals.where("chapterId").equals(chapter.id).toArray(),
      [chapter.id],
    ) ?? [];
  const tasks =
    useLiveQuery(
      () => db.tasks.where("chapterId").equals(chapter.id).toArray(),
      [chapter.id],
    ) ?? [];
  const completions =
    useLiveQuery(
      () => db.completions.where("chapterId").equals(chapter.id).toArray(),
      [chapter.id],
    ) ?? [];
  const profile = useLiveQuery(
    () => db.profiles.where("chapterId").equals(chapter.id).first(),
    [chapter.id],
  );
  const operations =
    useLiveQuery(
      () => db.aiOperations.where("chapterId").equals(chapter.id).toArray(),
      [chapter.id],
    ) ?? [];
  useEffect(() => {
    if (items.length) dismissHint("prices");
    if (completions.length) dismissHint("points");
    if (operations.some((operation) => operation.status === "saved")) dismissHint("models");
  }, [items.length, completions.length, operations, dismissHint]);
  const [today, setToday] = useState(localDay);
  const [activeFloor, setActiveFloor] = useState(1);
  const [selectedId, setSelectedId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<ItemCategory | "all">("all");
  const [collectionFilter, setCollectionFilter] = useState<FurnitureCollection | 'all'>('all');
  const [shopSearch, setShopSearch] = useState('');
  const [horizon, setHorizon] = useState<1 | 2>(1);
  const [goalsText, setGoalsText] = useState("");
  const [idealLife, setIdealLife] = useState("");
  const [dayText, setDayText] = useState("");
  const [sizeChoice, setSizeChoice] = useState(`${room.width}x${room.height}`);
  const [floorChoice, setFloorChoice] = useState(room.floors ?? 1);
  const [floorNames, setFloorNames] = useState(() => defaultFloorNames.map((_, index) => floorName(room, index + 1)));
  const [minimized, setMinimized] = useState(false);
  const controls = useRef<RoomControls | null>(null);
  const dialog = useRef<HTMLElement>(null);
  const panel = route === "onboarding" ? "life" : route;
  const open = Boolean(panelNames[panel]);
  const editing = panel === "furnish";
  const inventoryDrag = useFurnitureDrag({ controls, enabled: editing, floor: activeFloor, disabled: busy, onSelect: setSelectedId, onMessage: setMessage });
  const drag = inventoryDrag.drag;
  const activeGoals = goals.filter(
    (goal) => goal.status === "active" && goal.direction !== "日常",
  );
  const pricingGoals = activeGoals.filter((goal) => goal.horizonYears);
  const todayEntries = completions.filter((entry) => entry.localDate === today);
  const todayPoints = todayEntries.reduce(
    (sum, entry) => sum + entry.reward,
    0,
  );
  const latest = (kind: "life" | "daily") =>
    [...operations]
      .filter((operation) => operation.kind === kind)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const pending = latest(panel === "life" ? "life" : "daily");
  const unresolved =
    pending &&
    ["pending", "running", "unknown", "received"].includes(pending.status);
  const selected = items.find((item) => item.id === selectedId);
  const dayNumber = Math.max(
    1,
    Math.floor(
      (Date.now() - new Date(chapter.startedAt).getTime()) / 86400000,
    ) + 1,
  );
  const draftKey = `life-vision:${meta.activeDatasetId}:${chapter.id}`;
  const journalKey = `life-journal:${meta.activeDatasetId}:${chapter.id}:${today}`;
  useEffect(() => {
    grantStarterPoints()
      .then((points) => {
        if (points)
          setMessage(
            `送你 ${points} 点，挑点喜欢的家具吧。`,
          );
      })
      .catch((cause) => setError(cause.message));
  }, [meta.activeDatasetId]);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(localDay()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 6500);
    return () => window.clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    setActiveFloor((floor) => Math.min(floor, room.floors ?? 1));
    setSizeChoice(`${room.width}x${room.height}`);
    setFloorChoice(room.floors ?? 1);
  }, [room.width, room.height, room.floors]);
  useEffect(() => {
    setFloorNames(defaultFloorNames.map((_, index) => floorName(room, index + 1)));
  }, [room.floorNames]);
  useEffect(() => {
    setHorizon(profile?.horizonYears ?? 1);
    setGoalsText(
      profile?.goalsText ?? activeGoals.map((goal) => goal.title).join("\n"),
    );
    setIdealLife(profile?.description ?? "");
    const draft = localStorage.getItem(draftKey);
    if (draft)
      try {
        const value = JSON.parse(draft);
        setHorizon(value.horizon === 2 ? 2 : 1);
        setGoalsText(value.goalsText ?? "");
        setIdealLife(value.idealLife ?? "");
      } catch {
        /* use saved profile */
      }
  }, [profile?.id, profile?.updatedAt, draftKey]);
  useEffect(() => {
    setDayText(localStorage.getItem(journalKey) ?? "");
  }, [journalKey]);
  useDialogFocus(open && !minimized && !editing, dialog, () => {
    window.location.hash = "#/space";
  });
  useEffect(() => {
    setError("");
    setMinimized(false);
  }, [route]);
  function navigate(next: HomeRoute) {
    window.location.hash = `#/${next}`;
  }
  function changeVision(
    next: Partial<{ horizon: 1 | 2; goalsText: string; idealLife: string }>,
  ) {
    const value = { horizon, goalsText, idealLife, ...next };
    localStorage.setItem(draftKey, JSON.stringify(value));
    setHorizon(value.horizon);
    setGoalsText(value.goalsText);
    setIdealLife(value.idealLife);
  }
  async function work(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作未完成，请重试。");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function accept(kind: "life" | "daily", id: string, result: unknown) {
    await updateAiOperation(id, "received", { result });
    if (kind === "life") {
      await saveLifePlan(id);
      localStorage.removeItem(draftKey);
      setMessage("愿景记好了，慢慢来。");
    } else {
      const saved = await saveDailyEvaluation(id);
      if (!("empty" in saved && saved.empty)) dismissHint("points");
      setMessage(
        "empty" in saved && saved.empty
          ? "还没找到做过的事，可以再说具体一点。"
          : saved.duplicate
            ? "这些事已经记过啦，未重复加点。"
            : `记下了 · +${saved.awarded} 点`,
      );
      setDayText("");
      localStorage.removeItem(journalKey);
    }
    dismissHint("models");
    await acknowledgeOperation(id);
  }
  async function runAI(kind: "life" | "daily") {
    await work(async () => {
      if (kind === "life" && (!goalsText.trim() || !idealLife.trim()))
        throw new Error("写下想做的事和想过的生活，就可以开始了。");
      if (kind === "daily" && (!activeGoals.length || !dayText.trim()))
        throw new Error("先写个愿望，再聊聊今天做了什么。");
      const id = crypto.randomUUID();
      const input =
        kind === "life"
          ? ({
              goalsText: goalsText.trim(),
              idealLife: idealLife.trim(),
              horizonYears: horizon,
            } satisfies LifePlanInput)
          : {
              text: dayText.trim(),
              day: today,
              profile: profile ?? null,
              goals: activeGoals,
              previousActions: todayEntries.map(
                (entry) =>
                  tasks.find((task) => task.id === entry.taskId)?.title ?? "",
              ),
            };
      await beginAiOperation({ id, kind, inputSnapshot: input });
      await updateAiOperation(id, "running");
      try {
        const initial = await submitOperation(
          kind === "life" ? "/api/life/plan" : "/api/daily/evaluate",
          { operationId: id, ...input },
        );
        const response = await awaitOperation(id, initial);
        if (response.status === "failed") {
          await updateAiOperation(id, "failed", { error: response.error });
          throw new ApiRequestError(response.error ?? "AI 暂时无法评估。", 502);
        }
        if (response.result === undefined) throw new Error("AI 尚未返回结果。");
        await accept(kind, id, response.result);
      } catch (cause) {
        const stored = await db.aiOperations.get(id);
        if (stored?.status === "running")
          await updateAiOperation(
            id,
            cause instanceof ApiRequestError ? "failed" : "unknown",
            { error: cause instanceof Error ? cause.message : "请求未完成。" },
          );
        throw cause;
      }
    });
  }
  async function abandon() {
    if (!pending) return;
    await work(async () => {
      await updateAiOperation(pending.id, "abandoned");
      setMessage("文字还在，可以重新试试。");
    });
  }
  async function recover() {
    if (!pending) return;
    await work(async () => {
      if (pending.status === "received") {
        await accept(
          pending.kind as "life" | "daily",
          pending.id,
          pending.result,
        );
        return;
      }
      const response = await awaitOperation(
        pending.id,
        await getOperation(pending.id),
      );
      if (response.status === "failed") {
        await updateAiOperation(pending.id, "failed", {
          error: response.error,
        });
        throw new Error(response.error);
      }
      await accept(
        pending.kind as "life" | "daily",
        pending.id,
        response.result,
      );
    });
  }
  async function moveItem(id: string, nextX: number, nextY: number) {
    await work(async () => {
      await saveRoomLayout({
        chapterId: chapter.id,
        expectedRevision: room.revision,
        placements: items.map((item) =>
          item.id === id
            ? {
                itemId: id,
                state: "placed",
                x: nextX,
                y: nextY,
                floorLevel: activeFloor,
              }
            : placement(item),
        ),
      });
      setMessage("家具位置已保存。");
    });
  }
  async function buy(catalogId: string) {
    await work(async () => {
      const result = await purchaseItem({
        catalogId,
        operationId: crypto.randomUUID(),
      });
      const def = catalogById.get(catalogId)!;
      dismissHint("prices");
      setMessage(`${def.name}已放入背包 · −${result.spent} 点`);
      setSelectedId(result.item.id);
    });
  }
  async function surface(item: ItemRecord) {
    await work(async () => {
      const state =
        catalogById.get(item.catalogId)?.category === "wallpaper"
          ? "wall"
          : "floor";
      await saveRoomLayout({
        chapterId: chapter.id,
        expectedRevision: room.revision,
        placements: items.map((row) =>
          row.id === item.id
            ? { itemId: row.id, state }
            : row.state === state
              ? { itemId: row.id, state: "inventory" }
              : placement(row),
        ),
      });
      setSelectedId(undefined);
      setMessage("房间材质已保存。");
    });
  }
  async function snapshot() {
    await work(async () => {
      if (!controls.current) throw new Error("请等待房间加载。");
      await completeRoom({
        chapterId: chapter.id,
        expectedRevision: room.revision,
        image: await controls.current.capture(),
      });
      setMessage("房间照片已保存。");
    });
  }
  const nav: [HomeRoute, string, string][] = [
    ["life", "vision", "愿景板"],
    ["goals", "journal", "今日手记"],
    ["shop", "shop", "家具商店"],
    ["furnish", "furnish", "布置房间"],
    ["future", "future", "未来的家"],
    ["archive", "archive", "生活档案"],
    ["gallery", "gallery", "邻居的家"],
    ["wallet", "wallet", "零钱包"],
  ];
  const title = panelNames[panel] ?? "";
  return (
    <div className={`home-game${drag ? " home-game--dragging" : ""}`}>
      <header className="game-hud">
        <a className="game-brand" href="#/space">
          <span className="game-brand__icon">
            <Icon name="home" />
          </span>
          <span>
            理想生活
          </span>
        </a>
        <div className="game-wallet">
          <span className="game-wallet__coin">
            <Icon name="coin" />
          </span>
          <span>
            <small>积分</small>
            <strong>{wallet.spendable.toLocaleString()}</strong>
          </span>
          <button onClick={() => navigate("shop")} className="icon-button" aria-label="打开家具商店">
            <ControlIcon name="plus" />
          </button>
        </div>
      </header>
      <main className="game-main" aria-label="我的三维房间">
        <div className="room-status">
          <div className="room-status__day">
            <span className="day-sun">
              <Icon name="sun" />
            </span>
            <div>
              <small>{chapter.title}</small>
              <strong>第 {dayNumber} 天</strong>
              <span>
                {new Date().toLocaleDateString("zh-CN", {
                  month: "long",
                  day: "numeric",
                  weekday: "short",
                })}
              </span>
            </div>
          </div>
          <button className="room-progress" onClick={() => navigate("goals")}>
            <div>
              <span>今日手记</span>
              <strong>
                +{todayPoints}
                <small> 点</small>
              </strong>
            </div>
            <small>
              {todayEntries.length
                ? `记下了 ${todayEntries.length} 件小事`
                : "想记就写两句"}
              <span>↗</span>
            </small>
          </button>
          {activeFloor === 1 && <button className="room-vision-hint" onClick={() => navigate("life")}>
            <span>✦ 愿景板</span>
            <strong>
              {activeGoals.length
                ? activeGoals
                    .slice(0, 3)
                    .map((goal) => goal.direction)
                    .filter(
                      (value, index, array) => array.indexOf(value) === index,
                    )
                    .join(" · ")
                : "想过怎样的生活？"}
            </strong>
          </button>}
        </div>
        <div className="room-scene-heading">
          <h1>我的房间</h1>
          {activeFloor > 1 && <span>{activeFloor} 层 · {floorName(room, activeFloor)}</span>}
        </div>
        <RoomWorld
          room={room}
          items={items}
          activeFloor={activeFloor}
          editing={editing}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onPlace={moveItem}
          onStation={(station) => navigate(stationRoutes[station])}
          controlsRef={controls}
          onReady={onSceneReady}
          movementEnabled={!open && !drag}
          onFloorChange={setActiveFloor}
          onPlanFloors={() => {
            setFloorChoice(Math.max(2, room.floors ?? 1));
            navigate("furnish");
            window.setTimeout(() => dialog.current?.querySelector(".furnish-shape")?.scrollIntoView({ block: "nearest" }), 100);
          }}
        />
        {!open && <div className="room-walk-pad" role="group" aria-label="小人移动方向">
          {(["up", "left", "down", "right"] as const).map((direction) => (
            <button key={direction} className={`icon-button walk-${direction}`} aria-label={`向${({ up: "上", down: "下", left: "左", right: "右" })[direction]}移动`}
              onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); controls.current?.walk(direction, true); }}
              onPointerUp={() => controls.current?.walk(direction, false)}
              onPointerCancel={() => controls.current?.walk(direction, false)}
              onLostPointerCapture={() => controls.current?.walk(direction, false)}>
              <ControlIcon name={direction} />
            </button>
          ))}
        </div>}
        <div className="room-view-tools">
          <button
            onClick={() => controls.current?.reset()}
            className="icon-button" title="重置视角" aria-label="重置房间视角"
          >
            <ControlIcon name="reset" />
          </button>
          <span />
          <button
            onClick={() => controls.current?.zoom(1)}
            className="icon-button" title="放大" aria-label="放大房间"
          >
            <ControlIcon name="plus" />
          </button>
          <button
            onClick={() => controls.current?.zoom(-1)}
            className="icon-button" title="缩小" aria-label="缩小房间"
          >
            <ControlIcon name="minus" />
          </button>
          <button className="icon-button" title="设置与备份" onClick={() => navigate("settings")} aria-label="设置与备份">
            <Icon name="settings" />
          </button>
          <a href="#/welcome" className="room-return icon-button" aria-label="回到庭院，重播进场动画" title="回到庭院"><ControlIcon name="garden" /></a>
        </div>
        {(!open || editing) && (
          <div className="game-floors" role="group" aria-label="我的楼层">
            {Array.from({ length: room.floors ?? 1 }, (_, i) => (
              <button
                key={i}
                aria-pressed={activeFloor === i + 1}
                aria-label={`${i + 1} 层 · ${floorName(room, i + 1)}`}
                onClick={() => setActiveFloor(i + 1)}
              >
                <b>{i + 1}F</b><span>{floorName(room, i + 1)}</span>
              </button>
            ))}
            {!editing && <button className="floor-plan-button icon-button" onClick={() => navigate("furnish")} aria-label="自定义楼层" title="自定义楼层"><ControlIcon name="plus" /></button>}
          </div>
        )}
        {activeFloor > 1 && !open && !items.some((item) => item.state === "placed" && (item.floorLevel ?? 1) === activeFloor) && (
          <div className="room-diy-note">
            <strong>{floorName(room, activeFloor)}</strong>
            <p>随你布置，也可以留白。</p>
            <button onClick={() => navigate("furnish")}>布置这一层 ↗</button>
          </div>
        )}
        <div className="room-scene-note">
          <span>◇</span>
          {editing
            ? "拖入家具 · 绿色可放 · 松手保存"
            : "方向键走路 · 楼梯上下楼 · 拖动转视角"}
        </div>
      </main>
      <footer className="game-footer">
        <div className="game-footer__caption">
          <span className="green-dot" />
          <span>
            累计 <strong>{wallet.lifetimeGrowth}</strong> 点
          </span>
        </div>
        <nav className="game-toolbar" aria-label="房间中的模块入口">
          {nav.map(([target, icon, label]) => (
            <button
              key={target}
              onClick={() => navigate(target)}
              aria-current={panel === target ? "page" : undefined}
            >
              <Icon name={icon} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      </footer>
      {(message || error) && (
        <div
          className={`game-toast ${error ? "game-toast--error" : ""}`}
          role={error ? "alert" : "status"}
        >
          <span>{error ? "!" : "✦"}</span>
          <p>{error || message}</p>
          <button
            onClick={() => {
              setMessage("");
              setError("");
            }}
            className="icon-button" aria-label="关闭提示"
          >
            <ControlIcon name="close" />
          </button>
        </div>
      )}
      {open && (
        <>
          <div
            className={`room-panel-backdrop ${minimized ? "room-panel-backdrop--minimized" : ""}`}
            onClick={() => {
              if (!busy) navigate("space");
            }}
          />
          <section
            className={`room-panel ${editing ? "room-panel--furnish" : ""} ${minimized ? "room-panel--minimized" : ""} ${drag ? "room-panel--dragging" : ""}`}
            ref={dialog}
            role={minimized ? "region" : "dialog"}
            aria-modal={!minimized && !editing}
            aria-label={title}
            tabIndex={-1}
          >
            <header className="room-panel__header">
              <div>
                <h2>{title}</h2>
              </div>
              <div className="room-panel__actions">
                {editing && (
                  <button
                    onClick={() => setMinimized(!minimized)}
                    className="icon-button" title={minimized ? "展开" : "收起"} aria-label={minimized ? "展开布置面板" : "收起布置面板"}
                  >
                    <ControlIcon name={minimized ? "expand" : "collapse"} />
                  </button>
                )}
                <button
                  onClick={() => navigate("space")}
                  className="icon-button" title="关闭窗口" aria-label={`关闭${title}`}
                >
                  <ControlIcon name="close" />
                </button>
              </div>
            </header>
            <div className="room-panel__body">
              {panel === "life" && (
                <>
                  <p className="panel-intro">
                    写下愿望，AI 帮你理清方向。
                  </p>
                  <div
                    className="vision-horizon"
                    role="group"
                    aria-label="目标期限"
                  >
                    {([1, 2] as const).map((year) => (
                      <button
                        key={year}
                        aria-pressed={horizon === year}
                        onClick={() => changeVision({ horizon: year })}
                        disabled={busy}
                      >
                        {year} 年后
                      </button>
                    ))}
                  </div>
                  <label className="home-field">
                    想做成的事
                    <textarea
                      rows={4}
                      value={goalsText}
                      onChange={(event) =>
                        changeVision({ goalsText: event.target.value })
                      }
                      placeholder="比如：转行做设计，做一本自己的作品集。"
                      maxLength={4000}
                    />
                  </label>
                  <label className="home-field">
                    想过的生活
                    <textarea
                      rows={4}
                      value={idealLife}
                      onChange={(event) =>
                        changeVision({ idealLife: event.target.value })
                      }
                      placeholder="比如：做喜欢的工作，也有时间做饭、晒太阳。"
                      maxLength={4000}
                    />
                  </label>
                  {unresolved ? (
                    <div className="operation-recovery">
                      <p>上次的愿景还在整理中。</p>
                      <button
                        className="home-button home-button--primary"
                        disabled={busy}
                        onClick={recover}
                      >
                        {busy ? "再等一下…" : "看看结果"}
                      </button>
                      <button
                        className="home-button"
                        disabled={busy}
                        onClick={abandon}
                      >
                        重新试试
                      </button>
                    </div>
                  ) : (
                    <button
                      className="home-button home-button--primary home-button--full"
                      onClick={() => runAI("life")}
                      disabled={busy || !goalsText.trim() || !idealLife.trim()}
                    >
                      {busy
                        ? "正在整理…"
                        : profile?.idealSummary
                          ? "更新愿景"
                          : "让 AI 整理愿景"}
                      <span>✦</span>
                    </button>
                  )}
                  {profile?.idealSummary && (
                    <article className="vision-result">
                      <h3>{profile.horizonYears} 年后，你向往的生活</h3>
                      <p>{profile.idealSummary}</p>
                      <small>愿望可以随时改。</small>
                    </article>
                  )}
                  <div className="vision-goals">
                    {activeGoals.map((goal, index) => (
                      <article key={goal.id}>
                        <span className="vision-goal-number">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <div>
                          <h3>{goal.title}</h3>
                          <small>
                            {goal.horizonYears ?? horizon} 年 · 重要度{" "}
                            <strong>{goal.importance}/5</strong>
                          </small>
                          {goal.aiReason && <details className="quiet-details"><summary>为什么这样建议</summary><p>{goal.aiReason}</p></details>}
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              )}
              {panel === "goals" && (
                <>
                  <div className="journal-date">
                    <span>{today.replaceAll("-", " / ")}</span>
                    <strong>今天过得怎么样？</strong>
                  </div>
                  <p className="panel-intro">
                    随便说说，AI 会按你的目标记下积分。
                  </p>
                  {!activeGoals.length && (
                    <div className="journal-setup">
                      <p>写个愿望，让 AI 更懂你。</p>
                      <button
                        className="home-button"
                        onClick={() => navigate("life")}
                      >
                        写个愿望 ↗
                      </button>
                    </div>
                  )}
                  <label className="home-field">
                    今天我做了这些事
                    <textarea
                      rows={6}
                      value={dayText}
                      onChange={(event) => {
                        setDayText(event.target.value);
                        localStorage.setItem(journalKey, event.target.value);
                      }}
                      maxLength={6000}
                      placeholder="比如：做了一页作品集，煮了晚饭，睡了个好觉。"
                    />
                  </label>
                  {unresolved ? (
                    <div className="operation-recovery">
                      <p>上次的手记还在整理中。</p>
                      <button
                        className="home-button home-button--primary"
                        disabled={busy}
                        onClick={recover}
                      >
                        {busy ? "再等一下…" : "看看结果"}
                      </button>
                      <button
                        className="home-button"
                        disabled={busy}
                        onClick={abandon}
                      >
                        重新试试
                      </button>
                    </div>
                  ) : (
                    <button
                      className="home-button home-button--primary home-button--full"
                      disabled={busy || !dayText.trim() || !activeGoals.length}
                      onClick={() => runAI("daily")}
                    >
                      {busy ? "正在读你的手记…" : "交给 AI 记下"}
                      <span>✦</span>
                    </button>
                  )}
                  {!seenHints.points && <FirstUseTip name="积分小提示" onDismiss={() => dismissHint("points")}><p>吃饭、睡个好觉，也有一点小奖励。</p><details className="quiet-details"><summary>积分怎么算</summary><p>{pointsHelp}</p></details></FirstUseTip>}
                  <div className="journal-summary">
                    <span>今日获得</span>
                    <strong>
                      {todayPoints}
                      <small> 点</small>
                    </strong>
                    <span>{todayEntries.length} 件小事</span>
                  </div>
                  <div className="journal-records">
                    {[...todayEntries].reverse().map((entry) => {
                      const task = tasks.find(
                        (task) => task.id === entry.taskId,
                      );
                      const goal = goals.find(
                        (goal) => goal.id === task?.goalId,
                      );
                      return (
                        <article key={entry.id}>
                          <span
                            className={`journal-check ${task?.evaluationCategory === "goal" ? "journal-check--goal" : ""}`}
                          >
                            ✓
                          </span>
                          <div>
                            <h3>{task?.title ?? "历史行动"}</h3>
                            <small>
                              {task?.evaluationCategory === "goal"
                                ? goal?.title
                                : "好好照顾自己"}
                              {task?.importance
                                ? ` · 重要度 ${task.importance}/5`
                                : ""}
                            </small>
                            {task?.aiReason && <details className="quiet-details"><summary>积分说明</summary><p>{task.aiReason}</p></details>}
                          </div>
                          <strong>+{entry.reward}</strong>
                        </article>
                      );
                    })}
                    {!todayEntries.length && (
                      <div className="home-empty">
                        <span>✎</span>
                        <p>想记的时候，写两句就好。</p>
                      </div>
                    )}
                  </div>
                </>
              )}
              {panel === "shop" && (
                <>
                  <div className="shop-welcome">
                    <span>
                      <Icon name="coin" />
                    </span>
                    <div>
                      <p>挑点喜欢的，带回家。</p>
                      <strong>
                        {wallet.spendable} <small>点可用</small>
                      </strong>
                    </div>
                  </div>
                  {!seenHints.prices && <FirstUseTip name="家具小提示" onDismiss={() => dismissHint("prices")}><p>300 点搬家礼，够添置基础家具。</p><details className="quiet-details"><summary>价格说明</summary><p>{pricesHelp}</p></details></FirstUseTip>}
                  <div className="cottage-collection-note">
                    <div><strong>木屋家具集</strong><span>新上架 {cottageFurniture.length} 件 · 木质、布艺与绿植</span></div>
                    <a href="/models/cottage-furniture.glb" download="小屋家具模型合集.glb">下载模型合集 ↗</a>
                  </div>
                  <div className="shop-search-row">
                    <input type="search" aria-label="搜索家具" placeholder="搜索床、沙发、书柜…" value={shopSearch} onChange={event => setShopSearch(event.target.value)} />
                    <select aria-label="家具系列" value={collectionFilter} onChange={event => { setCollectionFilter(event.target.value as FurnitureCollection | 'all'); setFilter('all'); }}>
                      <option value="all">所有系列</option>
                      {furnitureCollections.map(collection => <option key={collection} value={collection}>{collection}</option>)}
                    </select>
                  </div>
                  <div className="home-filters">
                    {categories.map((category) => (
                      <button
                        key={category.id}
                        aria-pressed={filter === category.id}
                        onClick={() => { setFilter(category.id); setCollectionFilter('all'); }}
                      >
                        {category.label}
                      </button>
                    ))}
                  </div>
                  <div className="home-shop-grid">
                    {[...catalog]
                      .sort(
                        (a, b) =>
                          Number(b.id === "bed") - Number(a.id === "bed"),
                      )
                      .filter(
                        (item) => filter === "all" || item.category === filter,
                      )
                      .filter(item => collectionFilter === 'all' || item.collection === collectionFilter)
                      .filter(item => !shopSearch.trim() || `${item.name} ${item.collection ?? ''}`.includes(shopSearch.trim()))
                      .map((item) => {
                        const price = furniturePrice(
                          item,
                          pricingGoals.map((goal) => goal.importance),
                        );
                        const owned = items.filter(
                          (row) => row.catalogId === item.id,
                        ).length;
                        return (
                          <article className="home-shop-item" key={item.id}>
                            <div
                              className={`furniture-art furniture-art--${item.id}`}
                              style={
                                {
                                  "--furniture-color": item.color,
                                  "--furniture-accent": item.accent,
                                } as React.CSSProperties
                              }
                            >
                              <FurniturePreview catalogId={item.id} />
                              {item.id === "bed" && <small>从这里开始</small>}
                            </div>
                            <div>
                              <h3>{item.name}</h3>
                              <p className="shop-item-footprint">{item.collection ?? '基础系列'}{item.width > 0 ? ` · ${item.width} × ${item.height} 格` : ''}</p>
                              {owned > 0 && <p>已有 {owned} 件</p>}
                              <div className="shop-item-price">
                                <strong>
                                  {price}
                                  <small> 点</small>
                                </strong>
                                <button
                                  disabled={busy || wallet.spendable < price}
                                  onClick={() => buy(item.id)}
                                  aria-label={`购买${item.name}`}
                                >
                                  {wallet.spendable < price
                                    ? `还差 ${price - wallet.spendable} 点`
                                    : "买下"}
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                  </div>
                  {!catalog.some(item => (filter === 'all' || item.category === filter) && (collectionFilter === 'all' || item.collection === collectionFilter) && (!shopSearch.trim() || `${item.name} ${item.collection ?? ''}`.includes(shopSearch.trim()))) && <p className="shop-no-results">没有找到这件家具，试试其他名称或系列。</p>}
                  {items.length > 0 && (
                    <button
                      className="home-button home-button--full"
                      onClick={() => navigate("furnish")}
                    >
                      去布置 ↗
                    </button>
                  )}
                </>
              )}
              {panel === "furnish" && (
                <>
                  <p className="panel-intro">
                    拖进房间，松手放好。摆好的家具也能拖动。
                  </p>
                  <div className="furnish-inventory">
                    {items.map((item) => {
                      const def = catalogById.get(item.catalogId);
                      const isSurface = def?.category === "wallpaper" || def?.category === "floor";
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={busy}
                          className={isSurface ? "furnish-surface-card" : "furnish-drag-card"}
                          data-item-id={item.id}
                          aria-label={isSurface ? `应用${def?.name}` : `拖动摆放${def?.name}`}
                          aria-pressed={selectedId === item.id}
                          onPointerDown={(event) => inventoryDrag.start(event, item)}
                          onDragStart={(event) => event.preventDefault()}
                          onClick={() => {
                            if (inventoryDrag.consumeClick(item.id)) return;
                            setSelectedId(item.id);
                            if (isSurface) void surface(item);
                          }}
                        >
                          <span className="furnish-item-picture">
                            <FurniturePreview catalogId={item.catalogId} />
                          </span>
                          <strong>
                            {def?.name}
                            <small>
                              {item.state === "inventory"
                                ? "背包中"
                                : item.state === "placed"
                                  ? `${item.floorLevel ?? 1} 层 · 已摆放`
                                  : "使用中"}
                            </small>
                          </strong>
                          <span className="furnish-drag-hint">{isSurface ? "铺上" : "⠿"}</span>
                        </button>
                      );
                    })}
                  </div>
                  {!items.length && (
                    <div className="home-empty">
                      <p>还没有家具，去逛逛吧。</p>
                      <button
                        className="home-button"
                        onClick={() => navigate("shop")}
                      >
                        逛逛商店 ↗
                      </button>
                    </div>
                  )}
                  {selected && (
                    <div className="furnish-selection">
                      <h3>{catalogById.get(selected.catalogId)?.name}</h3>
                      <p>{selected.state === "placed" ? "拖动它，就能换个位置。" : "拖到喜欢的位置吧。"}</p>
                      {selected.state === "placed" && (
                        <button
                          className="home-button"
                          disabled={busy}
                          onClick={() =>
                            work(async () => {
                              await saveRoomLayout({
                                chapterId: chapter.id,
                                expectedRevision: room.revision,
                                placements: items.map((item) =>
                                  item.id === selected.id
                                    ? { itemId: item.id, state: "inventory" }
                                    : placement(item),
                                ),
                              });
                              setMessage("家具已收回背包。");
                            })
                          }
                        >
                          收回背包
                        </button>
                      )}
                    </div>
                  )}
                  <div className="furnish-shape">
                    <h3>小屋的样子</h3>
                    <p className="floor-help">楼上按需开启，留给你自由布置。</p>
                    <div className="furnish-coordinates">
                      <label>
                        房间大小
                        <select
                          value={sizeChoice}
                          onChange={(event) =>
                            setSizeChoice(event.target.value)
                          }
                        >
                          <option value="8x8">8 × 8 · 小而温暖</option>
                          <option value="12x10">12 × 10 · 刚刚好</option>
                          <option value="16x12">16 × 12 · 更有余裕</option>
                        </select>
                      </label>
                      <label>
                        开启几层
                        <select
                          value={floorChoice}
                          onChange={(event) =>
                            setFloorChoice(Number(event.target.value))
                          }
                        >
                          {[1, 2, 3].map((floor) => (
                            <option key={floor} value={floor}>
                              {floor} 层
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="floor-name-fields">
                      {Array.from({ length: floorChoice }, (_, index) => (
                        <label key={index}>{index + 1} 层的名字
                          <input value={floorNames[index]} maxLength={20} onChange={(event) => setFloorNames((names) => names.map((name, i) => i === index ? event.target.value : name))} />
                        </label>
                      ))}
                    </div>
                    <button
                      className="home-button"
                      disabled={busy}
                      onClick={() =>
                        work(async () => {
                          const [width, height] = sizeChoice
                            .split("x")
                            .map(Number);
                          await saveRoomSettings({
                            chapterId: chapter.id,
                            expectedRevision: room.revision,
                            width,
                            height,
                            floors: floorChoice,
                            floorNames,
                          });
                          setMessage("小屋规划已保存。");
                        })
                      }
                    >
                      保存小屋设置
                    </button>
                  </div>
                  <button
                    className="home-button home-button--full"
                    disabled={busy}
                    onClick={snapshot}
                  >
                    保存一张房间照片 ⌁
                  </button>
                </>
              )}
              {panel === "future" && (
                <>
                  <div className="future-capture">
                    <p>拍张照片，想象未来的家。</p>
                    <button
                      className="home-button"
                      disabled={busy}
                      onClick={snapshot}
                    >
                      保存当前房间照片
                    </button>
                  </div>
                  <FuturePage chapterId={chapter.id} onGenerated={() => dismissHint("models")} />
                </>
              )}
              {panel === "archive" && (
                <ArchivePage
                  datasetId={meta.activeDatasetId}
                  chapterId={chapter.id}
                  room={room}
                  growth={wallet.lifetimeGrowth}
                  spendable={wallet.spendable}
                />
              )}
              {panel === "gallery" && <GalleryPage />}
              {panel === "wallet" && <PocketWallet datasetId={meta.activeDatasetId} />}
              {panel === "settings" && (
                <Suspense fallback={<p>正在打开设置…</p>}>
                  <SettingsPage revision={meta.revision} datasetId={meta.activeDatasetId} />
                </Suspense>
              )}
            </div>
          </section>
        </>
      )}
      {drag && (
        <div className="furniture-drag-cursor" data-valid={drag.valid} data-inside={drag.inside}
          style={{ left: Math.min(Math.max(drag.x, 100), window.innerWidth - 100), top: Math.min(drag.y + 28, window.innerHeight - 90) }}>
          {!drag.inside && <FurniturePreview catalogId={drag.catalogId} />}
          <strong>{drag.name}</strong>
          <span role="status">{drag.valid ? "松手放在这里" : drag.reason || "拖到房间地板上"}</span>
          <small>Esc 取消</small>
        </div>
      )}
    </div>
  );
}
