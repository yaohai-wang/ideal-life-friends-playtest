import { furniturePrice } from "./economy";
import { catalogById } from "../config/catalog";
import {
  db,
  type CompletionRecord,
  type ItemRecord,
  type ItemState,
  type LifeDB,
  type RoomRecord,
  type TaskRecord,
} from "../storage/db";

export class RuleError extends Error {
  name = "RuleError";
}

function localDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function assertReward(reward: number) {
  if (!Number.isInteger(reward) || reward < 0 || reward > 100)
    throw new RuleError("任务积分需要是 0 到 100 的整数。");
}

export async function completeTask(input: {
  taskId: string;
  operationId: string;
  at?: Date;
  database?: LifeDB;
}) {
  const database = input.database ?? db;
  const at = input.at ?? new Date();
  const day = localDate(at);
  return database.transaction(
    "rw",
    [
      database.meta,
      database.tasks,
      database.goals,
      database.completions,
      database.ledger,
      database.wallets,
    ],
    async () => {
      const meta = await database.meta.get("singleton");
      const task = await database.tasks.get(input.taskId);
      if (
        !meta ||
        !task ||
        task.datasetId !== meta.activeDatasetId ||
        task.chapterId !== meta.currentChapterId
      )
        throw new RuleError("当前章节找不到这项行动。");
      assertReward(task.reward);
      const dedupeKey = `${meta.activeDatasetId}:${task.kind === "daily" ? `daily:${task.sourceId}:${day}` : `once:${task.sourceId}`}`;
      const existing = await database.completions
        .where("dedupeKey")
        .equals(dedupeKey)
        .first();
      if (existing)
        return { completion: existing, awarded: 0, alreadyCompleted: true };
      if (task.status === "completed")
        throw new RuleError("这项行动已经完成。");
      const wallet = await database.wallets.get(meta.activeDatasetId);
      if (!wallet) throw new RuleError("积分记录不完整。");
      const now = at.toISOString();
      const completion: CompletionRecord = {
        id: crypto.randomUUID(),
        datasetId: meta.activeDatasetId,
        chapterId: meta.currentChapterId,
        taskId: task.id,
        sourceId: task.sourceId,
        dedupeKey,
        completedAt: now,
        localDate: day,
        reward: task.reward,
        operationId: input.operationId,
      };
      await database.completions.add(completion);
      await database.ledger.add({
        id: crypto.randomUUID(),
        datasetId: meta.activeDatasetId,
        chapterId: meta.currentChapterId,
        operationId: input.operationId,
        type: "reward",
        amount: task.reward,
        referenceId: completion.id,
        createdAt: now,
      });
      await database.wallets.put({
        ...wallet,
        lifetimeGrowth: wallet.lifetimeGrowth + task.reward,
        spendable: wallet.spendable + task.reward,
        revision: wallet.revision + 1,
      });
      if (task.kind === "once") {
        await database.tasks.put({ ...task, status: "completed" });
        const siblings = await database.tasks
          .where("goalId")
          .equals(task.goalId)
          .toArray();
        if (
          siblings.length &&
          siblings.every(
            (sibling) =>
              sibling.kind === "once" &&
              (sibling.id === task.id || sibling.status === "completed"),
          )
        ) {
          const goal = await database.goals.get(task.goalId);
          if (goal) await database.goals.put({ ...goal, status: "completed" });
        }
      }
      await database.meta.put({
        ...meta,
        revision: meta.revision + 1,
        updatedAt: now,
      });
      return { completion, awarded: task.reward, alreadyCompleted: false };
    },
  );
}

