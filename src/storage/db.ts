import Dexie, { type EntityTable, type Table } from "dexie";

export type TaskKind = "once" | "daily";
export type ItemState = "inventory" | "placed" | "wall" | "floor";

export interface AppMeta {
  id: "singleton";
  activeDatasetId: string;
  currentChapterId: string;
  onboardingStep: number;
  onboardingDone: boolean;
  revision: number;
  updatedAt: string;
}

export interface DatasetRecord {
  id: string;
  createdAt: string;
  schemaVersion: number;
}
export interface ChapterRecord {
  id: string;
  datasetId: string;
  title: string;
  startedAt: string;
  endedAt?: string;
  status: "current" | "archived";
  profileSnapshot?: LifeProfile;
  coverImageId?: string;
}
export interface LifeProfile {
  id: string;
  datasetId: string;
  chapterId: string;
  directions: string[];
  description: string;
  background: string;
  availableTime: string;
  difficulty: string;
  values: string;
  habits: string;
  socialPreference: string;
  desiredFeeling: string;
  updatedAt: string;
  horizonYears?: 1 | 2;
  idealSummary?: string;
  goalsText?: string;
}
export interface GoalRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  sourceId: string;
  title: string;
  direction: string;
  importance: number;
  urgency: number;
  difficulty: number;
  dueDate?: string;
  status: "draft" | "active" | "completed";
  priority?: number;
  suggestionVersion?: number;
  aiReason?: string;
  horizonYears?: 1 | 2;
  createdAt: string;
}
export interface TaskRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  goalId: string;
  sourceId: string;
  title: string;
  kind: TaskKind;
  reward: number;
  status: "active" | "completed";
  importance?: number;
  evaluationCategory?: string;
  aiReason?: string;
  reportOperationId?: string;
  createdAt: string;
}
export interface CompletionRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  taskId: string;
  sourceId: string;
  dedupeKey: string;
  completedAt: string;
  localDate: string;
  reward: number;
  operationId: string;
}
export interface LedgerRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  operationId: string;
  type: "reward" | "purchase" | "starter";
  amount: number;
  referenceId: string;
  createdAt: string;
}
export interface WalletRecord {
  id: string;
  datasetId: string;
  lifetimeGrowth: number;
  spendable: number;
  revision: number;
}
export interface PocketEntryRecord {
  id: string;
  datasetId: string;
  operationId: string;
  type: "income" | "expense";
  amountCents: number;
  currency: "CNY";
  category: string;
  note: string;
  date: string;
  createdAt: string;
}
export interface PocketGoalRecord {
  id: string;
  datasetId: string;
  title: string;
  currency: "CNY";
  targetCents: number;
  savedCents: number;
  updatedAt: string;
}
export interface ItemRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  catalogId: string;
  purchaseOperationId: string;
  state: ItemState;
  x?: number;
  y?: number;
  floorLevel?: number;
  acquiredAt: string;
}
export interface RoomRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  width: number;
  height: number;
  floors?: number;
  floorNames?: string[];
  wallItemId?: string;
  floorItemId?: string;
  revision: number;
  completedAt?: string;
  updatedAt: string;
}
export interface SnapshotItem {
  id: string;
  catalogId: string;
  state: ItemState;
  x?: number;
  y?: number;
  floorLevel?: number;
}
export interface RoomSnapshot {
  id: string;
  datasetId: string;
  chapterId: string;
  roomRevision: number;
  width: number;
  height: number;
  floors?: number;
  items: SnapshotItem[];
  wallCatalogId?: string;
  floorCatalogId?: string;
  profile: LifeProfile | null;
  imageId: string;
  createdAt: string;
}
export interface ImageRecord {
  id: string;
  datasetId: string;
  kind: "room" | "future" | "thumbnail";
  mimeType: string;
  blob: Blob;
  size: number;
  sha256?: string;
  createdAt: string;
}
export interface FutureHomeRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  snapshotId: string;
  imageId: string;
  version: number;
  style: string;
  futureDegree: string;
  reflection: string;
  createdAt: string;
}
export interface AiOperationRecord {
  id: string;
  datasetId: string;
  chapterId: string;
  kind: "goal" | "room" | "future" | "life" | "daily";
  status:
    | "pending"
    | "running"
    | "received"
    | "saved"
    | "unknown"
    | "failed"
    | "abandoned";
  inputSnapshot: unknown;
  result?: unknown;
  error?: string;
  providerResponseId?: string;
  createdAt: string;
  updatedAt: string;
}
export interface DraftRecord {
  id: string;
  datasetId: string;
  kind: string;
  data: unknown;
  updatedAt: string;
}
export interface ChapterTransitionRecord {
  id: string;
  datasetId: string;
  fromChapterId: string;
  toChapterId: string;
  itemIds: string[];
  carriedGoalIds: string[];
  createdAt: string;
}

