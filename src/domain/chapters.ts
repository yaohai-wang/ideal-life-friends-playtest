import { db, type GoalRecord, type LifeDB, type LifeProfile, type RoomSnapshot, type TaskRecord } from '../storage/db';
import { inheritanceLimit, RuleError } from './actions';

export interface NewChapterInput {
  fromChapterId: string;
  expectedRoomRevision: number;
  operationId: string;
  selectedItemIds: string[];
  selectedGoalIds: string[];
  title: string;
  directions: string[];
  description: string;
  roomImage: Blob;
  database?: LifeDB;
}

export async function startNewChapter(input: NewChapterInput) {
  const database = input.database ?? db;
  if (!input.title.trim()) throw new RuleError('请写下新章节的名字。');
  if (input.roomImage.type !== 'image/png' || input.roomImage.size < 100) throw new RuleError('旧房间图片无效，请重试。');
  if (new Set(input.selectedItemIds).size !== input.selectedItemIds.length || new Set(input.selectedGoalIds).size !== input.selectedGoalIds.length) throw new RuleError('选择中有重复记录，请重新选择。');
  return database.transaction('rw', [database.meta, database.chapters, database.profiles, database.goals, database.tasks, database.items, database.rooms, database.snapshots, database.images, database.transitions], async () => {
    const previous = await database.transitions.get(input.operationId);
    if (previous) return { chapterId: previous.toChapterId, alreadyStarted: true };
    const meta = await database.meta.get('singleton');
    const oldChapter = await database.chapters.get(input.fromChapterId);
    const oldRoom = await database.rooms.where('chapterId').equals(input.fromChapterId).first();
    if (!meta || !oldChapter || !oldRoom || meta.currentChapterId !== input.fromChapterId || oldChapter.status !== 'current' || oldChapter.datasetId !== meta.activeDatasetId) throw new RuleError('当前章节已改变，请重新打开。');
    if (oldRoom.revision !== input.expectedRoomRevision) throw new RuleError('房间已经修改，请重新确认新章节。');
    const items = await database.items.where('chapterId').equals(input.fromChapterId).toArray();
    const selectedItems = items.filter((item) => input.selectedItemIds.includes(item.id));
    const limit = inheritanceLimit(items.length);
    if (selectedItems.length !== input.selectedItemIds.length || selectedItems.length > limit) throw new RuleError(`最多只能带入 ${limit} 件物品。`);
    const goals = await database.goals.where('chapterId').equals(input.fromChapterId).toArray();
    const selectedGoals = goals.filter((goal) => input.selectedGoalIds.includes(goal.id));
    if (selectedGoals.length !== input.selectedGoalIds.length || selectedGoals.some((goal) => goal.status === 'completed')) throw new RuleError('只能带入当前章节中未完成的目标。');
    const oldProfile = await database.profiles.where('chapterId').equals(input.fromChapterId).first();
    let snapshot = await database.snapshots.where('chapterId').equals(input.fromChapterId).filter((entry) => entry.roomRevision === oldRoom.revision).first();
    const now = new Date().toISOString();
    if (!snapshot) {
      const imageId = crypto.randomUUID();
      const byId = new Map(items.map((item) => [item.id, item]));
      snapshot = {
        id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: input.fromChapterId,
        roomRevision: oldRoom.revision, width: oldRoom.width, height: oldRoom.height, floors: oldRoom.floors ?? 1,
        items: items.map((item) => ({ id: item.id, catalogId: item.catalogId, state: item.state, x: item.x, y: item.y, floorLevel: item.floorLevel })),
        wallCatalogId: oldRoom.wallItemId ? byId.get(oldRoom.wallItemId)?.catalogId : undefined,
        floorCatalogId: oldRoom.floorItemId ? byId.get(oldRoom.floorItemId)?.catalogId : undefined,
        profile: oldProfile ? { ...oldProfile, directions: [...oldProfile.directions] } : null,
        imageId, createdAt: now,
      } satisfies RoomSnapshot;
      await database.images.add({ id: imageId, datasetId: meta.activeDatasetId, kind: 'room', mimeType: 'image/png', blob: input.roomImage, size: input.roomImage.size, createdAt: now });
      await database.snapshots.add(snapshot);
    }
    const chapterId = crypto.randomUUID();
    const oldChapters = await database.chapters.where('datasetId').equals(meta.activeDatasetId).toArray();
    await database.chapters.put({ ...oldChapter, status: 'archived', endedAt: now, profileSnapshot: oldProfile ? { ...oldProfile, directions: [...oldProfile.directions] } : undefined, coverImageId: snapshot.imageId });
    await database.chapters.add({ id: chapterId, datasetId: meta.activeDatasetId, title: input.title.trim(), startedAt: now, status: 'current' });
    const profile: LifeProfile = {
      id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId,
      directions: [...input.directions], description: input.description.trim(),
      background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '', updatedAt: now,
    };
    await database.profiles.add(profile);
    for (const item of selectedItems) await database.items.put({ ...item, chapterId, state: 'inventory', x: undefined, y: undefined, floorLevel: undefined });
    for (const oldGoal of selectedGoals) {
      const goalId = crypto.randomUUID();
      const goal: GoalRecord = { ...oldGoal, id: goalId, chapterId, createdAt: now, status: oldGoal.status === 'draft' ? 'draft' : 'active' };
      await database.goals.add(goal);
      const oldTasks = await database.tasks.where('goalId').equals(oldGoal.id).toArray();
      for (const oldTask of oldTasks.filter((task) => task.status === 'active')) {
        const task: TaskRecord = { ...oldTask, id: crypto.randomUUID(), chapterId, goalId, status: 'active', createdAt: now };
        await database.tasks.add(task);
      }
    }
    await database.rooms.add({ id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId, width: oldRoom.width, height: oldRoom.height, floors: oldRoom.floors ?? 1, floorNames: oldRoom.floorNames, revision: 0, updatedAt: now });
    await database.transitions.add({ id: input.operationId, datasetId: meta.activeDatasetId, fromChapterId: input.fromChapterId, toChapterId: chapterId, itemIds: [...input.selectedItemIds], carriedGoalIds: [...input.selectedGoalIds], createdAt: now });
    await database.meta.put({ ...meta, currentChapterId: chapterId, onboardingDone: true, onboardingStep: 0, revision: meta.revision + 1, updatedAt: now });
    return { chapterId, alreadyStarted: false, chapterNumber: oldChapters.length + 1 };
  });
}
