import { useEffect, useState } from 'react';
import type { FileInfo, StateReply } from '@referee-flow/shared';
import { api } from '../src/api.ts';
import type { T } from '../src/i18n.ts';

/** The list of tournament records: start a new one, or open an earlier one. */
export function Records({ t, onClose, onSwitched }: {
  t: T;
  onClose: () => void;
  /** Called before the switch is shown; returning false keeps the current one (unsaved edits). */
  onSwitched: (r: StateReply) => boolean;
}) {
  const [files, setFiles] = useState<FileInfo[] | null>(null);
  const [keepSettings, setKeepSettings] = useState(true);
  const [keepRoster, setKeepRoster] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => { api.files().then(r => setFiles(r.files), () => setErr(t('diskFailed'))); }, [t]);

  const run = async (f: () => Promise<StateReply>) => {
    setErr('');
    try { onSwitched(await f()); } catch { setErr(t('diskFailed')); }
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('records')}>
        <h2>{t('records')}</h2>
        <p className="muted small">{t('recordsHelp')}</p>
        <div className="card col">
          <label className="check"><input type="checkbox" checked={keepSettings} onChange={e => setKeepSettings(e.target.checked)} /> {t('keepSettings')}</label>
          <label className="check"><input type="checkbox" checked={keepRoster} onChange={e => setKeepRoster(e.target.checked)} /> {t('keepRoster')}</label>
          <button className="btn primary" onClick={() => { if (confirm(t('newConfirm'))) run(() => api.newFile(keepSettings, keepRoster)); }}>{t('newTournament')}</button>
        </div>
        {err && <div className="msg err">{err}</div>}
        <ul className="files">
          {(files ?? []).map(f => (
            <li key={f.file}>
              <div className="grow">
                <b>{f.name || t('untitled')}</b>
                <div className="muted small">{t('started', { d: f.startedAt })} · {t('refCount', { n: f.referees })} · {f.file}</div>
              </div>
              {f.current
                ? <span className="tag">{t('current')}</span>
                : <button className="btn sm" onClick={() => run(() => api.openFile(f.file))}>{t('open')}</button>}
            </li>
          ))}
        </ul>
        <div className="row end"><button className="btn" onClick={onClose}>{t('close')}</button></div>
      </div>
    </div>
  );
}
