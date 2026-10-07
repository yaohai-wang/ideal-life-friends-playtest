import { ControlIcon } from "../../components/ControlIcon";
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { completeTask } from '../../domain/actions';
import { addManualPlan, finishOnboarding, saveOnboardingDraft, saveProfile, type OnboardingDraft, type PlanInput, type ProfileInput } from '../../domain/planning';
import { db, type CompletionRecord, type GoalRecord, type TaskRecord } from '../../storage/db';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { GoalAnalysis } from './GoalAnalysis';

const directions = ['健康', '自律', '自由', '学习', '财富', '社交', '情绪稳定'];
const blankProfile: ProfileInput = { directions: [], description: '', background: '', availableTime: '', difficulty: '', values: '', habits: '', socialPreference: '', desiredFeeling: '' };
const blankPlan: PlanInput = { title: '', direction: '健康', importance: 3, urgency: 3, difficulty: 3, taskTitle: '', taskKind: 'once', reward: 20 };
const blankDraft = (): OnboardingDraft => ({ profile: { ...blankProfile, directions: [] }, plan: { ...blankPlan } });

function Directions({ selected, onChange }: { selected: string[]; onChange: (value: string[]) => void }) {
  return <div className="direction-options">{directions.map((direction) => <label key={direction}><input type="checkbox" checked={selected.includes(direction)} onChange={() => onChange(selected.includes(direction) ? selected.filter((entry) => entry !== direction) : [...selected, direction])} />{direction}</label>)}</div>;
}

function ProfileFields({ value, onChange, part }: { value: ProfileInput; onChange: (value: ProfileInput) => void; part: 'ideal' | 'background' | 'all' }) {
  const update = (key: keyof ProfileInput, text: string) => onChange({ ...value, [key]: text });
  return <div className="planning-fields">{part !== 'background' && <><fieldset className="direction-fieldset"><legend>想靠近的生活方向</legend><Directions selected={value.directions} onChange={(selected) => onChange({ ...value, directions: selected })} /></fieldset><label>理想生活的一句话<textarea value={value.description} onChange={(event) => update('description', event.target.value)} rows={3} placeholder="例如：每天有时间照顾身体和家人" /></label><label>你重视什么？<input value={value.values} onChange={(event) => update('values', event.target.value)} placeholder="例如：自由、陪伴、平静" /></label><label>希望生活带来什么感受？<input value={value.desiredFeeling} onChange={(event) => update('desiredFeeling', event.target.value)} placeholder="例如：安心、有余裕" /></label></>}{part !== 'ideal' && <><label>现在的生活背景<textarea value={value.background} onChange={(event) => update('background', event.target.value)} rows={3} placeholder="工作、学习、家庭或生活节奏" /></label><label>每天大约能投入多少时间？<input value={value.availableTime} onChange={(event) => update('availableTime', event.target.value)} placeholder="例如：20 分钟" /></label><label>目前最难的事情<input value={value.difficulty} onChange={(event) => update('difficulty', event.target.value)} placeholder="例如：很难持续" /></label><label>想养成的习惯<input value={value.habits} onChange={(event) => update('habits', event.target.value)} placeholder="例如：早睡、阅读" /></label><label>喜欢怎样与人相处？<input value={value.socialPreference} onChange={(event) => update('socialPreference', event.target.value)} placeholder="例如：保留独处，也愿意每周见朋友" /></label></>}</div>;
}

