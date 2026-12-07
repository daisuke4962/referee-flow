import { useEffect, useMemo, useState } from 'react';
import {
  FIELDS, guessHeaderRow, guessMapping, learnMapping, planImport, readRows,
  type Field, type Mapping, type ParsedRow, type SheetsReply, type State,
} from '@referee-flow/shared';
import { api, ApiError, failText, newId, type Act } from '../src/api.ts';
import type { Key, T } from '../src/i18n.ts';

type Step = 'file' | 'map' | 'preview';

const SHEET_ERR: Record<string, Key> = {
  xls: 'sheetXls', damaged: 'sheetDamaged', empty: 'sheetEmpty', tooBig: 'sheetTooBig', unknown: 'sheetUnknown',
};
const PROBLEM: Record<ParsedRow['problems'][number], Key> = { name: 'pName', nat: 'pNat', no: 'pNo' };
const FIELD_KEY: Record<Field, Key> = {
  no: 'colNo', name: 'colName', lastName: 'fLastName', firstName: 'fFirstName', nameEn: 'colNameEn',
  nat: 'colNat', rank: 'colRank', club: 'colClub', region: 'colRegion', note: 'colNote',
};

/**
 * Reading a roster sheet in three steps: the file, which column is which field, and what will be added.
 * Nothing is written until the last step; the whole sheet then goes in as one action.
 */
