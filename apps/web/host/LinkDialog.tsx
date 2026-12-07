import { useMemo, useState } from 'react';
import {
  BOUT_FIELDS, clock, guessBoutMapping, guessHeaderRow, readBoutSheet,
  type BoutField, type BoutMapping, type SheetsReply, type StateReply,
} from '@referee-flow/shared';
import { api, ApiError, failText, type Act } from '../src/api.ts';
import type { Key, T } from '../src/i18n.ts';

const SHEET_ERR: Record<string, Key> = {
  xls: 'sheetXls', damaged: 'sheetDamaged', empty: 'sheetEmpty', tooBig: 'sheetTooBig', unknown: 'sheetUnknown',
};
const FIELD_KEY: Record<BoutField, Key> = {
  court: 'bfCourt', no: 'bfNo', cat: 'bfCat', round: 'bfRound', event: 'bfEvent', start: 'bfStart',
  blue: 'bfBlue', blueNat: 'bfBlueNat', blueClub: 'bfBlueClub', red: 'bfRed', redNat: 'bfRedNat', redClub: 'bfRedClub',
};

/** Where the day's bouts come from: Court Flow on the venue's network, or a bout sheet. */
export function LinkDialog({ t, reply, act, onClose }: { t: T; reply: StateReply; act: Act; onClose: () => void }) {
  const s = reply.state;
  const [kind, setKind] = useState(s.link.kind);
  const [url, setUrl] = useState(s.link.kind === 'courtflow' ? s.link.url : 'http://localhost:8790');
  const [importing, setImporting] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const urlOk = /^https?:\/\/[^\s]{1,200}$/.test(url.trim());

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await act({ t: 'link', link: kind === 'sheet' ? { kind: 'sheet' } : { kind: 'courtflow', url: url.trim().replace(/\/+$/, '') } });
      onClose();
    } catch (e) { setErr(failText(e, t)); } finally { setBusy(false); }
  };

  if (importing) return <BoutSheetImport t={t} act={act} onClose={done => { setImporting(false); if (done) onClose(); }} />;

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('linkTitle')}>
        <h2>{t('linkTitle')}</h2>
        <label className="radio"><input type="radio" checked={kind === 'courtflow'} onChange={() => setKind('courtflow')} /> {t('linkCourtFlow')}</label>
        {kind === 'courtflow' && (
          <div className="indent">
            <p className="help">{t('linkCourtFlowHelp')}</p>
            <input className="field wide" value={url} onChange={e => setUrl(e.target.value)} placeholder="http://localhost:8790" />
            {!urlOk && <div className="err-text small">{t('linkBadUrl')}</div>}
          </div>
        )}
        <label className="radio"><input type="radio" checked={kind === 'sheet'} onChange={() => setKind('sheet')} /> {t('linkSheet')}</label>
        {kind === 'sheet' && (
          <div className="indent">
            <p className="help">{t('linkSheetHelp')}</p>
            {s.sheet
              ? <p>{t('sheetLoaded', { file: s.sheet.source, n: s.sheet.bouts.length, done: s.sheet.done.length })}</p>
              : <p className="muted">{t('sheetNone')}</p>}
            <button className="btn sm" onClick={() => setImporting(true)}>{s.sheet ? t('sheetReplace') : t('sheetImport')}</button>
          </div>
        )}
        {err && <div className="msg err">{err}</div>}
        <div className="row end">
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn primary" disabled={busy || (kind === 'courtflow' && !urlOk)} onClick={save}>{t('save')}</button>
        </div>
      </div>
    </div>
  );
}