function PlanFields({ value, onChange }: { value: PlanInput; onChange: (value: PlanInput) => void }) {
  const update = (key: keyof PlanInput, data: string | number) => onChange({ ...value, [key]: data });
  return <div className="planning-fields"><label>具体目标 <span className="required">必填</span><input value={value.title} onChange={(event) => update('title', event.target.value)} placeholder="例如：每周散步三次" /></label><label>生活方向<select value={value.direction} onChange={(event) => update('direction', event.target.value)}>{directions.map((item) => <option key={item}>{item}</option>)}</select></label><div className="planning-row">{([['importance', '重要度'], ['urgency', '紧急度'], ['difficulty', '完成难度']] as const).map(([key, label]) => <label key={key}>{label}<select value={value[key]} onChange={(event) => update(key, Number(event.target.value))}>{[1, 2, 3, 4, 5].map((number) => <option key={number} value={number}>{number}</option>)}</select></label>)}</div><label>截止日期 <small>可选</small><input type="date" value={value.dueDate ?? ''} onChange={(event) => update('dueDate', event.target.value)} /></label><label>第一项现实行动 <span className="required">必填</span><input value={value.taskTitle} onChange={(event) => update('taskTitle', event.target.value)} placeholder="例如：今天晚饭后走 20 分钟" /></label><div className="planning-row"><label>行动类型<select value={value.taskKind} onChange={(event) => update('taskKind', event.target.value)}><option value="once">一次性</option><option value="daily">每日</option></select></label><label>完成后获得积分<input type="number" min="0" max="100" value={value.reward} onChange={(event) => update('reward', Number(event.target.value))} /></label></div></div>;
}

export function OnboardingPage({ datasetId, initialStep }: { datasetId: string; initialStep: number }) {
  const [step, setStep] = useState(initialStep);
  const [draft, setDraft] = useState<OnboardingDraft>(blankDraft);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const localKey = `ideal-life-onboarding:${datasetId}`;
  useEffect(() => { db.drafts.get(`onboarding:${datasetId}`).then((stored) => { const local = localStorage.getItem(localKey); if (local) { try { const parsed = JSON.parse(local) as { draft: OnboardingDraft; step: number }; setDraft(parsed.draft); setStep(parsed.step); } catch { if (stored?.kind === 'onboarding') setDraft(stored.data as OnboardingDraft); } } else if (stored?.kind === 'onboarding') setDraft(stored.data as OnboardingDraft); setLoaded(true); }); }, [datasetId, localKey]);
  useEffect(() => { if (!loaded) return; const timer = window.setTimeout(() => saveOnboardingDraft(draft, step).catch(() => undefined), 350); return () => window.clearTimeout(timer); }, [draft, step, loaded]);
  function changeDraft(next: OnboardingDraft) { localStorage.setItem(localKey, JSON.stringify({ draft: next, step })); setDraft(next); }
  async function advance(next: number) { setError(''); localStorage.setItem(localKey, JSON.stringify({ draft, step: next })); try { await saveOnboardingDraft(draft, next); setStep(next); } catch (cause) { localStorage.setItem(localKey, JSON.stringify({ draft, step })); setError(cause instanceof Error ? cause.message : '草稿暂时无法保存。'); } }
  async function finish() {
    setBusy(true); setError('');
    try { await finishOnboarding(draft); localStorage.removeItem(localKey); window.location.hash = '#/space'; }
    catch (cause) { setError(cause instanceof Error ? cause.message : '设定暂时无法保存。'); }
    finally { setBusy(false); }
  }
  if (!loaded) return <main className="onboarding-shell"><div role="status">正在打开引导草稿…</div></main>;
  return <main className="onboarding-shell"><section className="onboarding-card"><p className="eyebrow">开始你的第一章 · {step + 1} / 3</p><div className="onboarding-progress" aria-hidden="true"><span style={{ width: `${(step + 1) / 3 * 100}%` }} /></div><h1>{['你想怎样生活？', '现在的生活是什么样？', '先从哪一步开始？'][step]}</h1><p className="onboarding-card__intro">{['不用一次想清楚，先写下此刻向往的方向。', '这些背景能让未来的建议更贴近你的现实。可以略过暂时不想填写的内容。', '至少写下一个具体目标和一项行动。此刻可以先手动设定，之后再使用 AI 分析。'][step]}</p>{step === 0 ? <ProfileFields value={draft.profile} onChange={(profile) => changeDraft({ ...draft, profile })} part="ideal" /> : step === 1 ? <ProfileFields value={draft.profile} onChange={(profile) => changeDraft({ ...draft, profile })} part="background" /> : <PlanFields value={draft.plan} onChange={(plan) => changeDraft({ ...draft, plan })} />}{error && <p className="space-error" role="alert">{error}</p>}<footer>{step > 0 ? <button className="button" onClick={() => advance(step - 1)} disabled={busy}>上一步</button> : <span />}{step < 2 ? <button className="button button--primary" onClick={() => advance(step + 1)} disabled={busy}>下一步</button> : <button className="button button--primary" onClick={finish} disabled={busy}>{busy ? '正在保存…' : '确认计划，开始生活'}</button>}</footer></section></main>;
}

