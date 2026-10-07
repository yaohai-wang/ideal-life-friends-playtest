import { useRef, useState, type FormEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../storage/db";
import { addPocketEntry, pocketCategories, removePocketEntry, savePocketGoal, summarizePocket, type PocketEntryType } from "../../domain/pocket-wallet";
import "./pocket-wallet.css";

const money = (cents: number) => (cents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const filters = [{ value: "all", label: "全部" }, { value: "income", label: "收入" }, { value: "expense", label: "支出" }] as const;
function CoinJar({ full }: { full: boolean }) {
  return (
    <svg className="pocket-wallet__jar" viewBox="0 0 88 88" aria-hidden="true" shapeRendering="crispEdges">
      <path fill="#6a432e" d="M22 16h44v10h6v48h-6v6H22v-6h-6V26h6z" />
      <path fill="#dcb580" d="M23 27h42v45H23z" />
      <path fill="#eed7a5" d="M27 28h34v40H27z" />
      <path fill="#b57948" d="M23 16h42v10H23z" />
      <path fill="#563b2c" d="M33 18h22v3H33z" />
      <path fill="#faf0d0" d="M27 29h5v30h-5z" opacity=".7" />
      <path fill="#d9a33d" d={full ? "M34 39h22v5H34zm-4 8h28v5H30zm5 8h27v5H35zm-7 8h32v5H28z" : "M35 56h22v5H35zm-7 7h32v5H28z"} />
      <path fill="#f7dc71" d={full ? "M34 37h22v3H34zm-4 8h28v3H30zm5 8h27v3H35zm-7 8h32v3H28z" : "M35 54h22v3H35zm-7 7h32v3H28z"} />
      <path fill="#916448" d="M22 74h44v4H22z" />
      <path fill="#fff0ad" d="M71 10h4v4h4v4h-4v4h-4v-4h-4v-4h4z" />
    </svg>
  );
}

export function PocketWallet({ datasetId }: { datasetId: string }) {
  const query = useLiveQuery(async () => {
    try {
      const [entries, goal] = await Promise.all([
        db.pocketEntries.where("datasetId").equals(datasetId).toArray(),
        db.pocketGoals.get(datasetId),
      ]);
      return { entries: entries.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), goal, error: "" };
    } catch (cause) {
      return { entries: [], goal: undefined, error: cause instanceof Error ? cause.message : "钱包读取失败，请重新打开。" };
    }
  }, [datasetId]);
  const [filter, setFilter] = useState<"all" | PocketEntryType>("all");
  const [period, setPeriod] = useState("all");
  const [type, setType] = useState<PocketEntryType>("expense");
  const [category, setCategory] = useState("餐饮");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [addingEntry, setAddingEntry] = useState(false);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalTitle, setGoalTitle] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalSaved, setGoalSaved] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function run(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "没有保存成功，请重试。"); }
    finally { busyRef.current = false; setBusy(false); }
  }
  function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await addPocketEntry({ datasetId, type, amount, category, date, note, operationId: crypto.randomUUID() });
      setAmount(""); setNote(""); setAddingEntry(false);
      setMessage("记好这一笔了。");
    });
  }
  function submitGoal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await savePocketGoal({ datasetId, title: goalTitle, target: goalTarget, saved: goalSaved });
      setEditingGoal(false);
      setMessage("愿望记好了。");
    });
  }
  if (!query) return <div className="pocket-wallet pocket-wallet__loading" role="status">正在打开零钱包…</div>;
  if (query.error) return <div className="pocket-wallet pocket-wallet__notice" role="alert">{query.error}</div>;
  const { entries, goal } = query;
  const totals = summarizePocket(entries);
  const progress = goal ? Math.min(100, Math.round(goal.savedCents / goal.targetCents * 100)) : 0;
  const cutoff = new Date();
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - (Number(period) - 1));
  const periodEntries = period === "all" ? entries : entries.filter((entry) => new Date(`${entry.date}T00:00:00`) >= cutoff);
  const shownEntries = periodEntries.filter((entry) => filter === "all" || entry.type === filter);
  const periodTotals = summarizePocket(periodEntries);

  return (
    <div className="pocket-wallet" data-testid="pocket-wallet">
      
      <section className="pocket-wallet__balance" aria-label="真实零钱余额">
        <div className="pocket-wallet__balance-main">
          <span className="pocket-wallet__coin" aria-hidden="true">¥</span>
          <div><span>记账结余 · 元</span><strong>{money(totals.balance)}<small>元</small></strong></div>
        </div>
        <div className="pocket-wallet__balance-foot"><span>总收入 <b>¥ {money(totals.income)}</b></span><span>总支出 <b>¥ {money(totals.expense)}</b></span></div>
      </section>
      <div className="pocket-wallet__entry-heading"><p>记下现实中的收支。</p><button type="button" className="pocket-wallet__primary" onClick={() => setAddingEntry(!addingEntry)} aria-expanded={addingEntry}>{addingEntry ? "收起" : "＋ 记一笔"}</button></div>
      {addingEntry && <form className="pocket-wallet__entry-form" onSubmit={submitEntry}>
        <div className="pocket-wallet__toggle" aria-label="收支类型">{(["expense", "income"] as const).map((value) => <button type="button" key={value} aria-pressed={type === value} disabled={busy} onClick={() => { setType(value); setCategory(pocketCategories[value][0]); }}>{value === "expense" ? "支出" : "收入"}</button>)}</div>
        <div className="pocket-wallet__entry-fields">
          <label>金额（元）<input aria-label="记账金额" inputMode="decimal" value={amount} placeholder="0.00" maxLength={11} required disabled={busy} onChange={(event) => setAmount(event.target.value)} /></label>
          <label>分类<select aria-label="记账分类" value={category} disabled={busy} onChange={(event) => setCategory(event.target.value)}>{pocketCategories[type].map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>日期<input aria-label="记账日期" type="date" required disabled={busy} value={date} onChange={(event) => setDate(event.target.value)} /></label>
          <label className="pocket-wallet__note-label">备注<input aria-label="记账备注" value={note} placeholder={type === "expense" ? "比如：和朋友吃晚饭" : "比如：兼职收入"} maxLength={160} disabled={busy} onChange={(event) => setNote(event.target.value)} /></label>
        </div>
        <button type="submit" className="pocket-wallet__primary" disabled={busy}>{busy ? "保存中…" : "记好这一笔"}</button>
      </form>}

      <section className="pocket-wallet__savings" aria-labelledby="wallet-savings-heading">
        <div className="pocket-wallet__savings-head">
          <CoinJar full={Boolean(goal?.savedCents)} />
          <div><h3 id="wallet-savings-heading">存钱小愿望</h3></div>
          <strong>¥ {money(goal?.savedCents ?? 0)}<small>已攒</small></strong>
        </div>
        <div className="pocket-wallet__wish">
          <div><strong>{goal?.title ?? "想攒钱做点什么？"}</strong><button type="button" disabled={busy} onClick={() => { setGoalTitle(goal?.title ?? ""); setGoalTarget(goal ? (goal.targetCents / 100).toFixed(2) : ""); setGoalSaved(goal ? (goal.savedCents / 100).toFixed(2) : "0"); setEditingGoal(!editingGoal); }} aria-expanded={editingGoal}>{goal ? "更新进度" : "写下愿望"}</button></div>
          {goal ? <><div className="pocket-wallet__progress" role="progressbar" aria-label={goal.title} aria-valuemin={0} aria-valuemax={goal.targetCents / 100} aria-valuenow={Math.min(goal.savedCents, goal.targetCents) / 100}><span style={{ width: `${progress}%` }} /></div><p><span>¥ {money(goal.savedCents)} / {money(goal.targetCents)}</span><span>{goal.savedCents >= goal.targetCents ? "愿望已攒够 ✦" : `已攒 ${progress}%`}</span></p></> : null}
        </div>
        {editingGoal && <form className="pocket-wallet__goal-form" onSubmit={submitGoal}>
          <label className="pocket-wallet__goal-name">我的存钱愿望<input aria-label="我的存钱愿望" value={goalTitle} onChange={(event) => setGoalTitle(event.target.value)} placeholder="比如：去旅行" maxLength={60} required disabled={busy} /></label>
          <label>目标金额（元）<input aria-label="存钱目标金额" inputMode="decimal" value={goalTarget} onChange={(event) => setGoalTarget(event.target.value)} placeholder="5000.00" maxLength={11} required disabled={busy} /></label>
          <label>目前已攒（元）<input aria-label="目前已攒金额" inputMode="decimal" value={goalSaved} onChange={(event) => setGoalSaved(event.target.value)} maxLength={11} required disabled={busy} /></label>
          <button type="submit" className="pocket-wallet__primary" disabled={busy}>{busy ? "保存中…" : "保存愿望"}</button>
        </form>}
        {editingGoal && <p className="pocket-wallet__hint">已攒金额单独记录，不会算作收入。</p>}
      </section>
      {error && <p className="pocket-wallet__notice pocket-wallet__notice--error" role="alert">{error}</p>}
      {message && <p className="pocket-wallet__notice" role="status">{message}</p>}

      <section className="pocket-wallet__ledger" aria-labelledby="wallet-ledger-heading">
        <div className="pocket-wallet__ledger-head"><div><h3 id="wallet-ledger-heading">生活小账本</h3></div><select aria-label="账本日期范围" value={period} onChange={(event) => setPeriod(event.target.value)}><option value="all">全部时间</option><option value="7">最近 7 天</option><option value="30">最近 30 天</option></select></div>
        <div className="pocket-wallet__totals"><span>收入 <b>+{money(periodTotals.income)}</b></span><span>支出 <b>−{money(periodTotals.expense)}</b></span></div>
        <div className="pocket-wallet__filters" aria-label="账本类型">{filters.map((entry) => <button key={entry.value} type="button" aria-pressed={filter === entry.value} onClick={() => setFilter(entry.value)}>{entry.label}</button>)}</div>
        {shownEntries.length ? <ol className="pocket-wallet__entries">{shownEntries.map((entry) => <li key={entry.id}>
          <span className={`pocket-wallet__entry-icon pocket-wallet__entry-icon--${entry.type}`} aria-hidden="true">{entry.type === "income" ? "+" : "−"}</span>
          <div><strong>{entry.note || entry.category}</strong><p>{entry.category} · <time dateTime={entry.date}>{entry.date.replaceAll("-", "/")}</time></p>
            {deletingId === entry.id ? <div className="pocket-wallet__delete-confirm"><span>移除这笔记录？</span><button type="button" disabled={busy} onClick={() => { void run(async () => { await removePocketEntry({ datasetId, entryId: entry.id }); setDeletingId(null); setMessage("已移除，余额也更新了。"); }); }}>移除</button><button type="button" onClick={() => setDeletingId(null)}>保留</button></div> : <button type="button" className="pocket-wallet__remove" aria-label={`移除${entry.note || entry.category}记录`} onClick={() => setDeletingId(entry.id)}>记错了？</button>}
          </div>
          <span className={`pocket-wallet__entry-amount pocket-wallet__entry-amount--${entry.type}`}>{entry.type === "income" ? "+" : "−"}{money(entry.amountCents)}<small>元</small></span>
        </li>)}</ol> : <div className="pocket-wallet__empty"><span aria-hidden="true">✧</span><p>{entries.length ? "这段时间还没有这类记录。" : "还没有记录，想记时再来。"}</p></div>}
      </section>
      <p className="pocket-wallet__footer">这里记真钱，家具用积分。</p>
    </div>
  );
}
