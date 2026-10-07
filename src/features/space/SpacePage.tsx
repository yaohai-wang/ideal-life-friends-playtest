import { ControlIcon } from "../../components/ControlIcon";
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { catalog, catalogById, type ItemCategory } from '../../config/catalog';
import { changeRoomShape, completeTask, purchaseItem, saveRoomLayout, validatePlacements, type ItemPlacement } from '../../domain/actions';
import { completeRoom } from '../../domain/room-completion';
import { analyzeRoomSnapshot } from '../../domain/room-analysis';
import { drawRoom, drawSprite, roomCellAt, roomPng } from '../../room/draw';
import { db, type ItemRecord, type RoomRecord, type TaskRecord } from '../../storage/db';
import { useDialogFocus } from '../../hooks/useDialogFocus';

const categories: { id: ItemCategory | 'all'; label: string }[] = [
  { id: 'all', label: '全部' }, { id: 'furniture', label: '家具' }, { id: 'plant', label: '植物' },
  { id: 'decor', label: '装饰' }, { id: 'wallpaper', label: '墙纸' }, { id: 'floor', label: '地板' },
];

function placementOf(item: ItemRecord): ItemPlacement { return { itemId: item.id, state: item.state, x: item.x, y: item.y, floorLevel: item.floorLevel }; }
function itemName(item: ItemRecord) { return catalogById.get(item.catalogId)?.name ?? '未知物品'; }
function localDay() { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }

function ItemPreview({ catalogId }: { catalogId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const definition = catalogById.get(catalogId);
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !definition) return;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = definition.category === 'wallpaper' || definition.category === 'floor' ? definition.color : '#e8f0e7';
    ctx.fillRect(0, 0, 72, 72);
    if (definition.category === 'wallpaper' || definition.category === 'floor') {
      ctx.fillStyle = definition.accent;
      for (let offset = 0; offset < 72; offset += 18) ctx.fillRect(0, offset, 72, 3);
    } else drawSprite(ctx, catalogId, 5, 5, 62, 62);
  }, [catalogId]);
  return <canvas className="shop-item__art" ref={ref} width={72} height={72} aria-hidden="true" />;
}

