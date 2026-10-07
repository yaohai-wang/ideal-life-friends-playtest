import JSZip from "jszip";
import { catalogById } from "../config/catalog";
import {
  db,
  type AppMeta,
  type ChapterRecord,
  type ChapterTransitionRecord,
  type CompletionRecord,
  type DraftRecord,
  type FutureHomeRecord,
  type GoalRecord,
  type ImageRecord,
  type ItemRecord,
  type LedgerRecord,
  type LifeDB,
  type LifeProfile,
  type RoomRecord,
  type RoomSnapshot,
  type TaskRecord,
  type WalletRecord,
  type PocketEntryRecord,
  type PocketGoalRecord,
} from "../storage/db";
import { RuleError } from "./actions";
import { validPocketEntry, validPocketGoal } from "./pocket-wallet";

const MAX_BACKUP_BYTES = 100 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 250 * 1024 * 1024;
const VERSION = 1;

export interface BackupData {
  meta: AppMeta;
  chapters: ChapterRecord[];
  profiles: LifeProfile[];
  goals: GoalRecord[];
  tasks: TaskRecord[];
  completions: CompletionRecord[];
  ledger: LedgerRecord[];
  wallets: WalletRecord[];
  items: ItemRecord[];
  rooms: RoomRecord[];
  snapshots: RoomSnapshot[];
  images: Omit<ImageRecord, "blob">[];
  futures: FutureHomeRecord[];
  drafts: DraftRecord[];
  transitions: ChapterTransitionRecord[];
  pocketEntries?: PocketEntryRecord[];
  pocketGoals?: PocketGoalRecord[];
}

interface ImageManifest {
  id: string;
  path: string;
  mimeType: string;
  size: number;
  sha256: string;
}
interface Manifest {
  format: "ideal-life-backup";
  version: number;
  exportedAt: string;
  chapterCount: number;
  imageCount: number;
  dataSha256: string;
  images: ImageManifest[];
}
export interface BackupPreview {
  manifest: Manifest;
  data: BackupData;
  imageBlobs: Map<string, Blob>;
}

