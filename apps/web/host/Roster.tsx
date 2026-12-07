import { useMemo, useState } from 'react';
import {
  NAT_NAMES_JA, refName, renumber, ROLES, safeFileName, toCsv,
  type Referee, type RenumberOrder, type StateReply,
} from '@referee-flow/shared';
import { failText, type Act } from '../src/api.ts';
import type { Lang, T } from '../src/i18n.ts';
import { RefereeDialog, newReferee } from './RefereeDialog.tsx';
import { RosterImport } from './RosterImport.tsx';
import { FromRecord } from './FromRecord.tsx';

/** The referees: read in from a sheet or an earlier tournament, numbered, and edited one by one. */
export function RosterPage({ t, lang, reply, act }: { t: T; lang: Lang; reply: StateReply; act: Act }) {
  const s = reply.state;
  const en = lang === 'en';
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Referee | null>(null);
  const [importing, setImporting] = useState(false);
  const [fromRecord, setFromRecord] = useState(false);
  const [renumbering, setRenumbering] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const shown = useMemo(() => {
    const k = q.normalize('NFKC').trim().toLowerCase();
    if (!k) return s.referees;
    return s.referees.filter(r => String(r.no) === k
      || [r.name, r.nameEn, r.nat, r.club, r.region, r.rank, r.note].some(v => v.normalize('NFKC').toLowerCase().includes(k)));
  }, [s.referees, q]);

  const nats = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of s.referees) m.set(r.nat || '', (m.get(r.nat || '') ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [s.referees]);
  const noNat = nats.find(([n]) => n === '')?.[1] ?? 0;

  const dayN = (id: string) => t('dayN', { n: s.days.findIndex(d => d.id === id) + 1 });
  const dayLabel = (r: Referee) => {
    const days = s.days.length < 2 || r.days === null ? '' : r.days.map(dayN).join('・') || t('noDays');
    const away = r.away.map(a => `${s.days.length > 1 ? dayN(a.dayId) + ' ' : ''}${a.from}〜${a.to}`);
    return [days, ...away].filter(Boolean).join(' / ');
  };
  const showDays = s.days.length > 1 || s.referees.some(r => r.away.length > 0);

  const exportCsv = () => {
    const rows = [
      [t('colNo'), t('colName'), t('colNameEn'), t('colNat'), t('colRank'), t('colClub'), t('colRegion'), t('colCannot'), t('colNote')],
      ...s.referees.map(r => [r.no, r.name, r.nameEn, r.nat, r.rank, r.club, r.region, r.cannot.join(' '), r.note]),
    ];
    const blob = new Blob([toCsv(rows)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${safeFileName(s.settings.name || t('navRoster'))}-${t('navRoster')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="entries">
      <div className="toolbar">
        <h2 className="grow">{t('navRoster')}</h2>
        <button className="btn primary" onClick={() => setImporting(true)}>{t('importRoster')}</button>
        <button className="btn" onClick={() => setFromRecord(true)}>{t('fromRecord')}</button>
        <button className="btn" onClick={() => setEditing(newReferee(s.referees))}>{t('addReferee')}</button>
      </div>
      <p className="help">{t('rosterHelp')}</p>
      {msg && <div className={`msg ${msg.kind}`}>{msg.text}</div>}

      {s.referees.length === 0 ? (
        <div className="empty">
          <p>{t('rosterEmpty')}</p>
        </div>
      ) : (
        <>
          <div className="filters">
            <input className="field" placeholder={t('search')} value={q} onChange={e => setQ(e.target.value)} />
            <span className="summary">{t('refCount', { n: s.referees.length })}</span>
            <span className="muted small">{t('natCount', { n: nats.filter(([n]) => n).length })}</span>
            {noNat > 0 && <span className="warn-text small">{t('noNatCount', { n: noNat })}</span>}
            <span className="spacer" />
            <button className="btn sm" onClick={() => setRenumbering(true)}>{t('renumber')}</button>
            <button className="btn sm" onClick={exportCsv}>{t('exportCsv')}</button>
          </div>
          <div className="chips natchips">
            {nats.filter(([n]) => n).map(([n, c]) => (
              <button key={n} className={`chipbtn${q === n ? ' on' : ''}`} onClick={() => setQ(q === n ? '' : n)}
                title={!en ? NAT_NAMES_JA[n] ?? '' : ''}>{n} {c}</button>
            ))}
          </div>
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="num">{t('colNo')}</th><th>{t('colName')}</th><th>{t('colNat')}</th><th>{t('colRank')}</th>
                  <th>{t('colClub')}</th><th>{t('colRegion')}</th><th>{t('colCannot')}</th>
                  {showDays && <th>{t('colDays')}</th>}
                  <th>{t('colNote')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.id} className="click" onClick={() => setEditing(r)}>
                    <td className="num refno">{r.no}</td>
                    <td><b>{refName(r, en)}</b>{r.name && r.nameEn && <div className="muted small">{en ? r.name : r.nameEn}</div>}</td>
                    <td className="nw">{r.nat ? <>{r.nat}{!en && NAT_NAMES_JA[r.nat] && <span className="muted small"> {NAT_NAMES_JA[r.nat]}</span>}</> : <span className="warn-text small">{t('natUnknown')}</span>}</td>
                    <td className="small">{r.rank}</td>
                    <td className="small">{r.club}</td>
                    <td className="small">{r.region}</td>
                    <td className="small">{r.cannot.length ? ROLES.filter(x => r.cannot.includes(x)).map(x => <span key={x} className="tag off">{x}</span>) : ''}</td>
                    {showDays && <td className="small">{dayLabel(r)}</td>}
                    <td className="small muted">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {editing && <RefereeDialog t={t} s={s} start={editing} act={act} onClose={() => setEditing(null)} />}
      {importing && (
        <RosterImport t={t} state={s} act={act} onClose={n => {
          setImporting(false);
          if (n) setMsg({ kind: 'ok', text: t('imported', { n }) });
        }} />
      )}
      {fromRecord && (
        <FromRecord t={t} state={s} current={reply.file} act={act} onClose={n => {
          setFromRecord(false);
          if (n) setMsg({ kind: 'ok', text: t('imported', { n }) });
        }} />
      )}
      {renumbering && (
        <RenumberDialog t={t} en={en} refs={s.referees} onClose={() => setRenumbering(false)} onApply={async numbers => {
          try {
            await act({ t: 'renumbered', numbers });
            setRenumbering(false);
            setMsg({ kind: 'ok', text: t('renumbered') });
          } catch (e) {
            setMsg({ kind: 'err', text: failText(e, t) });
          }
        }} />
      )}
    </div>
  );
}

/** Gives every referee a new number, in the order chosen. */
function RenumberDialog({ t, en, refs, onClose, onApply }: {
  t: T; en: boolean; refs: Referee[]; onClose: () => void; onApply: (numbers: Record<string, number>) => void;
}) {
  const [order, setOrder] = useState<RenumberOrder>('current');
  const [start, setStart] = useState(1);
  const ok = Number.isInteger(start) && start >= 1 && start + refs.length - 1 <= 9999;
  const numbers = ok ? renumber(refs, order, start, en) : {};
  const preview = ok ? [...refs].sort((a, b) => numbers[a.id] - numbers[b.id]).slice(0, 8) : [];
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('renumber')}>
        <h2>{t('renumber')}</h2>
        <p className="help">{t('renumberHelp')}</p>
        <div className="row">
          <label className="lbl"><span>{t('renumberOrder')}</span>
            <select className="field" value={order} onChange={e => setOrder(e.target.value as RenumberOrder)}>
              <option value="current">{t('orderCurrent')}</option>
              <option value="nat">{t('orderNat')}</option>
              <option value="name">{t('orderName')}</option>
            </select>
          </label>
          <label className="lbl"><span>{t('renumberStart')}</span>
            <input className="field narrow" type="number" min={1} max={9999} value={Number.isNaN(start) ? '' : start}
              onChange={e => setStart(e.target.value === '' ? NaN : Math.round(Number(e.target.value)))} />
          </label>
        </div>
        {ok && (
          <ul className="preview">
            {preview.map(r => <li key={r.id}><b className="num">{numbers[r.id]}</b> {refName(r, en)} <span className="muted small">{r.nat} ({t('wasNo', { n: r.no })})</span></li>)}
            {refs.length > preview.length && <li className="muted">…</li>}
          </ul>
        )}
        <div className="row end">
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn primary" disabled={!ok} onClick={() => { if (confirm(t('renumberConfirm'))) onApply(numbers); }}>{t('renumberDo')}</button>
        </div>
      </div>
    </div>
  );
}
