import { ApiRequestError, acknowledgeOperation, awaitOperation, blobToDataUrl, getOperation, submitOperation, type ServerOperation } from '../ai/client';
import { beginAiOperation, updateAiOperation } from './ai-operations';
import { db } from '../storage/db';

export interface RoomAnalysisResult { summary: string; lifestyleSignals: string[]; }

export async function analyzeRoomSnapshot(snapshotId: string) {
  const meta = await db.meta.get('singleton');
  const snapshot = await db.snapshots.get(snapshotId);
  if (!meta || !snapshot || snapshot.datasetId !== meta.activeDatasetId || snapshot.chapterId !== meta.currentChapterId) throw new Error('房间快照已不属于当前章节。');
  const image = await db.images.get(snapshot.imageId);
  if (!image) throw new Error('房间图片不存在。');
  const goals = (await db.goals.where('chapterId').equals(snapshot.chapterId).toArray()).map(({ title, direction, status, importance, urgency, difficulty }) => ({ title, direction, status, importance, urgency, difficulty }));
  const id = snapshot.id;
  const previous = await beginAiOperation({ id, kind: 'room', inputSnapshot: { snapshotId, goals } });
  if (previous.kind !== 'room') throw new Error('AI 操作编号冲突。');
  if (previous.status === 'received' || previous.status === 'saved') return previous.result as RoomAnalysisResult;
  let operation: ServerOperation<RoomAnalysisResult>;
  try {
    operation = previous.status === 'running' ? await getOperation<RoomAnalysisResult>(id) : await submitOperation<RoomAnalysisResult>('/api/rooms/analyze', { operationId: id, snapshot, goals, imageDataUrl: await blobToDataUrl(image.blob) });
    await updateAiOperation(id, 'running');
    operation = await awaitOperation(id, operation);
    if (operation.status === 'failed') { await updateAiOperation(id, 'failed', { error: operation.error }); throw new Error(operation.error || '房间分析失败。'); }
    if (!operation.result || typeof operation.result.summary !== 'string') throw new Error('房间分析结果无效。');
    await updateAiOperation(id, 'received', { result: operation.result });
    await acknowledgeOperation(id);
    return operation.result;
  } catch (cause) {
    const current = await db.aiOperations.get(id);
    if (current?.status !== 'failed') await updateAiOperation(id, cause instanceof ApiRequestError && cause.status !== 404 ? 'failed' : 'unknown', { error: cause instanceof Error ? cause.message : '房间分析状态未知。' }).catch(() => undefined);
    throw cause;
  }
}
