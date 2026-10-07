import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ApiRequestError, acknowledgeOperation, awaitOperation, blobToDataUrl, getOperation, submitOperation, type ServerOperation } from '../../ai/client';
import { catalogById } from '../../config/catalog';
import { beginAiOperation, updateAiOperation } from '../../domain/ai-operations';
import { saveFutureReflection, saveFutureResult } from '../../domain/future';
import { db, type ImageRecord } from '../../storage/db';

interface FutureOutput { base64: string; mimeType: 'image/png'; responseId: string; }
interface Health { aiConfigured: boolean; models: { future: string; image: string }; }

function useImageUrl(image?: ImageRecord) {
  const [url, setUrl] = useState('');
  useEffect(() => { if (!image) { setUrl(''); return; } const objectUrl = URL.createObjectURL(image.blob); setUrl(objectUrl); return () => URL.revokeObjectURL(objectUrl); }, [image]);
  return url;
}

function pngFromBase64(base64: string): Blob {
  if (!base64 || base64.length > 40_000_000 || !/^[A-Za-z0-9+/=]+$/.test(base64)) throw new Error('生成结果中的图片数据无效。');
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}

export function FuturePage({ chapterId, onGenerated }: { chapterId: string; onGenerated?: () => void }) {
  const snapshots = useLiveQuery(() => db.snapshots.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const futures = useLiveQuery(() => db.futures.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const goals = useLiveQuery(() => db.goals.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const operations = useLiveQuery(() => db.aiOperations.where('chapterId').equals(chapterId).filter((item) => item.kind === 'future').toArray(), [chapterId]) ?? [];
  const [health, setHealth] = useState<Health>();
  const [selectedId, setSelectedId] = useState('');
  const [style, setStyle] = useState('自然温暖');
  const [degree, setDegree] = useState('适度未来');
  const [reflection, setReflection] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const selected = futures.find((entry) => entry.id === selectedId) ?? [...futures].sort((a, b) => b.version - a.version)[0];
  const newestSnapshot = [...snapshots].sort((a, b) => b.roomRevision - a.roomRevision || b.createdAt.localeCompare(a.createdAt))[0];
  const displaySnapshot = selected ? snapshots.find((entry) => entry.id === selected.snapshotId) : newestSnapshot;
  const operation = [...operations].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const roomImage = useLiveQuery(() => displaySnapshot ? db.images.get(displaySnapshot.imageId) : undefined, [displaySnapshot?.imageId]);
  const inputImage = useLiveQuery(() => newestSnapshot ? db.images.get(newestSnapshot.imageId) : undefined, [newestSnapshot?.imageId]);
  const futureImage = useLiveQuery(() => selected ? db.images.get(selected.imageId) : undefined, [selected?.imageId]);
  const roomUrl = useImageUrl(roomImage);
  const futureUrl = useImageUrl(futureImage);

  useEffect(() => { fetch('/api/health').then((response) => response.json()).then((value: Health) => setHealth(value)).catch(() => setHealth({ aiConfigured: false, models: { future: '', image: '' } })); }, []);
  useEffect(() => setReflection(selected?.reflection ?? ''), [selected?.id, selected?.reflection]);
  useEffect(() => { if (!operation || !['pending', 'running', 'received', 'unknown', 'failed'].includes(operation.status)) return; const input = operation.inputSnapshot as { style?: string; futureDegree?: string }; if (input.style) setStyle(input.style); if (input.futureDegree) setDegree(input.futureDegree); }, [operation?.id]);

  async function saveReflection() {
    if (!selected) return;
    setError('');
    try { await saveFutureReflection(selected.id, reflection); setMessage('随手记已保存。'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '还没保存成功，再试一次吧。'); }
  }

  function download() {
    if (!futureUrl || !selected) return;
    const link = document.createElement('a'); link.href = futureUrl;
    link.download = `Future-Home-第${selected.version}版.${futureImage?.mimeType === 'image/jpeg' ? 'jpg' : 'png'}`;
    link.click();
  }

  async function saveReceived(id: string, result: FutureOutput) {
    const record = await db.aiOperations.get(id);
    const input = record?.inputSnapshot as { snapshotId?: string } | undefined;
    if (!record || !input?.snapshotId || result.mimeType !== 'image/png') throw new Error('生成结果无法关联房间快照。');
    if (record.status !== 'received') await updateAiOperation(id, 'received', { result, providerResponseId: result.responseId });
    const { future } = await saveFutureResult({ operationId: id, snapshotId: input.snapshotId, image: pngFromBase64(result.base64), responseId: result.responseId });
    await acknowledgeOperation(id);
    setSelectedId(future.id);
    onGenerated?.();
    setMessage('未来的家，已保存。');
  }

  async function receive(id: string, initial?: ServerOperation<FutureOutput>) {
    const response = await awaitOperation(id, initial);
    if (response.status === 'failed') { await updateAiOperation(id, 'failed', { error: response.error }); throw new Error(response.error || '图片生成失败。'); }
    if (!response.result?.base64) throw new Error('图片生成没有返回可保存的结果。');
    await saveReceived(id, response.result);
  }

  async function generate() {
    if (!newestSnapshot || !inputImage || !health?.aiConfigured) return;
    setBusy(true); setError(''); setMessage('');
    const id = crypto.randomUUID();
    const activeGoals = goals.filter((goal) => goal.status === 'active').map(({ title, direction, importance, urgency, difficulty }) => ({ title, direction, importance, urgency, difficulty }));
    const roomOperation = await db.aiOperations.get(newestSnapshot.id);
    const roomAnalysis = roomOperation?.status === 'received' || roomOperation?.status === 'saved' ? roomOperation.result : undefined;
    try {
      await beginAiOperation({ id, kind: 'future', inputSnapshot: { snapshotId: newestSnapshot.id, style, futureDegree: degree, goals: activeGoals, roomAnalysis } });
      const initial = await submitOperation<FutureOutput>('/api/future-homes', { operationId: id, snapshot: newestSnapshot, goals: activeGoals, roomAnalysis, imageDataUrl: await blobToDataUrl(inputImage.blob), style, futureDegree: degree });
      await updateAiOperation(id, 'running');
      await receive(id, initial);
    } catch (cause) {
      const record = await db.aiOperations.get(id);
      if (record && !['received', 'saved', 'failed'].includes(record.status)) await updateAiOperation(id, cause instanceof ApiRequestError && cause.status !== 404 ? 'failed' : 'unknown', { error: cause instanceof Error ? cause.message : '生成状态未知。' }).catch(() => undefined);
      setError(cause instanceof Error ? cause.message : '生成失败，请检查网络后手动重试。');
    } finally { setBusy(false); }
  }

  async function recover() {
    if (!operation) return;
    setBusy(true); setError('');
    try {
      if (operation.status === 'received' && operation.result) await saveReceived(operation.id, operation.result as FutureOutput);
      else await receive(operation.id, await getOperation<FutureOutput>(operation.id));
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法找回这次结果。'); }
    finally { setBusy(false); }
  }

  const waiting = operation && ['pending', 'running'].includes(operation.status);
  return <main className="page future-page">
    <div className="page__heading future-heading"><a className="button" href="#/archive">查看档案</a></div>
    {message && <p className="space-notice" role="status">{message}</p>}{error && <p className="space-error" role="alert">{error}</p>}
    <div className="future-layout"><section className="future-main"><div className="future-pair"><figure><div className="future-image future-image--pixel">{roomUrl ? <img src={roomUrl} alt="本次使用的房间快照" /> : <div>先保存一张当前房间照片</div>}</div><figcaption>现在的家 · {displaySnapshot ? `第 ${displaySnapshot.roomRevision} 次布局` : '尚未保存'}</figcaption></figure><figure><div className="future-image">{futureUrl ? <img src={futureUrl} alt={`未来的家第 ${selected?.version} 版`} /> : <div>未来的家会在这里出现</div>}</div><figcaption>未来的家 {selected ? `· 第 ${selected.version} 版` : ''}</figcaption></figure></div>
      {selected && <div className="future-result-actions"><button className="button" onClick={download}>下载图片</button><a className="button" href="#/archive">开启新的章节</a></div>}
      {selected && <section className="future-reflection"><h2>想到了什么？</h2><textarea value={reflection} onChange={(event) => setReflection(event.target.value)} maxLength={3000} rows={4} placeholder="随手写两句，也可以留空。" /><button className="button button--primary" onClick={saveReflection}>保存随手记</button></section>}
    </section><aside className="future-side"><section className="side-card"><h2>你向往的日常</h2>{displaySnapshot ? <><p>{displaySnapshot.profile?.description || '还没写下生活愿望。'}</p><div className="future-tags">{displaySnapshot.profile?.directions.map((item) => <span key={item}>{item}</span>)}{displaySnapshot.items.filter((entry) => entry.state === 'placed').map((entry) => <span key={entry.id}>{catalogById.get(entry.catalogId)?.name ?? entry.catalogId}</span>)}</div><p>想做的事：{goals.filter((goal) => goal.status === 'active').map((goal) => goal.title).join('、') || '暂时没有'}</p></> : <p>先拍张房间照片吧。</p>}</section>
      <section className="side-card"><h2>喜欢什么感觉？</h2><div className="future-options"><label>风格<select value={style} onChange={(event) => setStyle(event.target.value)} disabled={busy}><option>自然温暖</option><option>明亮极简</option><option>复古舒适</option><option>未来都市</option></select></label><label>想象程度<select value={degree} onChange={(event) => setDegree(event.target.value)} disabled={busy}><option>贴近现实</option><option>适度未来</option><option>大胆想象</option></select></label></div><button className="button button--primary future-generate" onClick={generate} disabled={busy || !health?.aiConfigured || !newestSnapshot || !inputImage || Boolean(waiting)}>{busy ? '正在生成…' : selected ? '再画一张' : '画出未来的家'}</button><p className="future-hint">{!health?.aiConfigured ? 'AI 暂时连不上，稍后再试。' : !newestSnapshot ? '先拍张房间照片吧。' : busy || waiting ? '正在画，完成后会自动保存。' : `使用第 ${newestSnapshot.roomRevision} 次布局`}</p>{operation && ['pending', 'running', 'unknown', 'received'].includes(operation.status) && <button className="button future-recover" onClick={recover} disabled={busy}>{operation.status === 'received' ? '保存这张图' : '找回上次的画'}</button>}{operation?.status === 'failed' && <p className="space-error">上次没画好，可以再试一次。</p>}</section>
      {futures.length > 0 && <section className="side-card"><h2>以前的画</h2><div className="future-versions">{[...futures].sort((a, b) => b.version - a.version).map((entry) => <button key={entry.id} aria-pressed={selected?.id === entry.id} onClick={() => { setSelectedId(entry.id); setMessage(''); }}>第 {entry.version} 版 · {entry.style}</button>)}</div></section>}</aside></div>
  </main>;
}
