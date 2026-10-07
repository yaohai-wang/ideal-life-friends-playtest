import { useEffect, useState } from 'react';
import { FirstUseTip, pointsHelp, pricesHelp } from '../../components/FirstUseTip';
import { useFirstUseHints } from '../../hooks/useFirstUseHints';
import { exportBackup, inspectBackup, restoreBackup, type BackupPreview } from '../../domain/backup';

export function SettingsPage({ revision, datasetId }: { revision: number; datasetId: string }) {
  const { seen, dismiss } = useFirstUseHints(datasetId);
  const [aiStatus, setAiStatus] = useState<{ aiConfigured: boolean; models: { goal: string; room: string; future: string; image: string; imageQuality: string } }>();
  useEffect(() => { fetch('/api/health').then((response) => response.json()).then(setAiStatus).catch(() => undefined); }, []);
  const [preview, setPreview] = useState<BackupPreview>();
  const [previewRevision, setPreviewRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function exportFile() {
    setBusy(true); setError(''); setMessage('');
    try {
      const { blob, manifest } = await exportBackup();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = `理想生活备份-${manifest.exportedAt.slice(0, 10)}.zip`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`已导出 ${manifest.chapterCount} 个章节、${manifest.imageCount} 张图片。`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '导出失败。'); }
    finally { setBusy(false); }
  }
  async function chooseFile(file?: File) {
    setPreview(undefined); setError(''); setMessage('');
    if (!file) return;
    setBusy(true);
    try { const inspected = await inspectBackup(file); setPreview(inspected); setPreviewRevision(revision); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '备份检查失败。'); }
    finally { setBusy(false); }
  }
  async function restore() {
    if (!preview) return;
    setBusy(true); setError('');
    try { await restoreBackup(preview, previewRevision); window.location.hash = '#/space'; window.location.reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '恢复失败，原记录仍保留。'); setBusy(false); }
  }
  return <main className="page settings-page">
    <p className="panel-intro">记录存在这个浏览器里，备份后可以带走。</p>
    {message && <p className="space-notice" role="status">{message}</p>}{error && <p className="space-error" role="alert">{error}</p>}
    <div className="settings-grid">
      <section className="settings-card"><h2>留一份备份</h2><p>把记录、房间和图片一起带走。</p><button className="button button--primary" disabled={busy} onClick={exportFile}>{busy ? '正在打包…' : '下载备份 ZIP'}</button></section>
      <section className="settings-card"><h2>找回以前的记录</h2><p>选好备份后，会先给你看看里面的内容。</p><label className="settings-file">选择备份 ZIP<input type="file" accept=".zip,application/zip" disabled={busy} onChange={(event) => chooseFile(event.target.files?.[0])} /></label>
        {preview && <div className="restore-preview"><h3>找到这些记录</h3><dl><div><dt>备份时间</dt><dd>{new Date(preview.manifest.exportedAt).toLocaleString('zh-CN')}</dd></div><div><dt>章节</dt><dd>{preview.data.chapters.length} 个</dd></div><div><dt>图片</dt><dd>{preview.manifest.imageCount} 张</dd></div><div><dt>累计积分</dt><dd>{preview.data.wallets[0].lifetimeGrowth}</dd></div><div><dt>可用积分</dt><dd>{preview.data.wallets[0].spendable}</dd></div></dl><p>恢复会替换当前全部记录。想留住现在的内容，可以先备份。</p><div className="restore-preview__actions"><button className="button" onClick={exportFile} disabled={busy}>先备份当前记录</button><button className="button button--primary" onClick={restore} disabled={busy}>{busy ? '正在恢复…' : '确认替换并恢复'}</button></div></div>}
      </section>
      {!seen.models && <FirstUseTip name="AI 小提示" onDismiss={() => dismiss('models')}><p>AI 会帮你整理愿望、记下积分，也能画出未来的家。</p></FirstUseTip>}
      <details className="settings-card settings-guide"><summary>使用说明</summary>
        <details className="quiet-details"><summary>积分怎么算</summary><p>{pointsHelp}</p></details>
        <details className="quiet-details"><summary>家具价格</summary><p>{pricesHelp}</p></details>
        <details className="quiet-details"><summary>AI 模型信息</summary>
          {aiStatus ? <><p>{aiStatus.aiConfigured ? 'AI 已配置。' : 'AI 暂未配置，仍可以布置房间和记账。'}</p><div className="model-routing"><div><span>愿景与手记</span><strong>{aiStatus.models.goal}</strong></div><div><span>理解房间</span><strong>{aiStatus.models.room}</strong></div><div><span>构思画面</span><strong>{aiStatus.models.future}</strong></div><div><span>绘制图片</span><strong>{aiStatus.models.image}</strong></div></div></> : <p>暂时没读到 AI 配置，稍后再试。</p>}
        </details>
      </details>
    </div>
  </main>;
}