export function LifePage({ chapterId }: { chapterId: string }) {
  const profile = useLiveQuery(() => db.profiles.where('chapterId').equals(chapterId).first(), [chapterId]);
  const [form, setForm] = useState<ProfileInput>({ ...blankProfile, directions: [] });
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  function begin() { setForm(profile ? { ...profile, directions: [...profile.directions] } : { ...blankProfile, directions: [] }); setEditing(true); setMessage(''); }
  async function save() { setBusy(true); setError(''); try { await saveProfile(form); setEditing(false); setMessage('生活设定已保存。'); } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败。'); } finally { setBusy(false); } }
  return <main className="page planning-page"><div className="page__heading planning-heading"><div><p className="eyebrow">这一章，想靠近的生活</p><h1>理想生活</h1><p>想法可以改变。每一次修改都会保留新的理解。</p></div>{!editing && <button className="button button--primary" onClick={begin}>{profile ? '修改设定' : '写下设定'}</button>}</div>{message && <p className="space-notice" role="status">{message}</p>}{error && <p className="space-error" role="alert">{error}</p>}{editing ? <section className="planning-panel"><ProfileFields value={form} onChange={setForm} part="all" /><div className="planning-actions"><button className="button" onClick={() => setEditing(false)} disabled={busy}>取消</button><button className="button button--primary" onClick={save} disabled={busy}>保存设定</button></div></section> : <section className="planning-panel life-summary"><p className="eyebrow">我的方向</p><h2>{profile?.directions?.join(' · ') || '还未写下方向'}</h2><p>{profile?.description || '可以从一句想过的生活开始。'}</p><div className="life-facts">{[['价值观', profile?.values], ['期待的感受', profile?.desiredFeeling], ['当前背景', profile?.background], ['可投入时间', profile?.availableTime], ['主要困难', profile?.difficulty], ['想养成的习惯', profile?.habits], ['相处偏好', profile?.socialPreference]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value || '暂未填写'}</strong></div>)}</div></section>}</main>;
}

