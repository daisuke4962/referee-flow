import { useMemo, useState } from 'react';
import {
  KYORUGI_ROLES, POOMSAE_ROLES, refereeCounts, safeFileName, toCsv,
  type Presence, type Role, type StateReply,
} from '@referee-flow/shared';
import { failText, useLive, type Act } from '../src/api.ts';
import type { Key, Lang, T } from '../src/i18n.ts';

const P_KEY: Record<Presence, Key> = { in: 'prIn', break: 'prBreak', out: 'prOut' };
const secondsNow = () => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };

/** Attendance (here, on a break, gone) and what each referee has done. */
export function PresencePage({ t, lang, reply, act, liveV }: { t: T; lang: Lang; reply: StateReply; act: Act; liveV: number }) {
  const s = reply.state;
  const live = useLive(liveV, reply.rev, reply.file);
  const en = lang === 'en';
  const counts = useMemo(() => refereeCounts(s), [s]);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<Presence | ''>('');
  const [err, setErr] = useState('');
  const roles: Role[] = [...(s.settings.kyorugi ? KYORUGI_ROLES.filter(r => (r !== 'TA' || s.settings.ta || s.settings.panelRules.some(x => x.ta)) && (r !== 'RJ' || s.settings.rj || s.settings.panelRules.some(x => x.rj))) : []), ...(s.settings.poomsae ? POOMSAE_ROLES : [])];
  const pres = (id: string): Presence => s.presence[id]?.presence ?? 'in';
  const k = q.normalize('NFKC').trim().toLowerCase();
  const shown = s.referees.filter(r => (!only || pres(r.id) === only)
    && (!k || String(r.no) === k || [r.name, r.nameEn, r.nat].some(x => x.normalize('NFKC').toLowerCase().includes(k))));
  const tally = { in: 0, break: 0, out: 0 } as Record<Presence, number>;
  for (const r of s.referees) tally[pres(r.id)]++;

  const set = async (ref: string, p: Presence) => {
    setErr('');
    try { await act({ t: 'presence', ref, presence: p, at: secondsNow() }); } catch (e) { setErr(failText(e, t)); }
  };

  const exportCsv = () => {
    const rows = [
      [t('colNo'), t('colName'), t('colNameEn'), t('colNat'), t('presence'), t('cDone'), t('cComing'), ...roles, t('cBouts')],
      ...s.referees.map(r => {
        const c = counts[r.id];
        return [r.no, r.name, r.nameEn, r.nat, t(P_KEY[pres(r.id)]), c.done, c.coming, ...roles.map(x => c.roles[x]),
          c.bouts.map(b => `${s.days.length > 1 ? `${b.dayN}:` : ''}${b.label} ${b.slot}`).join(' ')];
      }),
    ];
    const blob = new Blob([toCsv(rows)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${safeFileName(s.settings.name || t('navPresence'))}-${t('cCsvName')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div>
      <div className="toolbar">
        <h2>{t('navPresence')}</h2>
        <span className="spacer" />
        <button className="btn sm" onClick={exportCsv} disabled={!s.referees.length}>{t('cCsv')}</button>
      </div>
      <p className="help">{t('presenceHelp')}</p>
      <div className="row">
        <input className="field" placeholder={t('search')} value={q} onChange={e => setQ(e.target.value)} />
        <div className="seg">
          <button className={only === '' ? 'on' : ''} onClick={() => setOnly('')}>{t('all')} {s.referees.length}</button>
          {(['in', 'break', 'out'] as Presence[]).map(p => <button key={p} className={only === p ? 'on' : ''} onClick={() => setOnly(p)}>{t(P_KEY[p])} {tally[p]}</button>)}
        </div>
      </div>
      {err && <div className="msg err">{err}</div>}
      <div className="tablewrap">
        <table className="table">
          <thead>
            <tr>
              <th className="num">{t('colNo')}</th><th>{t('colName')}</th><th>{t('colNat')}</th><th>{t('presence')}</th>
              <th className="num" title={t('cDoneHelp')}>{t('cDone')}</th><th className="num">{t('cComing')}</th><th className="num">{t('cProposed')}</th>
              {roles.map(x => <th key={x} className="num">{x}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map(r => {
              const c = counts[r.id];
              const p = pres(r.id);
              return (
                <tr key={r.id} className={p === 'in' ? '' : 'dim'}>
                  <td className="num refno">{r.no}</td>
                  <td>{en ? r.nameEn || r.name : r.name || r.nameEn}</td>
                  <td>{r.nat}</td>
                  <td>
                    <div className="seg sm">
                      {(['in', 'break', 'out'] as Presence[]).map(x => (
                        <button key={x} className={p === x ? `on pr-${x}` : ''} onClick={() => p !== x && set(r.id, x)}>{t(P_KEY[x])}</button>
                      ))}
                    </div>
                  </td>
                  <td className="num">{c.done}</td>
                  <td className="num">{c.coming}</td>
                  <td className="num muted">{live?.plan?.load[r.id]?.proposed ?? 0}</td>
                  {roles.map(x => <td key={x} className="num">{c.roles[x] || ''}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