async function sha256(data: ArrayBuffer | Uint8Array) {
  const buffer = data instanceof Uint8Array ? data : new Uint8Array(data);
  const hash = await crypto.subtle.digest("SHA-256", buffer as BufferSource);
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function requireCondition(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new RuleError(message);
}
function uniqueIds(rows: { id: string }[], name: string) {
  requireCondition(
    rows.every((row) => row && typeof row.id === "string") &&
      new Set(rows.map((row) => row.id)).size === rows.length,
    `${name} 存在重复或无效 ID。`,
  );
}

export function validateBackupData(data: BackupData, images: ImageManifest[]) {
  requireCondition(
    data && data.meta && typeof data.meta.activeDatasetId === "string",
    "备份缺少当前数据集。",
  );
  const datasetId = data.meta.activeDatasetId;
  const tables = [
    "chapters",
    "profiles",
    "goals",
    "tasks",
    "completions",
    "ledger",
    "wallets",
    "items",
    "rooms",
    "snapshots",
    "images",
    "futures",
    "drafts",
    "transitions",
  ] as const;
  for (const name of tables) {
    const rows = data[name];
    requireCondition(Array.isArray(rows), `备份缺少 ${name} 数据。`);
    uniqueIds(rows, name);
    requireCondition(
      rows.every((row) => row.datasetId === datasetId),
      `${name} 的数据集归属不一致。`,
    );
  }
  for (const name of ["pocketEntries", "pocketGoals"] as const) {
    const rows = data[name] ?? [];
    requireCondition(Array.isArray(rows), `备份 ${name} 格式无效。`);
    uniqueIds(rows, name);
    requireCondition(rows.every((row) => row.datasetId === datasetId), "零钱包的数据集归属不一致。");
  }
  const pocketEntries = data.pocketEntries ?? [];
  const pocketGoals = data.pocketGoals ?? [];
  requireCondition(pocketEntries.every(validPocketEntry) &&
    Number.isSafeInteger(pocketEntries.reduce((sum, entry) => sum + entry.amountCents, 0)), "零钱包账目格式无效。");
  uniqueIds(pocketEntries.map((entry) => ({ id: entry.operationId })), "零钱包操作记录");
  requireCondition(pocketGoals.length <= 1 && pocketGoals.every((goal) => goal.id === datasetId && validPocketGoal(goal)), "零钱包存钱目标无效。");
  requireCondition(
    data.chapters.length > 0 &&
      data.chapters.filter((chapter) => chapter.status === "current").length ===
        1,
    "备份的当前章节不完整。",
  );
  requireCondition(
    data.chapters.some(
      (chapter) =>
        chapter.id === data.meta.currentChapterId &&
        chapter.status === "current",
    ),
    "备份当前章节指向无效。",
  );
  requireCondition(
    data.wallets.length === 1 && data.wallets[0].id === datasetId,
    "备份积分记录不完整。",
  );
  const reward = data.ledger
    .filter((entry) => entry.type === "reward")
    .reduce((sum, entry) => sum + entry.amount, 0);
  const balance = data.ledger.reduce((sum, entry) => sum + entry.amount, 0);
  requireCondition(
    data.wallets[0].lifetimeGrowth === reward &&
      data.wallets[0].spendable === balance,
    "备份积分账目不一致。",
  );
  uniqueIds(
    data.ledger.map((entry) => ({ id: entry.operationId })),
    "操作账目",
  );
  uniqueIds(
    data.completions.map((entry) => ({ id: entry.dedupeKey })),
    "任务去重记录",
  );
  const chapterIds = new Set(data.chapters.map((chapter) => chapter.id));
  const goalIds = new Set(data.goals.map((goal) => goal.id));
  const taskIds = new Set(data.tasks.map((task) => task.id));
  const itemIds = new Set(data.items.map((item) => item.id));
  const snapshotIds = new Set(data.snapshots.map((snapshot) => snapshot.id));
  const imageIds = new Set(data.images.map((image) => image.id));
  for (const name of [
    "profiles",
    "goals",
    "tasks",
    "completions",
    "ledger",
    "items",
    "rooms",
    "snapshots",
    "futures",
  ] as const)
    requireCondition(
      data[name].every((row) => chapterIds.has(row.chapterId)),
      `${name} 引用了不存在的章节。`,
    );
  requireCondition(
    data.rooms.length === data.chapters.length &&
      data.chapters.every(
        (chapter) =>
          data.rooms.filter((room) => room.chapterId === chapter.id).length ===
          1,
      ),
    "章节与房间关系不完整。",
  );
  const roomByChapter = new Map(
    data.rooms.map((room) => [room.chapterId, room]),
  );
  const validSize = (width: number, height: number) =>
    [
      [8, 8],
      [12, 10],
      [16, 12],
    ].some(([w, h]) => width === w && height === h);
  requireCondition(
    data.rooms.every(
      (room) =>
        validSize(room.width, room.height) &&
        Number.isInteger(room.floors ?? 1) &&
        (room.floors ?? 1) >= 1 &&
        (room.floors ?? 1) <= 3 &&
        (room.floorNames === undefined ||
          (Array.isArray(room.floorNames) && room.floorNames.length >= 1 && room.floorNames.length <= 3 &&
            room.floorNames.every((name) => typeof name === "string" && name.trim().length > 0 && name.length <= 20))),
    ),
    "房间尺寸或楼层无效。",
  );
  requireCondition(
    data.items.every((item) => {
      if (item.state !== "placed") return true;
      const room = roomByChapter.get(item.chapterId);
      const definition = catalogById.get(item.catalogId);
      return (
        room &&
        definition &&
        Number.isInteger(item.x) &&
        Number.isInteger(item.y) &&
        item.x! >= 0 &&
        item.y! >= 0 &&
        item.x! + definition.width <= room.width &&
        item.y! + definition.height <= room.height &&
        Number.isInteger(item.floorLevel ?? 1) &&
        (item.floorLevel ?? 1) >= 1 &&
        (item.floorLevel ?? 1) <= (room.floors ?? 1)
      );
    }),
    "物品位置或楼层无效。",
  );
  requireCondition(
    data.snapshots.every(
      (snapshot) =>
        validSize(snapshot.width, snapshot.height) &&
        Number.isInteger(snapshot.floors ?? 1) &&
        (snapshot.floors ?? 1) >= 1 &&
        (snapshot.floors ?? 1) <= 3 &&
        snapshot.items.every(
          (item) =>
            item.state !== "placed" ||
            (Number.isInteger(item.floorLevel ?? 1) &&
              (item.floorLevel ?? 1) >= 1 &&
              (item.floorLevel ?? 1) <= (snapshot.floors ?? 1)),
        ),
    ),
    "房间快照规格无效。",
  );
  requireCondition(
    data.tasks.every((task) => goalIds.has(task.goalId)),
    "行动引用了不存在的目标。",
  );
  requireCondition(
    data.completions.every(
      (entry) =>
        taskIds.has(entry.taskId) &&
        entry.dedupeKey.startsWith(`${datasetId}:`),
    ),
    "完成记录关系不完整。",
  );
  requireCondition(
    data.ledger.every((entry) =>
      entry.type === "starter"
        ? entry.referenceId === datasetId && entry.amount === 300
        : entry.type === "reward"
          ? data.completions.some(
              (completion) => completion.id === entry.referenceId,
            )
          : itemIds.has(entry.referenceId),
    ),
    "积分账目引用不完整。",
  );
  requireCondition(
    data.items.every((item) =>
      data.ledger.some(
        (entry) =>
          entry.type === "purchase" &&
          entry.referenceId === item.id &&
          entry.operationId === item.purchaseOperationId,
      ),
    ),
    "物品与购买记录不一致。",
  );
  requireCondition(
    data.rooms.every(
      (room) =>
        (!room.wallItemId || itemIds.has(room.wallItemId)) &&
        (!room.floorItemId || itemIds.has(room.floorItemId)),
    ),
    "房间装饰引用不完整。",
  );
  requireCondition(
    data.snapshots.every(
      (snapshot) =>
        imageIds.has(snapshot.imageId) &&
        snapshot.items.every((item) => itemIds.has(item.id)),
    ),
    "房间快照或图片引用不完整。",
  );
  requireCondition(
    data.futures.every(
      (future) =>
        snapshotIds.has(future.snapshotId) && imageIds.has(future.imageId),
    ),
    "Future Home 图片引用不完整。",
  );
  requireCondition(
    data.chapters.every(
      (chapter) => !chapter.coverImageId || imageIds.has(chapter.coverImageId),
    ),
    "章节封面图片缺失。",
  );
  requireCondition(
    data.transitions.every(
      (entry) =>
        chapterIds.has(entry.fromChapterId) &&
        chapterIds.has(entry.toChapterId) &&
        entry.itemIds.every((id) => itemIds.has(id)) &&
        entry.carriedGoalIds.every((id) => goalIds.has(id)),
    ),
    "章节过渡记录不完整。",
  );
  uniqueIds(images, "图片清单");
  requireCondition(
    images.length === data.images.length &&
      images.every(
        (entry) =>
          imageIds.has(entry.id) &&
          data.images.some(
            (image) =>
              image.id === entry.id &&
              image.size === entry.size &&
              image.mimeType === entry.mimeType,
          ),
      ),
    "图片清单与数据不一致。",
  );
}

export async function exportBackup(database: LifeDB = db) {
  const { data, binaryImages } = await database.transaction(
    "r",
    [
      database.meta,
      database.chapters,
      database.profiles,
      database.goals,
      database.tasks,
      database.completions,
      database.ledger,
      database.wallets,
      database.items,
      database.rooms,
      database.snapshots,
      database.images,
      database.futures,
      database.drafts,
      database.transitions,
      database.pocketEntries,
      database.pocketGoals,
    ],
    async () => {
      const meta = await database.meta.get("singleton");
      if (!meta) throw new RuleError("本地记录尚未初始化。");
      const datasetId = meta.activeDatasetId;
      const [
        chapters,
        profiles,
        goals,
        tasks,
        completions,
        ledger,
        wallets,
        items,
        rooms,
        snapshots,
        imageRows,
        futures,
        drafts,
        transitions,
        pocketEntries,
        pocketGoals,
      ] = await Promise.all([
        database.chapters.where("datasetId").equals(datasetId).toArray(),
        database.profiles.where("datasetId").equals(datasetId).toArray(),
        database.goals.where("datasetId").equals(datasetId).toArray(),
        database.tasks.where("datasetId").equals(datasetId).toArray(),
        database.completions.where("datasetId").equals(datasetId).toArray(),
        database.ledger.where("datasetId").equals(datasetId).toArray(),
        database.wallets.where("datasetId").equals(datasetId).toArray(),
        database.items.where("datasetId").equals(datasetId).toArray(),
        database.rooms.where("datasetId").equals(datasetId).toArray(),
        database.snapshots.where("datasetId").equals(datasetId).toArray(),
        database.images.where("datasetId").equals(datasetId).toArray(),
        database.futures.where("datasetId").equals(datasetId).toArray(),
        database.drafts.where("datasetId").equals(datasetId).toArray(),
        database.transitions.where("datasetId").equals(datasetId).toArray(),
        database.pocketEntries.where("datasetId").equals(datasetId).toArray(),
        database.pocketGoals.where("datasetId").equals(datasetId).toArray(),
      ]);
      const data: BackupData = {
        meta,
        chapters,
        profiles,
        goals,
        tasks,
        completions,
        ledger,
        wallets,
        items,
        rooms,
        snapshots,
        images: imageRows.map(({ blob, ...rest }) => rest),
        futures,
        drafts,
        transitions,
        pocketEntries,
        pocketGoals,
      };
      return { data, binaryImages: imageRows };
    },
  );
  const zip = new JSZip();
  const manifestImages: ImageManifest[] = [];
  for (const image of binaryImages) {
    const bytes = new Uint8Array(await image.blob.arrayBuffer());
    const path = `images/${image.id}.bin`;
    manifestImages.push({
      id: image.id,
      path,
      mimeType: image.mimeType,
      size: bytes.length,
      sha256: await sha256(bytes),
    });
    zip.file(path, bytes);
  }
  validateBackupData(data, manifestImages);
  const after = await database.meta.get("singleton");
  requireCondition(
    after?.activeDatasetId === data.meta.activeDatasetId &&
      after.revision === data.meta.revision,
    "导出期间记录发生变化，请重新导出。",
  );
  const json = JSON.stringify(data);
  const manifest: Manifest = {
    format: "ideal-life-backup",
    version: VERSION,
    exportedAt: new Date().toISOString(),
    chapterCount: data.chapters.length,
    imageCount: manifestImages.length,
    dataSha256: await sha256(new TextEncoder().encode(json)),
    images: manifestImages,
  };
  zip.file("data.json", json);
  zip.file("manifest.json", JSON.stringify(manifest));
  return {
    blob: await zip.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    }),
    manifest,
  };
}