/** Reading a bout sheet: the file, which column is which, and what was read. */
function BoutSheetImport({ t, act, onClose }: { t: T; act: Act; onClose: (done: boolean) => void }) {
  const [fileName, setFileName] = useState('');
  const [book, setBook] = useState<SheetsReply | null>(null);
  const [sheet, setSheet] = useState(0);
  const [header, setHeader] = useState(0);
  const [mapping, setMapping] = useState<BoutMapping>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const rows = book?.sheets[sheet]?.rows ?? [];
  const headings = rows[header] ?? [];
  const width = Math.max(0, ...rows.slice(header, header + 50).map(r => r.length));
  const fields = new Set(Object.values(mapping));
  const ready = fields.has('court') && fields.has('no');
  const read = useMemo(() => (book && ready ? readBoutSheet(rows, header, mapping) : null), [book, ready, rows, header, mapping]);

  const choose = async (f: File | undefined) => {
    if (!f) return;
    setErr(''); setBusy(true); setFileName(f.name);
    try {
      const b = await api.readSheet(f);
      setBook(b);
      pick(b, 0);
    } catch (e) {
      const code = e instanceof ApiError ? e.reply.sheet ?? (e.reply.error === 'disk' ? 'disk' : 'unknown') : 'unknown';
      setErr(code === 'disk' ? t('diskFailed') : t(SHEET_ERR[code] ?? 'sheetUnknown'));
    } finally { setBusy(false); }
  };
  const pick = (b: SheetsReply, i: number) => {
    setSheet(i);
    const h = guessHeaderRow(b.sheets[i].rows);
    setHeader(h);
    setMapping(guessBoutMapping(b.sheets[i].rows[h] ?? []));
  };
  const setField = (c: number, f: BoutField | '') => setMapping(m => {
    const next: BoutMapping = {};
    for (const [k, g] of Object.entries(m)) if (+k !== c && g !== f) next[+k] = g;
    if (f) next[c] = f;
    return next;
  });
  const doImport = async () => {
    if (!read?.bouts.length) return;
    setBusy(true); setErr('');
    try {
      await act({ t: 'sheetBouts', source: fileName, bouts: read.bouts, competitors: read.competitors }, { t: 'link', link: { kind: 'sheet' } });
      onClose(true);
    } catch (e) { setErr(failText(e, t)); } finally { setBusy(false); }
  };

  return (
    <div className="modal-back">
      <div className="modal wide" role="dialog" aria-label={t('sheetImport')}>
        <h2>{t('sheetImport')}{fileName && <span className="muted small"> — {fileName}</span>}</h2>
        {!book && (
          <>
            <p className="help">{t('sheetImportHelp')}</p>
            <label className="btn primary filebtn">
              {busy ? t('reading') : t('chooseFile')}
              <input type="file" accept=".xlsx,.csv,.tsv,.txt" disabled={busy} onChange={e => choose(e.target.files?.[0])} hidden />
            </label>
          </>
        )}
        {book && (
          <>
            <div className="row">
              {book.sheets.length > 1 && (
                <label className="lbl"><span>{t('sheetName')}</span>
                  <select className="field" value={sheet} onChange={e => pick(book, +e.target.value)}>
                    {book.sheets.map((x, i) => <option key={i} value={i}>{x.name}</option>)}
                  </select>
                </label>
              )}
              <label className="lbl"><span>{t('headerRow')}</span>
                <select className="field" value={header} onChange={e => { setHeader(+e.target.value); setMapping(guessBoutMapping(rows[+e.target.value] ?? [])); }}>
                  {rows.slice(0, 15).map((r, i) => <option key={i} value={i}>{t('rowN', { n: i + 1 })}: {r.filter(Boolean).slice(0, 4).join(' / ').slice(0, 40)}</option>)}
                </select>
              </label>
            </div>
            <div className="tablewrap">
              <table className="table">
                <thead><tr><th>{t('colHeading')}</th><th>{t('colSample')}</th><th>{t('colField')}</th></tr></thead>
                <tbody>
                  {Array.from({ length: width }, (_, c) => (
                    <tr key={c} className={mapping[c] ? '' : 'dim'}>
                      <td><b>{headings[c] || `#${c + 1}`}</b></td>
                      <td className="muted small">{rows.slice(header + 1, header + 4).map(r => r[c] ?? '').filter(Boolean).join(' / ').slice(0, 60)}</td>
                      <td>
                        <select className="field" value={mapping[c] ?? ''} onChange={e => setField(c, e.target.value as BoutField | '')}>
                          <option value="">{t('ignore')}</option>
                          {BOUT_FIELDS.map(f => <option key={f} value={f}>{t(FIELD_KEY[f])}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!ready && <div className="msg err">{t('sheetNeedCourtNo')}</div>}
            {read && (
              <>
                <div className="msg ok">{t('sheetWillRead', { n: read.bouts.length, c: read.courts })}</div>
                {read.skipped.length > 0 && <div className="msg info">{t('sheetSkipped', { rows: read.skipped.slice(0, 15).join(', ') })}</div>}
                {read.badNat.length > 0 && <div className="msg info">{t('sheetBadNat', { rows: read.badNat.slice(0, 15).join(', ') })}</div>}
                <div className="tablewrap">
                  <table className="table">
                    <tbody>
                      {read.bouts.slice(0, 8).map(b => (
                        <tr key={b.id}>
                          <td className="num">{b.label}</td><td>{b.catName} {b.round}</td><td className="num">{b.start ? clock(b.start) : ''}</td>
                          <td>{b.sides.map(x => (x.entry ? `${read.competitors[x.entry].name} ${read.competitors[x.entry].nats.join('')}` : '—')).join(' / ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
        {err && <div className="msg err">{err}</div>}
        <div className="row">
          {book && <button className="btn" onClick={() => setBook(null)}>{t('back')}</button>}
          <span className="spacer" />
          <button className="btn" onClick={() => onClose(false)}>{t('cancel')}</button>
          {book && <button className="btn primary" disabled={busy || !read?.bouts.length} onClick={doImport}>{t('sheetDoImport')}</button>}
        </div>
      </div>
    </div>
  );
}