export async function purchaseItem(input: {
  catalogId: string;
  operationId: string;
  database?: LifeDB;
}) {
  const database = input.database ?? db;
  const catalogItem = catalogById.get(input.catalogId);
  if (!catalogItem) throw new RuleError("找不到这件物品。");
  return database.transaction(
    "rw",
    database.meta,
    database.wallets,
    database.ledger,
    database.items,
    database.goals,
    async () => {
      const meta = await database.meta.get("singleton");
      if (!meta) throw new RuleError("本地记录尚未初始化。");
      const oldPurchase = await database.ledger
        .where("operationId")
        .equals(input.operationId)
        .first();
      if (oldPurchase) {
        if (oldPurchase.type !== "purchase" || oldPurchase.referenceId === "")
          throw new RuleError("操作标识已用于其他操作。");
        const oldItem = await database.items.get(oldPurchase.referenceId);
        if (!oldItem) throw new RuleError("购买记录与库存不一致。");
        return { item: oldItem, spent: 0, alreadyPurchased: true };
      }
      const wallet = await database.wallets.get(meta.activeDatasetId);
      if (!wallet) throw new RuleError("积分记录不完整。");
      const goals = await database.goals
        .where("chapterId")
        .equals(meta.currentChapterId)
        .filter(
          (goal) => goal.status === "active" && Boolean(goal.horizonYears),
        )
        .toArray();
      const price = furniturePrice(
        catalogItem,
        goals.map((goal) => goal.importance),
      );
      if (wallet.spendable < price)
        throw new RuleError("可用积分不足，暂时不能购买。");
      const now = new Date().toISOString();
      const item: ItemRecord = {
        id: crypto.randomUUID(),
        datasetId: meta.activeDatasetId,
        chapterId: meta.currentChapterId,
        catalogId: catalogItem.id,
        purchaseOperationId: input.operationId,
        state: "inventory",
        acquiredAt: now,
      };
      await database.ledger.add({
        id: crypto.randomUUID(),
        datasetId: meta.activeDatasetId,
        chapterId: meta.currentChapterId,
        operationId: input.operationId,
        type: "purchase",
        amount: -price,
        referenceId: item.id,
        createdAt: now,
      });
      await database.wallets.put({
        ...wallet,
        spendable: wallet.spendable - price,
        revision: wallet.revision + 1,
      });
      await database.items.add(item);
      await database.meta.put({
        ...meta,
        revision: meta.revision + 1,
        updatedAt: now,
      });
      return { item, spent: price, alreadyPurchased: false };
    },
  );
}

export interface ItemPlacement {
  itemId: string;
  state: ItemState;
  x?: number;
  y?: number;
  floorLevel?: number;
}

function overlap(
  a: ItemPlacement,
  b: ItemPlacement,
  aWidth: number,
  aHeight: number,
  bWidth: number,
  bHeight: number,
) {
  return (
    a.x! < b.x! + bWidth &&
    a.x! + aWidth > b.x! &&
    a.y! < b.y! + bHeight &&
    a.y! + aHeight > b.y!
  );
}

export function validatePlacements(
  room: RoomRecord,
  items: ItemRecord[],
  placements: ItemPlacement[],
): void {
  if (
    placements.length !== items.length ||
    new Set(placements.map((entry) => entry.itemId)).size !== items.length
  )
    throw new RuleError("布置清单与当前持有物品不一致，请重新打开房间。");
  const byId = new Map(items.map((item) => [item.id, item]));
  const placed: ItemPlacement[] = [];
  let wallCount = 0;
  let floorCount = 0;
  for (const placement of placements) {
    const owned = byId.get(placement.itemId);
    if (!owned) throw new RuleError("布置清单包含不属于当前章节的物品。");
    const definition = catalogById.get(owned.catalogId);
    if (!definition) throw new RuleError("物品目录不完整。");
    if (placement.state === "wall") {
      if (definition.category !== "wallpaper" || ++wallCount > 1)
        throw new RuleError("一间房只能使用一种已购买墙纸。");
    } else if (placement.state === "floor") {
      if (definition.category !== "floor" || ++floorCount > 1)
        throw new RuleError("一间房只能使用一种已购买地板。");
    } else if (placement.state === "placed") {
      if (
        definition.category === "wallpaper" ||
        definition.category === "floor"
      )
        throw new RuleError("墙纸和地板只能用于对应位置。");
      if (
        !Number.isInteger(placement.floorLevel ?? 1) ||
        (placement.floorLevel ?? 1) < 1 ||
        (placement.floorLevel ?? 1) > (room.floors ?? 1)
      )
        throw new RuleError("物品所在楼层无效。");
      if (
        !Number.isInteger(placement.x) ||
        !Number.isInteger(placement.y) ||
        placement.x! < 0 ||
        placement.y! < 0 ||
        placement.x! + definition.width > room.width ||
        placement.y! + definition.height > room.height
      )
        throw new RuleError("物品超出了房间边界。");
      for (const other of placed) {
        const otherDefinition = catalogById.get(
          byId.get(other.itemId)!.catalogId,
        )!;
        if (
          (placement.floorLevel ?? 1) === (other.floorLevel ?? 1) &&
          overlap(
            placement,
            other,
            definition.width,
            definition.height,
            otherDefinition.width,
            otherDefinition.height,
          )
        )
          throw new RuleError("这个位置已有其他物品。");
      }
      placed.push(placement);
    } else if (placement.state !== "inventory")
      throw new RuleError("未知的物品位置。");
  }
}