export class LifeDB extends Dexie {
  meta!: Table<AppMeta, string>;
  datasets!: EntityTable<DatasetRecord, "id">;
  chapters!: EntityTable<ChapterRecord, "id">;
  profiles!: EntityTable<LifeProfile, "id">;
  goals!: EntityTable<GoalRecord, "id">;
  tasks!: EntityTable<TaskRecord, "id">;
  completions!: EntityTable<CompletionRecord, "id">;
  ledger!: EntityTable<LedgerRecord, "id">;
  wallets!: EntityTable<WalletRecord, "id">;
  items!: EntityTable<ItemRecord, "id">;
  rooms!: EntityTable<RoomRecord, "id">;
  snapshots!: EntityTable<RoomSnapshot, "id">;
  images!: EntityTable<ImageRecord, "id">;
  futures!: EntityTable<FutureHomeRecord, "id">;
  aiOperations!: EntityTable<AiOperationRecord, "id">;
  drafts!: EntityTable<DraftRecord, "id">;
  transitions!: EntityTable<ChapterTransitionRecord, "id">;
  pocketEntries!: EntityTable<PocketEntryRecord, "id">;
  pocketGoals!: EntityTable<PocketGoalRecord, "id">;

  constructor(name = "ideal-life-v1") {
    super(name);
    this.version(1).stores({
      meta: "id",
      datasets: "id",
      chapters: "id,datasetId,[datasetId+status]",
      profiles: "id,datasetId,chapterId",
      goals: "id,datasetId,chapterId,sourceId",
      tasks: "id,datasetId,chapterId,goalId,sourceId",
      completions: "id,datasetId,chapterId,&dedupeKey,taskId,sourceId",
      ledger: "id,datasetId,chapterId,&operationId",
      wallets: "id,datasetId",
      items: "id,datasetId,chapterId,catalogId,state",
      rooms: "id,datasetId,&chapterId",
      snapshots: "id,datasetId,chapterId",
      images: "id,datasetId,kind",
      futures: "id,datasetId,chapterId,snapshotId",
      aiOperations: "id,datasetId,chapterId,kind",
      drafts: "id,datasetId,kind",
      transitions: "id,datasetId,fromChapterId,toChapterId",
    });
    this.version(2).stores({
      pocketEntries: "id,datasetId,&operationId,date",
      pocketGoals: "id,datasetId",
    });
  }
}

export const db = new LifeDB();

export async function ensureInitialized(
  database: LifeDB = db,
): Promise<AppMeta> {
  return database.transaction(
    "rw",
    database.meta,
    database.datasets,
    database.chapters,
    database.wallets,
    database.rooms,
    async () => {
      const existing = await database.meta.get("singleton");
      if (existing) return existing;
      const now = new Date().toISOString();
      const datasetId = crypto.randomUUID();
      const chapterId = crypto.randomUUID();
      const appMeta: AppMeta = {
        id: "singleton",
        activeDatasetId: datasetId,
        currentChapterId: chapterId,
        onboardingStep: 0,
        onboardingDone: false,
        revision: 0,
        updatedAt: now,
      };
      await database.datasets.add({
        id: datasetId,
        createdAt: now,
        schemaVersion: 1,
      });
      await database.chapters.add({
        id: chapterId,
        datasetId,
        title: "第一章",
        startedAt: now,
        status: "current",
      });
      await database.wallets.add({
        id: datasetId,
        datasetId,
        lifetimeGrowth: 0,
        spendable: 0,
        revision: 0,
      });
      await database.rooms.add({
        id: crypto.randomUUID(),
        datasetId,
        chapterId,
        width: 12,
        height: 10,
        revision: 0,
        updatedAt: now,
      });
      await database.meta.add(appMeta);
      return appMeta;
    },
  );
}

export async function readCurrentContext(database: LifeDB = db) {
  const meta = await database.meta.get("singleton");
  if (!meta) throw new Error("本地记录尚未初始化。");
  const [chapter, wallet, room] = await Promise.all([
    database.chapters.get(meta.currentChapterId),
    database.wallets.get(meta.activeDatasetId),
    database.rooms.where("chapterId").equals(meta.currentChapterId).first(),
  ]);
  if (!chapter || !wallet || !room)
    throw new Error("本地记录不完整，请从设置恢复备份。");
  return { meta, chapter, wallet, room };
}

export async function currentContext(database: LifeDB = db) {
  await ensureInitialized(database);
  return readCurrentContext(database);
}
