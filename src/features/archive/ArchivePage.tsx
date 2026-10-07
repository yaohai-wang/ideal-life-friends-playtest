import { ControlIcon } from "../../components/ControlIcon";
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { catalogById } from '../../config/catalog';
import { inheritanceLimit } from '../../domain/actions';
import { startNewChapter } from '../../domain/chapters';
import { roomPng } from '../../room/draw';
import { db, type ChapterRecord, type ItemRecord, type RoomRecord } from '../../storage/db';
import { useDialogFocus } from '../../hooks/useDialogFocus';

function SavedImage({ imageId, alt }: { imageId?: string; alt: string }) {
  const image = useLiveQuery(() => imageId ? db.images.get(imageId) : undefined, [imageId]);
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!image) { setUrl(''); return; }
    const objectUrl = URL.createObjectURL(image.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [image]);
  return url ? <img src={url} alt={alt} /> : <div className="archive-image-fallback" aria-label={alt}>还没拍过照片</div>;
}

const steps = ['回顾', '物品', '目标', '新设定', '预览'];

export function ArchivePage({ datasetId, chapterId, room, growth, spendable }: { datasetId: string; chapterId: string; room: RoomRecord; growth: number; spendable: number }) {
  const chapters = useLiveQuery(() => db.chapters.where('datasetId').equals(datasetId).toArray(), [datasetId]) ?? [];
  const snapshots = useLiveQuery(() => db.snapshots.where('datasetId').equals(datasetId).toArray(), [datasetId]) ?? [];
  const futures = useLiveQuery(() => db.futures.where('datasetId').equals(datasetId).toArray(), [datasetId]) ?? [];
  const ledger = useLiveQuery(() => db.ledger.where('datasetId').equals(datasetId).toArray(), [datasetId]) ?? [];
  const completions = useLiveQuery(() => db.completions.where('datasetId').equals(datasetId).toArray(), [datasetId]) ?? [];
  const items = useLiveQuery(() => db.items.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const goals = useLiveQuery(() => db.goals.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const tasks = useLiveQuery(() => db.tasks.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const currentProfile = useLiveQuery(() => db.profiles.where('chapterId').equals(chapterId).first(), [chapterId]);
  const [selectedChapter, setSelectedChapter] = useState<string>();
  const [wizard, setWizard] = useState(false);
  const [step, setStep] = useState(0);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [selectedGoals, setSelectedGoals] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [directions, setDirections] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const operationId = useRef(crypto.randomUUID());
  const wizardRef = useRef<HTMLElement>(null);
  useDialogFocus(wizard, wizardRef, closeWizard);
  const sorted = useMemo(() => [...chapters].sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [chapters]);
  const chapter = sorted.find((entry) => entry.id === selectedChapter) ?? sorted.find((entry) => entry.id === chapterId);
  const chapterSnapshots = snapshots.filter((entry) => entry.chapterId === chapter?.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const chapterFutures = futures.filter((entry) => entry.chapterId === chapter?.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const chapterGrowth = ledger.filter((entry) => entry.chapterId === chapter?.id && entry.type === 'reward').reduce((sum, entry) => sum + entry.amount, 0);
  const chapterActions = completions.filter((entry) => entry.chapterId === chapter?.id).length;
  const limit = inheritanceLimit(items.length);
  const unfinished = goals.filter((goal) => goal.status === 'active');

  function openWizard() {
    setWizard(true); setStep(0); setSelectedItems([]); setSelectedGoals([]); setError('');
    setTitle(`第${chapters.length + 1}章`); setDirections(''); setDescription(''); operationId.current = crypto.randomUUID();
  }
  function closeWizard() { if (!busy) { setWizard(false); setError(''); } }
  function toggle(id: string, selection: string[], update: (value: string[]) => void, maximum?: number) {
    if (selection.includes(id)) update(selection.filter((entry) => entry !== id));
    else if (maximum === undefined || selection.length < maximum) update([...selection, id]);
  }
  async function createChapter() {
    setBusy(true); setError('');
    try {
      const image = await roomPng(room, items, items.map((item: ItemRecord) => ({ itemId: item.id, state: item.state, x: item.x, y: item.y, floorLevel: item.floorLevel })));
      await startNewChapter({ fromChapterId: chapterId, expectedRoomRevision: room.revision, operationId: operationId.current, selectedItemIds: selectedItems, selectedGoalIds: selectedGoals, title, directions: directions.split(/[，,、]/).map((entry) => entry.trim()).filter(Boolean), description, roomImage: image });
      setWizard(false); window.location.hash = '#/space';
    } catch (cause) { setError(cause instanceof Error ? cause.message : '新章节暂时无法建立。'); }
    finally { setBusy(false); }
  }
  return <main className="page archive-page"><div className="page__heading archive-heading"><div><p>留在这里的，都是你的日常。</p></div><button className="button button--primary" onClick={openWizard}>开启新的章节</button></div>
    <div className="archive-stats"><div><span>累计积分</span><strong>{growth}</strong></div><div><span>可用积分</span><strong>{spendable}</strong></div><div><span>生活章节</span><strong>{chapters.length}</strong></div></div>
    <div className="archive-layout"><aside className="archive-list" aria-label="章节列表">{sorted.map((entry: ChapterRecord) => <button key={entry.id} className={chapter?.id === entry.id ? 'archive-chapter archive-chapter--active' : 'archive-chapter'} onClick={() => setSelectedChapter(entry.id)}><span>{entry.status === 'current' ? '正在书写' : '已归档'}</span><strong>{entry.title}</strong><small>{new Date(entry.startedAt).toLocaleDateString('zh-CN')}</small></button>)}</aside><section className="archive-detail">{chapter && <><div className="archive-detail__head"><div><p className="eyebrow">{chapter.status === 'current' ? '现在' : '那时'}</p><h2>{chapter.title}</h2><p>{chapter.status === 'current' ? currentProfile?.description || '这一章的生活记忆' : chapter.profileSnapshot?.description || '这一章的生活记忆'}</p></div><div><strong>{chapterGrowth}</strong><span>本章积分</span><strong>{chapterActions}</strong><span>记下的小事</span></div></div><div className="archive-photo"><SavedImage imageId={chapterSnapshots[0]?.imageId ?? chapter.coverImageId} alt={`${chapter.title}的房间`} /></div><div className="archive-section"><h3>房间照片</h3><p>{chapterSnapshots.length ? `保存了 ${chapterSnapshots.length} 次房间记录` : '还没拍过照片。'}</p><div className="archive-thumbnails">{chapterSnapshots.map((snapshot) => <div key={snapshot.id}><SavedImage imageId={snapshot.imageId} alt={`${chapter.title}的房间快照`} /><small>{new Date(snapshot.createdAt).toLocaleDateString('zh-CN')}</small></div>)}</div></div><div className="archive-section"><h3>未来的家</h3>{chapterFutures.length ? <div className="archive-thumbnails">{chapterFutures.map((future) => <div key={future.id}><SavedImage imageId={future.imageId} alt={`${chapter.title}的未来的家第 ${future.version} 版`} /><small>第 {future.version} 版{future.reflection ? ` · ${future.reflection}` : ''}</small></div>)}</div> : <p>画好后会放在这里。</p>}</div></>}</section></div>
    {wizard && <div className="wizard-backdrop"><section className="chapter-wizard" role="dialog" aria-modal="true" aria-label="开启新的章节" ref={wizardRef} tabIndex={-1}><header><div><h2>开启新的章节</h2></div><button aria-label="关闭新章节向导" onClick={closeWizard} disabled={busy}><ControlIcon name="close" /></button></header><nav aria-label="新章节步骤">{steps.map((name, index) => <span key={name} className={index === step ? 'wizard-step wizard-step--active' : 'wizard-step'}>{index + 1}. {name}</span>)}</nav><div className="wizard-body">{step === 0 && <div><h3>先看看这一章</h3><p>旧房间留在档案里。新章从空房间开始，积分保留。</p><div className="wizard-summary"><span>当前物品 {items.length} 件</span><span>可带入 {limit} 件</span><span>想继续的事 {unfinished.length} 个</span></div></div>}{step === 1 && <div><h3>选择带入的物品</h3><p>最多带走物品的 10%（向下取整），放进新背包；其余留在旧章。</p><strong>已选择 {selectedItems.length} / {limit} 件</strong><div className="wizard-options">{items.map((item) => <label key={item.id}><input type="checkbox" checked={selectedItems.includes(item.id)} disabled={!selectedItems.includes(item.id) && selectedItems.length >= limit} onChange={() => toggle(item.id, selectedItems, setSelectedItems, limit)} /><span>{catalogById.get(item.catalogId)?.name ?? item.catalogId}</span><small>{item.state === 'inventory' ? '库存' : '已摆放'}</small></label>)}{!items.length && <p>这一章还没有物品。</p>}</div></div>}{step === 2 && <div><h3>选择继续的目标</h3><p>想继续的事默认不带入。只有你选中的目标和其中未记下的小事会进入新章节。</p><div className="wizard-options">{unfinished.map((goal) => <label key={goal.id}><input type="checkbox" checked={selectedGoals.includes(goal.id)} onChange={() => toggle(goal.id, selectedGoals, setSelectedGoals)} /><span>{goal.title}</span><small>{tasks.filter((task) => task.goalId === goal.id && task.status === 'active').length} 件待办小事</small></label>)}{!unfinished.length && <p>没有待选择的目标。</p>}</div></div>}{step === 3 && <div className="wizard-form"><h3>下一章，想怎么过？</h3><label>章节名称<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={40} required /></label><label>生活方向 <small>可用逗号分隔</small><input value={directions} onChange={(event) => setDirections(event.target.value)} placeholder="健康、学习、自由" /></label><label>想写下的一句话<textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} placeholder="这个阶段，想怎么过？" /></label></div>}{step === 4 && <div><h3>确认开始</h3><p>旧章节会归档。新房间是空的，可用积分 {spendable}、累计积分 {growth} 会保留。</p><div className="wizard-summary"><span>新章节：{title || '未命名'}</span><span>带入物品：{selectedItems.length} 件</span><span>继续目标：{selectedGoals.length} 个</span></div><p>旧记录都在档案里。</p></div>}</div>{error && <p className="space-error" role="alert">{error}</p>}<footer><button className="button" onClick={step === 0 ? closeWizard : () => { setStep(step - 1); setError(''); }} disabled={busy}>{step === 0 ? '取消' : '上一步'}</button>{step < 4 ? <button className="button button--primary" onClick={() => { if (step === 3 && !title.trim()) { setError('请写下新章节的名字。'); return; } setError(''); setStep(step + 1); }}>下一步</button> : <button className="button button--primary" onClick={createChapter} disabled={busy}>{busy ? '正在保存…' : '确认开启新章节'}</button>}</footer></section></div>}
  </main>;
}