export async function saveRoomLayout(input: {
  chapterId: string;
  expectedRevision: number;
  placements: ItemPlacement[];
  database?: LifeDB;
}) {
  const database = input.database ?? db;
  return database.transaction(
    "rw",
    database.meta,
    database.rooms,
    database.items,
    async () => {
      const meta = await database.meta.get("singleton");
      const room = await database.rooms
        .where("chapterId")
        .equals(input.chapterId)
        .first();
      if (
        !meta ||
        !room ||
        meta.currentChapterId !== input.chapterId ||
        room.datasetId !== meta.activeDatasetId
      )
        throw new RuleError("当前房间已改变，请重新打开。");
      if (room.revision !== input.expectedRevision)
        throw new RuleError("房间已在其他页面修改，请重新打开后再保存。");
      const items = await database.items
        .where("chapterId")
        .equals(input.chapterId)
        .toArray();
      validatePlacements(room, items, input.placements);
      const byId = new Map(items.map((item) => [item.id, item]));
      for (const placement of input.placements) {
        await database.items.put({
          ...byId.get(placement.itemId)!,
          state: placement.state,
          x: placement.state === "placed" ? placement.x : undefined,
          y: placement.state === "placed" ? placement.y : undefined,
          floorLevel:
            placement.state === "placed"
              ? (placement.floorLevel ?? 1)
              : undefined,
        });
      }
      const now = new Date().toISOString();
      const updated = {
        ...room,
        revision: room.revision + 1,
        updatedAt: now,
        wallItemId: input.placements.find((entry) => entry.state === "wall")
          ?.itemId,
        floorItemId: input.placements.find((entry) => entry.state === "floor")
          ?.itemId,
      };
      await database.rooms.put(updated);
      await database.meta.put({
        ...meta,
        revision: meta.revision + 1,
        updatedAt: now,
      });
      return updated;
    },
  );
}

export async function changeRoomShape(input: {
  chapterId: string;
  expectedRevision: number;
  width: number;
  height: number;
  floors: number;
  database?: LifeDB;
}) {
  const database = input.database ?? db;
  if (
    ![
      [8, 8],
      [12, 10],
      [16, 12],
    ].some(
      ([width, height]) => width === input.width && height === input.height,
    ) ||
    !Number.isInteger(input.floors) ||
    input.floors < 1 ||
    input.floors > 3
  )
    throw new RuleError("请选择可用的房间尺寸和楼层。");
  return database.transaction(
    "rw",
    database.meta,
    database.rooms,
    database.items,
    async () => {
      const meta = await database.meta.get("singleton");
      const room = await database.rooms
        .where("chapterId")
        .equals(input.chapterId)
        .first();
      if (
        !meta ||
        !room ||
        meta.currentChapterId !== input.chapterId ||
        room.datasetId !== meta.activeDatasetId
      )
        throw new RuleError("当前房间已改变，请重新打开。");
      if (room.revision !== input.expectedRevision)
        throw new RuleError("房间已在其他页面修改，请重新打开后再保存。");
      const items = await database.items
        .where("chapterId")
        .equals(input.chapterId)
        .toArray();
      const placements = items.map((item) => ({
        itemId: item.id,
        state: item.state,
        x: item.x,
        y: item.y,
        floorLevel: item.floorLevel,
      }));
      try {
        validatePlacements(
          {
            ...room,
            width: input.width,
            height: input.height,
            floors: input.floors,
          },
          items,
          placements,
        );
      } catch (cause) {
        throw new RuleError(
          `现有家具无法放进所选房间：${cause instanceof Error ? cause.message : "请先调整布置。"}`,
        );
      }
      const now = new Date().toISOString();
      const updated = {
        ...room,
        width: input.width,
        height: input.height,
        floors: input.floors,
        revision: room.revision + 1,
        completedAt: undefined,
        updatedAt: now,
      };
      await database.rooms.put(updated);
      await database.meta.put({
        ...meta,
        revision: meta.revision + 1,
        updatedAt: now,
      });
      return updated;
    },
  );
}

export function inheritanceLimit(itemCount: number): number {
  if (!Number.isSafeInteger(itemCount) || itemCount < 0)
    throw new RuleError("物品件数无效。");
  return Math.floor(itemCount * 0.1);
}

export async function verifyLedger(database: LifeDB = db) {
  const meta = await database.meta.get("singleton");
  if (!meta) throw new RuleError("本地记录尚未初始化。");
  const wallet = await database.wallets.get(meta.activeDatasetId);
  const entries = await database.ledger
    .where("datasetId")
    .equals(meta.activeDatasetId)
    .toArray();
  if (!wallet) throw new RuleError("积分记录不完整。");
  const growth = entries
    .filter((entry) => entry.type === "reward")
    .reduce((sum, entry) => sum + entry.amount, 0);
  const spendable = entries.reduce((sum, entry) => sum + entry.amount, 0);
  return {
    valid: wallet.lifetimeGrowth === growth && wallet.spendable === spendable,
    growth,
    spendable,
  };
}
