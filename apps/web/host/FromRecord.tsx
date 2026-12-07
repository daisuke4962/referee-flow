import { useEffect, useMemo, useState } from 'react';
import { planImport, refName, type FileInfo, type ParsedRow, type Referee, type State } from '@referee-flow/shared';
import { api, failText, newId, type Act } from '../src/api.ts';
import type { T } from '../src/i18n.ts';

/**
 * Referees taken from an earlier tournament's roster: the same people come year after year. Their
 * numbers are kept when free; the days they come and their times away are not carried over.
 */
export function FromRecord({ t, state, current, act, onClose }: {
  t: T; state: State; current: string; act: Act; onClose: (added?: number) => void;
}) {
  const [files, setFiles] = useState<FileInfo[] | null>(null);
  const [file, setFile] = useState('');
  const [source, setSource] = useState<Referee[] | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.files().then(r => setFiles(r.files.filter(f => f.file !== current && f.referees > 0)), () => setErr(t('diskFailed')));
  }, [current, t]);

  const pick = async (f: string) => {
    setFile(f); setSource(null); setOff(new Set()); setErr('');
    if (!f) return;
    try { setSource((await api.rosterOf(f)).referees); } catch { setErr(t('diskFailed')); }
  };

  // Ids are made once per roster read, so the plan does not change under the chair's clicks.
  const rows = useMemo<ParsedRow[]>(() => (source ?? []).map((r, i) => ({
    line: i + 1, ref: { ...r, id: newId(), days: null, away: [] }, sheetNo: r.no, problems: [],
  })), [source]);
  const plan = useMemo(() => planImport(rows, state.referees, { skipRows: new Set(rows.filter(r => off.has(r.ref.id)).map(r => r.line)) }),
    [rows, state.referees, off]);
  const existing = new Set(plan.skippedExisting.map(r => r.ref.id));
  const newNo = new Map(plan.referees.map(r => [r.id, r.no]));

  const add = async () => {
    setBusy(true); setErr('');
    try {
      const name = files?.find(f => f.file === file)?.name || file;
      await act({ t: 'refereesAdded', source: name, referees: plan.referees });
      onClose(plan.referees.length);
    } catch (e) { setErr(failText(e, t)); } finally { setBusy(false); }
  };

  return (
    <div className="modal-back">
      <div className="modal wide" role="dialog" aria-label={t('fromRecord')}>
        <h2>{t('fromRecord')}</h2>
        <p className="help">{t('fromRecordHelp')}</p>
        {files && files.length === 0 && <div className="msg info">{t('noOtherRecords')}</div>}
        {files && files.length > 0 && (
          <label className="lbl"><span>{t('pickRecord')}</span>
            <select className="field" value={file} onChange={e => pick(e.target.value)}>
              <option value="">—</option>
              {files.map(f => <option key={f.file} value={f.file}>{f.name || t('untitled')} ({f.startedAt}, {t('refCount', { n: f.referees })})</option>)}
            </select>
          </label>
        )}
        {source && (
          <>
            <div className="row">
              <span className="summary">{t('willAdd', { n: plan.referees.length })}</span>
              {existing.size > 0 && <span className="muted small">{t('skippedExisting', { n: existing.size })}</span>}
              {plan.renumbered.length > 0 && <span className="warn-text small">{t('renumberedRows', { n: plan.renumbered.length })}</span>}
              <span className="spacer" />
              <button className="btn sm" onClick={() => setOff(new Set())}>{t('selectAll')}</button>
              <button className="btn sm" onClick={() => setOff(new Set(rows.map(r => r.ref.id)))}>{t('selectNone')}</button>
            </div>
            <div className="tablewrap tall">
              <table className="table">
                <thead><tr><th /><th className="num">{t('colNo')}</th><th>{t('colName')}</th><th>{t('colNat')}</th><th>{t('colRank')}</th><th>{t('colClub')}</th></tr></thead>
                <tbody>
                  {rows.map(({ ref: r, sheetNo }) => {
                    const here = existing.has(r.id);
                    const no = newNo.get(r.id);
                    return (
                      <tr key={r.id} className={here || off.has(r.id) ? 'dim' : ''}>
                        <td><input type="checkbox" disabled={here} checked={!here && !off.has(r.id)} aria-label={refName(r)}
                          onChange={() => setOff(s => { const x = new Set(s); if (x.has(r.id)) x.delete(r.id); else x.add(r.id); return x; })} /></td>
                        <td className="num">{no ?? sheetNo}{no !== undefined && no !== sheetNo && <span className="warn-text small"> ({t('wasNo', { n: sheetNo ?? '' })})</span>}</td>
                        <td>{refName(r)}{here && <span className="tag idle">{t('alreadyOnRoster')}</span>}</td>
                        <td>{r.nat}</td>
                        <td className="small">{r.rank}</td>
                        <td className="small">{r.club}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        {err && <div className="msg err">{err}</div>}
        <div className="row end">
          <button className="btn" onClick={() => onClose()}>{t('cancel')}</button>
          <button className="btn primary" disabled={busy || !plan.referees.length} onClick={add}>{t('doImport')}</button>
        </div>
      </div>
    </div>
  );
}