export async function inspectBackup(file: Blob): Promise<BackupPreview> {
  requireCondition(
    file.size > 0 && file.size <= MAX_BACKUP_BYTES,
    "备份文件过大或为空。",
  );
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new RuleError("备份 ZIP 无法打开。");
  }
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  requireCondition(entries.length <= 10000, "备份文件条目过多。");
  const sizes = entries.map(
    (entry) =>
      (entry as unknown as { _data?: { uncompressedSize?: number } })._data
        ?.uncompressedSize,
  );
  requireCondition(
    sizes.every((size) => Number.isSafeInteger(size) && size! >= 0),
    "备份 ZIP 的大小信息无效。",
  );
  const unpacked = sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0);
  requireCondition(unpacked <= MAX_UNPACKED_BYTES, "备份解压后的内容过大。");
  const manifestFile = zip.file("manifest.json");
  const dataFile = zip.file("data.json");
  requireCondition(manifestFile && dataFile, "备份缺少描述文件或数据。");
  let manifest: Manifest;
  let data: BackupData;
  let dataText: string;
  try {
    manifest = JSON.parse(await manifestFile.async("string"));
    dataText = await dataFile.async("string");
    data = JSON.parse(dataText);
  } catch {
    throw new RuleError("备份数据无法解析。");
  }
  requireCondition(
    manifest.format === "ideal-life-backup" &&
      manifest.version === VERSION &&
      Array.isArray(manifest.images),
    "备份版本不支持。",
  );
  requireCondition(
    (await sha256(new TextEncoder().encode(dataText))) === manifest.dataSha256,
    "备份数据校验失败。",
  );
  validateBackupData(data, manifest.images);
  requireCondition(
    manifest.chapterCount === data.chapters.length &&
      manifest.imageCount === data.images.length,
    "备份数量摘要不一致。",
  );
  const imageBlobs = new Map<string, Blob>();
  for (const entry of manifest.images) {
    requireCondition(
      entry.path === `images/${entry.id}.bin` &&
        /^image\/(png|jpeg|webp)$/.test(entry.mimeType),
      "图片格式或路径无效。",
    );
    const imageFile = zip.file(entry.path);
    requireCondition(imageFile, "备份缺少必要图片。");
    const bytes = await imageFile.async("uint8array");
    requireCondition(
      bytes.length === entry.size && (await sha256(bytes)) === entry.sha256,
      "备份图片校验失败。",
    );
    const blob = new Blob([bytes as BlobPart], { type: entry.mimeType });
    try {
      const bitmap = await createImageBitmap(blob);
      bitmap.close();
    } catch {
      throw new RuleError("备份图片无法解码。");
    }
    imageBlobs.set(entry.id, blob);
  }
  return { manifest, data, imageBlobs };
}

