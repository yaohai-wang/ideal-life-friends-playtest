import { useCallback, useEffect, useState, type ReactNode } from 'react';
import './playtest-gate.css';
export function PlaytestGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<'loading' | 'locked' | 'ready'>('loading');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [aiConfigured, setAiConfigured] = useState(false);
  const check = useCallback(async () => {
    setError('');
    try {
      const response = await fetch('/api/playtest/session');
      if (!response.ok) throw new Error('暂时连不上试玩服务，请稍后重试。');
      const value = await response.json() as { authenticated: boolean; aiConfigured: boolean };
      setAiConfigured(value.aiConfigured);
      setPhase(value.authenticated ? 'ready' : 'locked');
    } catch (cause) {
      setPhase('locked');
      setError(cause instanceof Error ? cause.message : '暂时连不上试玩服务。');
    }
  }, []);
  useEffect(() => {
    void check();
    const expired = () => { setPhase('locked'); setError('访问已过期，请重新输入访问码。你的本地记录仍然保留。'); };
    window.addEventListener('playtest:expired', expired);
    return () => window.removeEventListener('playtest:expired', expired);
  }, [check]);
  if (phase === 'ready') return <>{!aiConfigured && <aside className="playtest-notice" role="status">AI 功能尚未开放，可先体验房间布置与本地存档。</aside>}{children}</>;
  return <main className="playtest-entry">
    <section className="playtest-card" aria-labelledby="playtest-title">
      <p className="playtest-label">朋友试玩</p>
      <h1 id="playtest-title">理想生活</h1>
      {phase === 'loading' ? <p role="status">正在打开试玩入口…</p> : <form onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError('');
        try {
          const response = await fetch('/api/playtest/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
          const value = await response.json() as { error?: string; aiConfigured?: boolean };
          if (!response.ok) throw new Error(value.error || '暂时无法进入，请重试。');
          setCode(''); setAiConfigured(Boolean(value.aiConfigured)); setPhase('ready');
        } catch (cause) { setError(cause instanceof Error ? cause.message : '暂时无法进入。'); }
        finally { setBusy(false); }
      }}>
        <label htmlFor="playtest-code">输入朋友发给你的访问码</label>
        <input id="playtest-code" type="password" autoComplete="current-password" autoCapitalize="none" spellCheck={false} value={code} onChange={event => setCode(event.target.value)} required maxLength={128} disabled={busy} aria-describedby={error ? 'playtest-error' : undefined} />
        {error && <p id="playtest-error" className="playtest-error" role="alert">{error}</p>}
        <button type="submit" disabled={busy || !code.trim()}>{busy ? '正在进入…' : '进入小屋'}</button>
      </form>}
      <p className="playtest-help">记录保存在当前浏览器，换设备不会自动同步。可以在小屋的“设置与备份”中下载存档。</p>
      <p className="playtest-help">使用 AI 时，你提交的目标、手记或房间截图会交给 OpenAI 处理。分析每天最多 12 次，出图最多 2 次；全站也设有用量上限。AI 结果请在 10 分钟内查询并保存。</p>
    </section>
  </main>;
}
