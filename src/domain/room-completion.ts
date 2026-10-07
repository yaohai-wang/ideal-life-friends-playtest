import { db, type LifeDB, type RoomSnapshot } from '../storage/db';
import { RuleError } from './actions';

export async function completeRoom(input: { chapterId: string; expectedRevision: number; image: Blob; database?: LifeDB }) {
  const database = input.database ?? db;
  if (input.image.type !== 'image/png' || input.image.size < 100) throw new RuleError('房间图片无效，请重新尝试。');
  return database.transaction('rw', [database.meta, database.rooms, database.items, database.profiles, database.snapshots, database.images], async () => {
    const meta = await database.meta.get('singleton');
    const room = await database.rooms.where('chapterId').equals(input.chapterId).first();
    if (!meta || !room || meta.currentChapterId !== input.chapterId || room.datasetId !== meta.activeDatasetId) throw new RuleError('当前房间已改变，请重新打开。');
    if (room.revision !== input.expectedRevision) throw new RuleError('房间已经修改，请重新打开后再完成。');
    const previous = await database.snapshots.where('chapterId').equals(input.chapterId).filter((snapshot) => snapshot.roomRevision === room.revision).first();
    if (previous) return { snapshot: previous, alreadyCompleted: true };
    const items = await database.items.where('chapterId').equals(input.chapterId).toArray();
    const byId = new Map(items.map((item) => [item.id, item]));
    const profile = await database.profiles.where('chapterId').equals(input.chapterId).first();
    const now = new Date().toISOString();
    const imageId = crypto.randomUUID();
    const snapshot: RoomSnapshot = {
      id: crypto.randomUUID(), datasetId: meta.activeDatasetId, chapterId: room.chapterId,
      roomRevision: room.revision, width: room.width, height: room.height, floors: room.floors ?? 1,
      items: items.map((item) => ({ id: item.id, catalogId: item.catalogId, state: item.state, x: item.x, y: item.y, floorLevel: item.floorLevel })),
      wallCatalogId: room.wallItemId ? byId.get(room.wallItemId)?.catalogId : undefined,
      floorCatalogId: room.floorItemId ? byId.get(room.floorItemId)?.catalogId : undefined,
      profile: profile ? { ...profile, directions: [...profile.directions] } : null,
      imageId, createdAt: now,
    };
    await database.images.add({ id: imageId, datasetId: meta.activeDatasetId, kind: 'room', mimeType: 'image/png', blob: input.image, size: input.image.size, createdAt: now });
    await database.snapshots.add(snapshot);
    await database.rooms.put({ ...room, completedAt: now, updatedAt: now });
    await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
    return { snapshot, alreadyCompleted: false };
  });
}