function remapBackup(preview: BackupPreview) {
  const source = preview.data;
  const oldDatasetId = source.meta.activeDatasetId;
  const datasetId = crypto.randomUUID();
  const ids = (rows: { id: string }[]) =>
    new Map(rows.map((row) => [row.id, crypto.randomUUID()]));
  const chapter = ids(source.chapters);
  const profile = ids(source.profiles);
  const goal = ids(source.goals);
  const task = ids(source.tasks);
  const completion = ids(source.completions);
  const item = ids(source.items);
  const snapshot = ids(source.snapshots);
  const image = ids(source.images);
  const op = new Map(
    source.ledger.map((entry) => [entry.operationId, crypto.randomUUID()]),
  );
  const get = (map: Map<string, string>, id: string) => {
    const mapped = map.get(id);
    if (!mapped) throw new RuleError("备份引用无法映射。");
    return mapped;
  };
  const ch = (id: string) => get(chapter, id);
  const embeddedProfile = (value: LifeProfile): LifeProfile => ({
    ...value,
    id: profile.get(value.id) ?? crypto.randomUUID(),
    datasetId,
    chapterId: ch(value.chapterId),
    directions: [...value.directions],
  });
  const data: BackupData = {
    meta: {
      ...source.meta,
      activeDatasetId: datasetId,
      currentChapterId: ch(source.meta.currentChapterId),
    },
    chapters: source.chapters.map((row) => ({
      ...row,
      id: ch(row.id),
      datasetId,
      profileSnapshot: row.profileSnapshot
        ? embeddedProfile(row.profileSnapshot)
        : undefined,
      coverImageId: row.coverImageId ? get(image, row.coverImageId) : undefined,
    })),
    profiles: source.profiles.map(embeddedProfile),
    goals: source.goals.map((row) => ({
      ...row,
      id: get(goal, row.id),
      datasetId,
      chapterId: ch(row.chapterId),
    })),
    tasks: source.tasks.map((row) => ({
      ...row,
      id: get(task, row.id),
      datasetId,
      chapterId: ch(row.chapterId),
      goalId: get(goal, row.goalId),
    })),
    completions: source.completions.map((row) => ({
      ...row,
      id: get(completion, row.id),
      datasetId,
      chapterId: ch(row.chapterId),
      taskId: get(task, row.taskId),
      dedupeKey: row.dedupeKey.replace(`${oldDatasetId}:`, `${datasetId}:`),
      operationId: get(op, row.operationId),
    })),
    ledger: source.ledger.map((row) => ({
      ...row,
      id: crypto.randomUUID(),
      datasetId,
      chapterId: ch(row.chapterId),
      operationId: get(op, row.operationId),
      referenceId:
        row.type === "starter"
          ? datasetId
          : row.type === "reward"
            ? get(completion, row.referenceId)
            : get(item, row.referenceId),
    })),
    wallets: source.wallets.map((row) => ({
      ...row,
      id: datasetId,
      datasetId,
    })),
    items: source.items.map((row) => ({
      ...row,
      id: get(item, row.id),
      datasetId,
      chapterId: ch(row.chapterId),
      purchaseOperationId: get(op, row.purchaseOperationId),
    })),
    rooms: source.rooms.map((row) => ({
      ...row,
      id: crypto.randomUUID(),
      datasetId,
      chapterId: ch(row.chapterId),
      wallItemId: row.wallItemId ? get(item, row.wallItemId) : undefined,
      floorItemId: row.floorItemId ? get(item, row.floorItemId) : undefined,
    })),
    snapshots: source.snapshots.map((row) => ({
      ...row,
      id: get(snapshot, row.id),
      datasetId,
      chapterId: ch(row.chapterId),
      items: row.items.map((entry) => ({ ...entry, id: get(item, entry.id) })),
      profile: row.profile ? embeddedProfile(row.profile) : null,
      imageId: get(image, row.imageId),
    })),
    images: source.images.map((row) => ({
      ...row,
      id: get(image, row.id),
      datasetId,
    })),
    futures: source.futures.map((row) => ({
      ...row,
      id: crypto.randomUUID(),
      datasetId,
      chapterId: ch(row.chapterId),
      snapshotId: get(snapshot, row.snapshotId),
      imageId: get(image, row.imageId),
    })),
    drafts: source.drafts.map((row) => ({
      ...row,
      id: crypto.randomUUID(),
      datasetId,
    })),
    pocketEntries: (source.pocketEntries ?? []).map((row) => ({
      ...row, id: crypto.randomUUID(), datasetId, operationId: crypto.randomUUID(),
    })),
    pocketGoals: (source.pocketGoals ?? []).map((row) => ({ ...row, id: datasetId, datasetId })),
    transitions: source.transitions.map((row) => ({
      ...row,
      id: crypto.randomUUID(),
      datasetId,
      fromChapterId: ch(row.fromChapterId),
      toChapterId: ch(row.toChapterId),
      itemIds: row.itemIds.map((id) => get(item, id)),
      carriedGoalIds: row.carriedGoalIds.map((id) => get(goal, id)),
    })),
  };
  const images = source.images.map((row) => ({
    ...data.images.find((entry) => entry.id === get(image, row.id))!,
    blob: preview.imageBlobs.get(row.id)!,
  }));
  return { data, images, datasetId };
}

