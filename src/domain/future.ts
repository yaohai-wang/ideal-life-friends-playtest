import { db, type LifeDB } from '../storage/db';
import { RuleError } from './actions';

export async function saveFutureResult(input: { operationId: string; snapshotId: string; image: Blob; responseId?: string }, database: LifeDB = db) {
  if (input.image.type !== 'image/png' || input.image.size < 1000 || input.image.size > 30_000_000) throw new RuleError('生成图片无效或超过本地保存上限。');
  const magic = new Uint8Array(await input.image.slice(0, 8).arrayBuffer());
  if (magic.some((byte, index) => byte !== [137, 80, 78, 71, 13, 10, 26, 10][index])) throw new RuleError('生成图片不是有效的 PNG 文件。');
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    const estimate = await navigator.storage.estimate();
    if (estimate.quota && estimate.usage && estimate.usage + input.image.size > estimate.quota * .9) throw new RuleError('浏览器剩余空间不足，请先导出备份并清理存储空间。');
  }
  return database.transaction('rw', [database.meta, database.aiOperations, database.snapshots, database.images, database.futures], async () => {
    const meta = await database.meta.get('singleton');
    const operation = await database.aiOperations.get(input.operationId);
    const snapshot = await database.snapshots.get(input.snapshotId);
    if (!meta || !operation || !snapshot || operation.kind !== 'future' || operation.chapterId !== meta.currentChapterId || operation.datasetId !== meta.activeDatasetId || snapshot.chapterId !== meta.currentChapterId || snapshot.datasetId !== meta.activeDatasetId) throw new RuleError('生成结果已不属于当前章节。');
    const existing = await database.futures.get(input.operationId);
    if (existing) return { future: existing, alreadySaved: true };
    if (operation.status !== 'received' || (operation.inputSnapshot as { snapshotId?: string })?.snapshotId !== input.snapshotId) throw new RuleError('当前没有可以保存的生成结果。');
    const current = await database.futures.where('chapterId').equals(meta.currentChapterId).toArray();
    const version = Math.max(0, ...current.map((item) => item.version)) + 1;
    const settings = operation.inputSnapshot as { style: string; futureDegree: string };
    const now = new Date().toISOString();
    const imageId = crypto.randomUUID();
    await database.images.add({ id: imageId, datasetId: meta.activeDatasetId, kind: 'future', mimeType: 'image/png', blob: input.image, size: input.image.size, createdAt: now });
    const future = { id: input.operationId, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, snapshotId: input.snapshotId, imageId, version, style: settings.style, futureDegree: settings.futureDegree, reflection: '', createdAt: now };
    await database.futures.add(future);
    await database.aiOperations.put({ ...operation, status: 'saved' as const, result: undefined, providerResponseId: input.responseId, updatedAt: now });
    await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: now });
    return { future, alreadySaved: false };
  });
}

export async function saveFutureReflection(futureId: string, reflection: string, database: LifeDB = db) {
  if (reflection.length > 3000) throw new RuleError('反思文字请控制在 3000 字以内。');
  return database.transaction('rw', database.meta, database.futures, async () => {
    const meta = await database.meta.get('singleton');
    const future = await database.futures.get(futureId);
    if (!meta || !future || future.datasetId !== meta.activeDatasetId || future.chapterId !== meta.currentChapterId) throw new RuleError('当前章节找不到这份作品。');
    await database.futures.put({ ...future, reflection });
    await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: new Date().toISOString() });
  });
}