export function SpacePage({ room, chapterId, wallet, onboardingDone = true }: { room: RoomRecord; chapterId: string; wallet: number; onboardingDone?: boolean }) {
  const items = useLiveQuery(() => db.items.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const tasks = useLiveQuery(() => db.tasks.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const completions = useLiveQuery(() => db.completions.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const profile = useLiveQuery(() => db.profiles.where('chapterId').equals(chapterId).first(), [chapterId]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const leavingRef = useRef(false);
  const shopRef = useRef<HTMLElement>(null);
  const leaveRef = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ItemPlacement[]>([]);
  const [history, setHistory] = useState<ItemPlacement[][]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [xInput, setXInput] = useState(0);
  const [yInput, setYInput] = useState(3);
  const [shopOpen, setShopOpen] = useState(false);
  const [filter, setFilter] = useState<ItemCategory | 'all'>('all');
  const [activeFloor, setActiveFloor] = useState(1);
  const [sizeChoice, setSizeChoice] = useState(`${room.width}x${room.height}`);
  const [floorChoice, setFloorChoice] = useState(room.floors ?? 1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [finished, setFinished] = useState(false);
  const [pendingHref, setPendingHref] = useState('');
  useDialogFocus(shopOpen, shopRef, () => setShopOpen(false));
  useDialogFocus(Boolean(pendingHref), leaveRef, () => setPendingHref(''));
  const saved = useMemo(() => items.map(placementOf), [items]);
  const visible = editing ? draft : saved;
  const selected = items.find((item) => item.id === selectedId);
  const selectedPlacement = visible.find((entry) => entry.itemId === selectedId);
  const placedCount = visible.filter((entry) => entry.state === 'placed').length;

  useEffect(() => {
    if (editing) setDraft((current) => [...current.filter((entry) => items.some((item) => item.id === entry.itemId)), ...items.filter((item) => !current.some((entry) => entry.itemId === item.id)).map(placementOf)]);
  }, [items, editing]);
  useEffect(() => { if (canvasRef.current) drawRoom(canvasRef.current, room, items, visible, editing ? selectedId : undefined, editing, activeFloor); }, [room, items, visible, selectedId, editing, activeFloor]);
  useEffect(() => { setSizeChoice(`${room.width}x${room.height}`); setFloorChoice(room.floors ?? 1); setActiveFloor((current) => Math.min(current, room.floors ?? 1)); }, [room.width, room.height, room.floors]);
  useEffect(() => {
    if (!editing) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      const anchor = target instanceof Element ? target.closest('a[href^="#/"]') : null;
      const href = anchor?.getAttribute('href');
      if (!leavingRef.current && href && href !== '#/space') { event.preventDefault(); event.stopPropagation(); setPendingHref(href); }
    };
    const onHashChange = () => {
      if (!leavingRef.current && location.hash && location.hash !== '#/space') { const href = location.hash; window.history.replaceState(null, '', '#/space'); setPendingHref(href); }
    };
    const onUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    document.addEventListener('click', onClick, true);
    window.addEventListener('hashchange', onHashChange, true);
    window.addEventListener('beforeunload', onUnload);
    return () => { document.removeEventListener('click', onClick, true); window.removeEventListener('hashchange', onHashChange, true); window.removeEventListener('beforeunload', onUnload); };
  }, [editing]);

  function startEditing() { leavingRef.current = false; setDraft(saved.map((entry) => ({ ...entry }))); setHistory([]); setSelectedId(undefined); setFilter('all'); setEditing(true); setFinished(false); setError(''); setMessage(''); }
  function cancelEditing() { setEditing(false); setSelectedId(undefined); setHistory([]); setError(''); setMessage('未保存的布置已取消。'); }
  function updateDraft(next: ItemPlacement[]) {
    try { validatePlacements(room, items, next); setHistory((past) => [...past.slice(-19), draft]); setDraft(next); setError(''); setMessage('布置尚未保存。'); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : '这个位置不可用。'); return false; }
  }
  function place(itemId: string, x: number, y: number) {
    const definition = catalogById.get(items.find((item) => item.id === itemId)?.catalogId ?? '');
    if (!definition || definition.category === 'wallpaper' || definition.category === 'floor') return;
    const next = draft.map((entry) => entry.itemId === itemId ? { itemId, state: 'placed' as const, x, y, floorLevel: activeFloor } : entry);
    if (updateDraft(next)) { setXInput(x); setYInput(y); }
  }
  function applySurface(item: ItemRecord) {
    const category = catalogById.get(item.catalogId)?.category;
    if (category !== 'wallpaper' && category !== 'floor') return;
    const state = category === 'wallpaper' ? 'wall' : 'floor';
    updateDraft(draft.map((entry) => entry.itemId === item.id ? { itemId: item.id, state } : entry.state === state ? { itemId: entry.itemId, state: 'inventory' } : entry));
  }
  function sendToInventory(itemId: string) { updateDraft(draft.map((entry) => entry.itemId === itemId ? { itemId, state: 'inventory' } : entry)); }
  function coordinates(event: React.PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return roomCellAt(room, (event.clientX - bounds.left) / bounds.width * event.currentTarget.width / (window.devicePixelRatio || 1), (event.clientY - bounds.top) / bounds.height * event.currentTarget.height / (window.devicePixelRatio || 1), activeFloor);
  }
  function itemAt(x: number, y: number) {
    return [...visible].reverse().find((entry) => {
      if (entry.state !== 'placed' || (entry.floorLevel ?? 1) !== activeFloor) return false;
      const definition = catalogById.get(items.find((item) => item.id === entry.itemId)?.catalogId ?? '');
      return definition && x >= entry.x! && x < entry.x! + definition.width && y >= entry.y! && y < entry.y! + definition.height;
    });
  }
  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!editing) return;
    const { x, y } = coordinates(event);
    const hit = itemAt(x, y);
    if (hit) { setSelectedId(hit.itemId); setXInput(hit.x ?? 0); setYInput(hit.y ?? 0); setDragging(true); event.currentTarget.setPointerCapture(event.pointerId); }
  }
  function onPointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!editing) return;
    const { x, y } = coordinates(event);
    if (dragging && selectedId) { place(selectedId, x, y); setDragging(false); return; }
    if (selectedId && !itemAt(x, y)) place(selectedId, x, y);
  }
  function onCanvasKey(event: React.KeyboardEvent<HTMLCanvasElement>) {
    if (!editing || !selectedId) return;
    const current = draft.find((entry) => entry.itemId === selectedId);
    const x = current?.x ?? xInput;
    const y = current?.y ?? yInput;
    const next = event.key === 'ArrowLeft' ? [x - 1, y] : event.key === 'ArrowRight' ? [x + 1, y] : event.key === 'ArrowUp' ? [x, y - 1] : event.key === 'ArrowDown' ? [x, y + 1] : null;
    if (next) { event.preventDefault(); place(selectedId, next[0], next[1]); }
  }
  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); setMessage(success); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '操作失败，请重试。'); }
    finally { setBusy(false); }
  }
  async function save() {
    await run(async () => { await saveRoomLayout({ chapterId, expectedRevision: room.revision, placements: draft }); setEditing(false); setHistory([]); setSelectedId(undefined); }, '房间已保存。');
  }
  async function saveShape() {
    const [width, height] = sizeChoice.split('x').map(Number);
    await run(() => changeRoomShape({ chapterId, expectedRevision: room.revision, width, height, floors: floorChoice }), '房间规格已保存。');
  }
  async function download() {
    await run(async () => {
      const blob = await roomPng(room, items, saved);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = `我的像素房间-${localDay()}.png`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, '房间图片已下载。');
  }
  async function finishRoom() {
    await run(async () => {
      const image = await roomPng(room, items, saved);
      const { snapshot } = await completeRoom({ chapterId, expectedRevision: room.revision, image });
      setFinished(true);
      void analyzeRoomSnapshot(snapshot.id).catch(() => undefined);
    }, '');
  }
  async function saveAndLeave() {
    setBusy(true); setError('');
    try { await saveRoomLayout({ chapterId, expectedRevision: room.revision, placements: draft }); leaveTo(pendingHref); }
    catch (cause) { setPendingHref(''); setError(cause instanceof Error ? cause.message : '布置暂时无法保存。'); }
    finally { setBusy(false); }
  }
  function leaveTo(target: string) {
    leavingRef.current = true;
    setPendingHref('');
    setEditing(false);
    window.history.pushState(null, '', target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
  const today = localDay();
  const activeTasks = tasks.filter((task) => task.status === 'active' && !completions.some((entry) => entry.sourceId === task.sourceId && (task.kind === 'once' || entry.localDate === today)));
  return <main className="page space-page">
    <div className="space-heading">
      <div><span className="space-kicker">当前章节 · 室内建造</span><h1>我的空间</h1></div>
      <div className="space-heading__actions">
        {!onboardingDone && <a className="button button--primary" href="#/onboarding">开始生活设定</a>}
        <button className="button" onClick={download} disabled={busy || editing}>下载房间图片</button>
        <button className="button button--primary" onClick={() => { setShopOpen(true); setError(''); }}>打开商店</button>
      </div>
    </div>
    <nav className="room-nav" aria-label="房间中的模块入口">
      <a href="#/life">理想生活</a><a href="#/goals">目标与行动</a><a href="#/future">Future Home</a><a href="#/gallery">大家的家</a><a href="#/archive">生活档案</a><a href="#/settings">设置与备份</a>
    </nav>
    {message && <p className="space-notice" role="status">{message}</p>}{error && <p className="space-error" role="alert">{error}</p>}
    <div className="space-layout">
      <section className="room-card" aria-label="像素房间">
        <div className="room-card__top"><div><span>我的小屋</span><h2>{room.width} × {room.height} · {room.floors ?? 1} 层</h2></div><span>{placedCount} 件物品正在房间里</span></div>
        <div className="room-floor-tabs" aria-label="选择布置楼层">{Array.from({ length: room.floors ?? 1 }, (_, index) => index + 1).map((level) => <button key={level} aria-pressed={activeFloor === level} onClick={() => setActiveFloor(level)}>{level} 层</button>)}</div>
        <div className="room-stage"><canvas ref={canvasRef} className="room-canvas" role="img" aria-label="当前像素房间。编辑时可选择楼层，点击地板或用方向键移动选中的物品。" tabIndex={editing ? 0 : -1} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onKeyDown={onCanvasKey} /></div>
        <div className="room-card__bottom"><span>{editing ? '点击地板摆放 · 方向键移动' : '选择家具，搭建你的生活空间'}</span>{editing ? <div className="room-card__buttons"><button className="button" onClick={() => { const previous = history.at(-1); if (previous) { setDraft(previous); setHistory(history.slice(0, -1)); setError(''); } }} disabled={!history.length || busy}>撤销一步</button><button className="button" onClick={cancelEditing} disabled={busy}>取消布置</button><button className="button button--primary" onClick={save} disabled={busy}>保存布置</button></div> : <div className="room-card__buttons"><button className="button" onClick={startEditing}>布置房间</button><button className="button button--primary" onClick={finishRoom} disabled={busy}>我的房间完成了</button></div>}</div>
        {finished && <div className="room-finished" role="status"><strong>辛苦了</strong><button className="button" onClick={() => { setFinished(false); startEditing(); }}>继续布置</button><a className="button button--primary" href="#/future">生成 Future Home</a></div>}
      </section>
      <aside className="space-side">
        <section className="side-card side-card--tasks"><div className="side-card__title"><div><span>任务设定</span><h2>今日行动</h2></div><a href="#/goals">全部任务 ↗</a></div>{activeTasks.length ? <ul className="task-list">{activeTasks.slice(0, 5).map((task: TaskRecord) => <li key={task.id}><div><strong>{task.title}</strong><small>+{task.reward} 积分</small></div><button className="button button--small" disabled={busy} onClick={() => run(() => completeTask({ taskId: task.id, operationId: crypto.randomUUID() }), '行动已完成，积分已到账。')}>完成</button></li>)}</ul> : <p className="side-empty">暂无今日任务。<a href="#/goals">设定目标</a></p>}</section>
        <section className="side-card side-card--furniture"><div className="side-card__title"><div><span>家具设定</span><h2>我的物品 · {items.length}</h2></div><button className="text-link text-link--button" onClick={() => setShopOpen(true)}>家具商店 ↗</button></div><div className="furniture-tabs" aria-label="切换家具类别">{categories.map((category) => <button key={category.id} aria-pressed={filter === category.id} onClick={() => setFilter(category.id)}>{category.label}</button>)}</div>{items.length ? <ul className="inventory-list">{items.filter((item) => filter === 'all' || catalogById.get(item.catalogId)?.category === filter).map((item) => <li key={item.id}><button className={selectedId === item.id ? 'inventory-item inventory-item--selected' : 'inventory-item'} onClick={() => { if (!editing) startEditing(); setSelectedId(item.id); const position = visible.find((entry) => entry.itemId === item.id); setXInput(position?.x ?? 0); setYInput(position?.y ?? 0); if (position?.floorLevel) setActiveFloor(position.floorLevel); }}><span className="inventory-item__swatch" style={{ background: catalogById.get(item.catalogId)?.color }} />{itemName(item)}<small>{visible.find((entry) => entry.itemId === item.id)?.state === 'inventory' ? '库存' : '已使用'}</small></button></li>)}</ul> : <p className="side-empty">还没有物品。<button className="text-link text-link--button" onClick={() => setShopOpen(true)}>挑选家具</button></p>}{editing && selected && <div className="placement-controls"><strong>{itemName(selected)} · {activeFloor} 层</strong>{['wallpaper', 'floor'].includes(catalogById.get(selected.catalogId)?.category ?? '') ? <button className="button button--small" onClick={() => applySurface(selected)}>应用到房间</button> : <div className="coordinate-row"><label>X 坐标<input type="number" min="0" max={room.width - 1} value={xInput} onChange={(event) => setXInput(Number(event.target.value))} /></label><label>Y 坐标<input type="number" min="0" max={room.height - 1} value={yInput} onChange={(event) => setYInput(Number(event.target.value))} /></label><button className="button button--small" onClick={() => place(selected.id, xInput, yInput)}>放到坐标</button></div>}{selectedPlacement?.state !== 'inventory' && <button className="text-link text-link--button" onClick={() => sendToInventory(selected.id)}>收回库存</button>}</div>}</section>
        <section className="side-card side-card--shape"><div className="side-card__title"><div><span>房间设定</span><h2>尺寸与楼层</h2></div></div><div className="room-shape-fields"><label>房间大小<select value={sizeChoice} disabled={editing || busy} onChange={(event) => setSizeChoice(event.target.value)}><option value="8x8">8 × 8</option><option value="12x10">12 × 10</option><option value="16x12">16 × 12</option></select></label><label>楼层<select value={floorChoice} disabled={editing || busy} onChange={(event) => setFloorChoice(Number(event.target.value))}><option value={1}>1 层</option><option value={2}>2 层</option><option value={3}>3 层</option></select></label></div><button className="button button--small" disabled={editing || busy || sizeChoice === `${room.width}x${room.height}` && floorChoice === (room.floors ?? 1)} onClick={saveShape}>保存房间规格</button></section>
        <section className="side-card side-card--life"><div className="side-card__title"><div><span>这一章</span><h2>{profile?.directions?.join(' · ') || '理想生活'}</h2></div><a href="#/life">调整 ↗</a></div>{profile?.description && <p>{profile.description}</p>}</section>
      </aside>
    </div>
    {shopOpen && <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShopOpen(false); }}>
      <section className="shop-drawer" role="dialog" aria-modal="true" aria-label="物品商店" ref={shopRef} tabIndex={-1}>
        <div className="shop-drawer__head"><div><p className="eyebrow">用成长装点生活</p><h2>物品商店</h2><p>可用积分：<strong>{wallet}</strong></p></div><button className="shop-drawer__close" aria-label="关闭商店" onClick={() => setShopOpen(false)}><ControlIcon name="close" /></button></div>
        <div className="shop-filters" aria-label="物品分类">{categories.map((category) => <button key={category.id} aria-pressed={filter === category.id} onClick={() => setFilter(category.id)}>{category.label}</button>)}</div>
        <div className="shop-items">{catalog.filter((item) => filter === 'all' || item.category === filter).map((item) => <article className="shop-item" key={item.id}>
          <ItemPreview catalogId={item.id} />
          <div><h3>{item.name}</h3><p>{item.width ? `${item.width} × ${item.height} 方格` : item.category === 'wallpaper' ? '整面墙纸' : '整间地板'}</p><p>已拥有 {items.filter((owned) => owned.catalogId === item.id).length} 件</p></div>
          <div className="shop-item__buy"><strong>{item.price} 积分</strong><small>购买后可用 {wallet - item.price}</small><button className="button button--small" disabled={busy || wallet < item.price} onClick={() => run(() => purchaseItem({ catalogId: item.id, operationId: crypto.randomUUID() }), `${item.name} 已放进库存。`)}>{wallet < item.price ? '积分不足' : '购买'}</button></div>
        </article>)}</div>
      </section>
    </div>}
    {pendingHref && <div className="wizard-backdrop"><section className="leave-dialog" role="dialog" aria-modal="true" aria-label="布置尚未保存" ref={leaveRef} tabIndex={-1}><h2>布置尚未保存</h2><p>离开前，你可以先保存这次房间变化。</p><div><button className="button" onClick={() => setPendingHref('')} disabled={busy}>继续布置</button><button className="button" onClick={() => leaveTo(pendingHref)} disabled={busy}>放弃并离开</button><button className="button button--primary" onClick={saveAndLeave} disabled={busy}>保存并离开</button></div></section></div>}
  </main>;
}
