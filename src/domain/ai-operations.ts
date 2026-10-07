import { db, type AiOperationRecord, type LifeDB } from '../storage/db';
import { RuleError } from './actions';

export async function beginAiOperation(input: { id: string; kind: AiOperationRecord['kind']; inputSnapshot: unknown }, database: LifeDB = db) {
  return database.transaction('rw', [database.meta, database.aiOperations], async () => {
    const meta = await database.meta.get('singleton');
    if (!meta) throw new RuleError('本地记录尚未初始化。');
    const previous = await database.aiOperations.get(input.id);
    if (previous) return previous;
    const now = new Date().toISOString();
    const operation: AiOperationRecord = { id: input.id, datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, kind: input.kind, status: 'pending', inputSnapshot: input.inputSnapshot, createdAt: now, updatedAt: now };
    await database.aiOperations.add(operation);
    return operation;
  });
}

export async function updateAiOperation(id: string, status: AiOperationRecord['status'], data: { result?: unknown; error?: string; providerResponseId?: string } = {}, database: LifeDB = db) {
  return database.transaction('rw', database.meta, database.aiOperations, async () => {
    const meta = await database.meta.get('singleton');
    const operation = await database.aiOperations.get(id);
    if (!meta || !operation || operation.datasetId !== meta.activeDatasetId || operation.chapterId !== meta.currentChapterId) throw new RuleError('这次 AI 操作已不属于当前章节。');
    const next: AiOperationRecord = { ...operation, ...data, status, updatedAt: new Date().toISOString() };
    await database.aiOperations.put(next);
    return next;
  });
}