const datasetTables = [
  "chapters",
  "profiles",
  "goals",
  "tasks",
  "completions",
  "ledger",
  "wallets",
  "items",
  "rooms",
  "snapshots",
  "images",
  "futures",
  "drafts",
  "transitions",
  "pocketEntries",
  "pocketGoals",
] as const;
export async function cleanupDataset(datasetId: string, database: LifeDB = db) {
  await database.transaction(
    "rw",
    [database.datasets, ...datasetTables.map((name) => database[name])],
    async () => {
      for (const name of datasetTables)
        await database[name].where("datasetId").equals(datasetId).delete();
      await database.datasets.delete(datasetId);
    },
  );
}

export async function restoreBackup(
  preview: BackupPreview,
  expectedRevision: number,
  database: LifeDB = db,
  options?: { onStagedTable?: (name: string) => void },
) {
  validateBackupData(preview.data, preview.manifest.images);
  const before = await database.meta.get("singleton");
  requireCondition(
    before && before.revision === expectedRevision,
    "当前记录已改变，请重新确认恢复。",
  );
  if (navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate();
    if (estimate.quota !== undefined && estimate.usage !== undefined) {
      const imageBytes = preview.manifest.images.reduce(
        (sum, entry) => sum + entry.size,
        0,
      );
      const required = Math.ceil(
        imageBytes * 1.3 + JSON.stringify(preview.data).length * 2,
      );
      requireCondition(
        estimate.quota - estimate.usage >= required,
        "浏览器剩余空间不足，当前记录没有被替换。",
      );
    }
  }
  const restored = remapBackup(preview);
  const data = restored.data;
  try {
    await database.transaction(
      "rw",
      [database.datasets, ...datasetTables.map((name) => database[name])],
      async () => {
        await database.datasets.add({
          id: restored.datasetId,
          createdAt: new Date().toISOString(),
          schemaVersion: 1,
        });
        for (const name of datasetTables) {
          if (name === "images") await database.images.bulkAdd(restored.images);
          else if (data[name]?.length)
            await (
              database[name] as unknown as {
                bulkAdd(rows: unknown[]): Promise<unknown>;
              }
            ).bulkAdd(data[name] as unknown[]);
          options?.onStagedTable?.(name);
        }
      },
    );
    for (const name of datasetTables) {
      const count = await database[name]
        .where("datasetId")
        .equals(restored.datasetId)
        .count();
      requireCondition(count === (data[name]?.length ?? 0), "恢复数据写入不完整。");
    }
    await database.transaction("rw", database.meta, async () => {
      const current = await database.meta.get("singleton");
      requireCondition(
        current &&
          current.activeDatasetId === before.activeDatasetId &&
          current.revision === expectedRevision,
        "恢复期间当前记录已改变，请重新确认。",
      );
      await database.meta.put({
        ...data.meta,
        id: "singleton",
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      });
    });
  } catch (cause) {
    await cleanupDataset(restored.datasetId, database).catch(() => undefined);
    throw cause;
  }
  await cleanupDataset(before.activeDatasetId, database).catch(() => undefined);
  return {
    chapterCount: data.chapters.length,
    imageCount: data.images.length,
    growth: data.wallets[0].lifetimeGrowth,
    spendable: data.wallets[0].spendable,
  };
}