export function RosterImport({ t, state, act, onClose }: { t: T; state: State; act: Act; onClose: (imported?: number) => void }) {
  const [step, setStep] = useState<Step>('file');
  const [fileName, setFileName] = useState('');
  const [book, setBook] = useState<SheetsReply | null>(null);
  const [sheet, setSheet] = useState(0);
  const [header, setHeader] = useState(0);
  const [mapping, setMapping] = useState<Mapping>({});
  const [learned, setLearned] = useState<Record<string, Field>>({});
  const [keepExisting, setKeepExisting] = useState(false);
  const [skipRows, setSkipRows] = useState<Set<number>>(new Set());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.learned().then(r => setLearned(r.learned), () => {}); }, []);

  const rows = book?.sheets[sheet]?.rows ?? [];
  const headings = rows[header] ?? [];
  const width = Math.max(0, ...rows.slice(header, header + 50).map(r => r.length));

  const choose = async (f: File | undefined) => {
    if (!f) return;
    setErr(''); setBusy(true); setFileName(f.name);
    try {
      const b = await api.readSheet(f);
      setBook(b);
      pickSheet(b, 0);
      setStep('map');
    } catch (e) {
      const code = e instanceof ApiError ? e.reply.sheet ?? (e.reply.error === 'disk' ? 'disk' : 'unknown') : 'unknown';
      setErr(code === 'disk' ? t('diskFailed') : t(SHEET_ERR[code] ?? 'sheetUnknown'));
    } finally {
      setBusy(false);
    }
  };
  const pickSheet = (b: SheetsReply, i: number) => {
    setSheet(i);
    const h = guessHeaderRow(b.sheets[i].rows);
    setHeader(h);
    setMapping(guessMapping(b.sheets[i].rows[h] ?? [], learned));
  };
  const pickHeader = (h: number) => { setHeader(h); setMapping(guessMapping(rows[h] ?? [], learned)); };
  const setField = (col: number, f: Field | '') => setMapping(m => {
    const next: Mapping = {};
    for (const [c, g] of Object.entries(m)) if (+c !== col && g !== f) next[+c] = g;   // a field goes to one column
    if (f) next[col] = f;
    return next;
  });

  const fields = new Set(Object.values(mapping));
  const hasName = fields.has('name') || fields.has('lastName') || fields.has('nameEn');

  const parsed = useMemo(() => (step === 'preview' ? readRows(rows, header, mapping, newId) : []), [step, rows, header, mapping]);
  const plan = useMemo(() => planImport(parsed, state.referees, { keepExisting, skipRows }), [parsed, state.referees, keepExisting, skipRows]);
  const withProblems = parsed.filter(r => r.problems.length);

  const doImport = async () => {
    if (!plan.referees.length) { setErr(t('nothingToImport')); return; }
    setBusy(true); setErr('');
    try {
      await act({ t: 'refereesAdded', source: fileName, referees: plan.referees });
      // Remembering the mapping is a convenience: a failure here does not undo the import.
      api.learn(learnMapping(headings, mapping)).catch(() => {});
      onClose(plan.referees.length);
    } catch (e) {
      setErr(failText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-back">
      <div className="modal wide" role="dialog" aria-label={t('importRoster')}>
        <h2>{t('importRoster')}{fileName && <span className="muted small"> — {fileName}</span>}</h2>

        {step === 'file' && (
          <>
            <p className="help">{t('importHelp')}</p>
            <label className="btn primary filebtn">
              {busy ? t('reading') : t('chooseFile')}
              <input type="file" accept=".xlsx,.csv,.tsv,.txt" disabled={busy} onChange={e => choose(e.target.files?.[0])} hidden />
            </label>
            <div className="row end">
              <button className="btn" onClick={() => onClose()}>{t('cancel')}</button>
            </div>
          </>
        )}

        {step === 'map' && book && (
          <>
            <div className="row">
              {book.sheets.length > 1 && (
                <label className="lbl"><span>{t('sheetName')}</span>
                  <select className="field" value={sheet} onChange={e => pickSheet(book, +e.target.value)}>
                    {book.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
                  </select>
                </label>
              )}
              <label className="lbl"><span>{t('headerRow')}</span>
                <select className="field" value={header} onChange={e => pickHeader(+e.target.value)}>
                  {rows.slice(0, 15).map((r, i) => <option key={i} value={i}>{t('rowN', { n: i + 1 })}: {r.filter(Boolean).slice(0, 4).join(' / ').slice(0, 40)}</option>)}
                </select>
              </label>
            </div>
            <p className="help">{t('mapHelp')}</p>
            <div className="tablewrap tall">
              <table className="table">
                <thead><tr><th>{t('colHeading')}</th><th>{t('colSample')}</th><th>{t('colField')}</th></tr></thead>
                <tbody>
                  {Array.from({ length: width }, (_, c) => (
                    <tr key={c} className={mapping[c] ? '' : 'dim'}>
                      <td><b>{headings[c] || `#${c + 1}`}</b></td>
                      <td className="muted small">{rows.slice(header + 1, header + 4).map(r => r[c] ?? '').filter(Boolean).join(' / ').slice(0, 60)}</td>
                      <td>
                        <select className="field" value={mapping[c] ?? ''} onChange={e => setField(c, e.target.value as Field | '')}>
                          <option value="">{t('ignore')}</option>
                          {FIELDS.map(f => <option key={f} value={f}>{t(FIELD_KEY[f])}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!hasName && <div className="msg err">{t('needName')}</div>}
            {hasName && !fields.has('nat') && <div className="msg info">{t('noNatCol')}</div>}
            {hasName && !fields.has('no') && <div className="msg info">{t('noNoCol')}</div>}
            <div className="row">
              <button className="btn" onClick={() => { setStep('file'); setBook(null); }}>{t('back')}</button>
              <span className="spacer" />
              <button className="btn" onClick={() => onClose()}>{t('cancel')}</button>
              <button className="btn primary" disabled={!hasName} onClick={() => { setSkipRows(new Set()); setStep('preview'); }}>{t('next')}</button>
            </div>
          </>
        )}

        {step === 'preview' && (
          <>
            <div className="msg ok">{t('willAdd', { n: plan.referees.length })}</div>
            {(plan.skippedExisting.length > 0 || keepExisting) && (
              <div className="row">
                {plan.skippedExisting.length > 0 && <span>{t('skippedExisting', { n: plan.skippedExisting.length })}</span>}
                <label className="check"><input type="checkbox" checked={keepExisting} onChange={e => setKeepExisting(e.target.checked)} /> {t('keepExisting')}</label>
              </div>
            )}
            {plan.skippedRepeat.length > 0 && <div>{t('skippedRepeat', { n: plan.skippedRepeat.length })} <span className="muted small">{plan.skippedRepeat.map(r => t('lines', { n: r.line })).join(', ')}</span></div>}
            {plan.renumbered.length > 0 && (
              <div className="msg info">{t('renumberedRows', { n: plan.renumbered.length })} <span className="small">{plan.renumbered.slice(0, 10).map(x => `${x.row.sheetNo}→${x.no}`).join(', ')}{plan.renumbered.length > 10 && ' …'}</span></div>
            )}
            {withProblems.length > 0 && (
              <div className="subcard">
                <b>{t('rowProblems')}</b>
                <ul className="problems">
                  {withProblems.map(r => (
                    <li key={r.line}>
                      <span className="num">{t('lines', { n: r.line })}</span>
                      <b>{r.ref.name || r.ref.nameEn || '—'}</b>
                      <span className="warn-text">{r.problems.map(p => t(PROBLEM[p])).join('・')}</span>
                      <span className="muted small">{(rows[r.line - 1] ?? []).filter(Boolean).join(' / ').slice(0, 60)}</span>
                      {!r.problems.includes('name') && (
                        <label className="check small"><input type="checkbox" checked={skipRows.has(r.line)}
                          onChange={e => setSkipRows(s => { const x = new Set(s); if (e.target.checked) x.add(r.line); else x.delete(r.line); return x; })} /> {t('skipRow')}</label>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="tablewrap tall">
              <table className="table">
                <thead><tr><th className="num">{t('colNo')}</th><th>{t('colName')}</th><th>{t('colNameEn')}</th><th>{t('colNat')}</th><th>{t('colRank')}</th><th>{t('colClub')}</th><th>{t('colRegion')}</th></tr></thead>
                <tbody>
                  {plan.referees.slice(0, 300).map(r => (
                    <tr key={r.id}>
                      <td className="num">{r.no}</td>
                      <td>{r.name}</td>
                      <td>{r.nameEn}</td>
                      <td>{r.nat || <span className="warn-text small">{t('natUnknown')}</span>}</td>
                      <td className="small">{r.rank}</td>
                      <td className="small">{r.club}</td>
                      <td className="small">{r.region}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {err && <div className="msg err">{err}</div>}
            <div className="row">
              <button className="btn" onClick={() => setStep('map')}>{t('back')}</button>
              <span className="spacer" />
              <button className="btn" onClick={() => onClose()}>{t('cancel')}</button>
              <button className="btn primary" disabled={busy || !plan.referees.length} onClick={doImport}>{t('doImport')}</button>
            </div>
          </>
        )}
        {err && step !== 'preview' && <div className="msg err">{err}</div>}
      </div>
    </div>
  );
}