function localDay() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; }
export function GoalsPage({ chapterId }: { chapterId: string }) {
  const goals = useLiveQuery(() => db.goals.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const tasks = useLiveQuery(() => db.tasks.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const completions = useLiveQuery(() => db.completions.where('chapterId').equals(chapterId).toArray(), [chapterId]) ?? [];
  const [tab, setTab] = useState<'today' | 'goals' | 'history'>('today');
  const [adding, setAdding] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  useDialogFocus(adding, dialogRef, () => setAdding(false));
  const [form, setForm] = useState<PlanInput>({ ...blankPlan });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const today = localDay();
  const active = tasks.filter((task) => task.status === 'active' && !completions.some((entry) => entry.sourceId === task.sourceId && (task.kind === 'once' || entry.localDate === today)));
  async function add() { setBusy(true); setError(''); try { await addManualPlan(form); setAdding(false); setForm({ ...blankPlan }); setTab('goals'); setMessage('目标和行动已保存。'); } catch (cause) { setError(cause instanceof Error ? cause.message : '计划保存失败。'); } finally { setBusy(false); } }
  async function complete(task: TaskRecord) { setBusy(true); setError(''); try { const result = await completeTask({ taskId: task.id, operationId: crypto.randomUUID() }); setMessage(result.alreadyCompleted ? '今天已经完成过这项行动。' : `行动完成，获得 ${result.awarded} 积分。`); } catch (cause) { setError(cause instanceof Error ? cause.message : '行动暂时无法完成。'); } finally { setBusy(false); } }
  const byGoal = (goal: GoalRecord) => tasks.filter((task) => task.goalId === goal.id);
  const completionOf = (task: TaskRecord) => completions.filter((entry) => entry.taskId === task.id);
  return <main className="page planning-page"><div className="page__heading planning-heading"><div><h1>目标与行动</h1></div><button className="button button--primary" onClick={() => { setAdding(true); setError(''); }}>添加目标</button></div>{message && <p className="space-notice" role="status">{message}</p>}{error && <p className="space-error" role="alert">{error}</p>}<GoalAnalysis chapterId={chapterId} goals={goals.filter((goal) => goal.status === 'active')} /><div className="planning-tabs" role="tablist" aria-label="目标内容"><button role="tab" aria-selected={tab === 'today'} onClick={() => setTab('today')}>今日行动</button><button role="tab" aria-selected={tab === 'goals'} onClick={() => setTab('goals')}>全部目标</button><button role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>完成记录</button></div>{tab === 'today' && <section className="planning-panel"><h2>今天可以做的一步</h2>{active.length ? <ul className="goal-task-list">{active.map((task) => <li key={task.id}><div><strong>{task.title}</strong><span>{goals.find((goal) => goal.id === task.goalId)?.title} · {task.kind === 'daily' ? '每日' : '一次性'} · {task.reward} 积分</span></div><button className="button button--small" onClick={() => complete(task)} disabled={busy}>完成</button></li>)}</ul> : <p className="planning-empty">今天没有待完成的行动。可以添加一个目标，从小步开始。</p>}</section>}{tab === 'goals' && <div className="goal-cards">{[...goals].sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999)).map((goal) => <article className="goal-card" key={goal.id}><div className="goal-card__head"><span>{goal.direction || '生活方向'}</span><span>{goal.status === 'completed' ? '已完成' : goal.priority ? `建议顺序 ${goal.priority}` : '进行中'}</span></div><h2>{goal.title}</h2><p>重要度 {goal.importance} · 紧急度 {goal.urgency} · 难度 {goal.difficulty}{goal.dueDate ? ` · 截止 ${goal.dueDate}` : ''}</p>{goal.aiReason && <p>{goal.aiReason}</p>}<ul>{byGoal(goal).map((task) => <li key={task.id}>{task.title}<small>{task.kind === 'daily' ? '每日' : '一次性'} · {task.reward} 积分 · 已完成 {completionOf(task).length} 次</small></li>)}</ul></article>)}{!goals.length && <section className="planning-panel"><p className="planning-empty">还没有目标，先写下你现在最想做成的一件事。</p></section>}</div>}{tab === 'history' && <section className="planning-panel"><h2>已经走过的步子</h2>{completions.length ? <ul className="goal-task-list">{[...completions].sort((a: CompletionRecord, b: CompletionRecord) => b.completedAt.localeCompare(a.completedAt)).map((entry) => <li key={entry.id}><div><strong>{tasks.find((task) => task.id === entry.taskId)?.title ?? '历史行动'}</strong><span>{new Date(entry.completedAt).toLocaleString('zh-CN')}</span></div><strong>+{entry.reward}</strong></li>)}</ul> : <p className="planning-empty">完成第一项行动后，这里会留下记录。</p>}</section>}{adding && <div className="wizard-backdrop"><section className="chapter-wizard planning-dialog" role="dialog" aria-modal="true" aria-label="添加目标" ref={dialogRef} tabIndex={-1}><header><div><p className="eyebrow">先从一个具体行动开始</p><h2>添加目标</h2></div><button aria-label="关闭添加目标" onClick={() => setAdding(false)} disabled={busy}><ControlIcon name="close" /></button></header><div className="wizard-body"><p>这是你手动填写的行动。AI 建议需要单独分析，并经你确认后才会加入。</p><PlanFields value={form} onChange={setForm} /></div>{error && <p className="space-error" role="alert">{error}</p>}<footer><button className="button" onClick={() => setAdding(false)} disabled={busy}>取消</button><button className="button button--primary" onClick={add} disabled={busy}>{busy ? '正在保存…' : '保存目标与行动'}</button></footer></section></div>}</main>;
}
