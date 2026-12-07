import { useState } from 'react';
import {
  blankReferee, checkReferee, KYORUGI_ROLES, nextNumber, POOMSAE_ROLES, readNat,
  type Referee, type Role, type State,
} from '@referee-flow/shared';
import { failText, newId, type Act } from '../src/api.ts';
import type { Key, T } from '../src/i18n.ts';

export const newReferee = (refs: Referee[]) => blankReferee(newId(), nextNumber(refs.map(r => r.no)));

const ROLE_KEY: Record<Role, Key> = { CR: 'roleCR', J: 'roleJ', TA: 'roleTA', RJ: 'roleRJ', PR: 'rolePR', PJ: 'rolePJ' };

/** One referee: add, change or remove. */
export function RefereeDialog({ t, s, start, act, onClose }: { t: T; s: State; start: Referee; act: Act; onClose: () => void }) {
  const isNew = !s.referees.some(r => r.id === start.id);
  const [r, setR] = useState<Referee>(start);
  const [natText, setNatText] = useState(start.nat);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Referee>) => { setErr(''); setR(x => ({ ...x, ...p })); };

  const nat = readNat(natText);
  const candidate: Referee = { ...r, nat: nat ?? '' };
  const problems = checkReferee(candidate, s.days);
  const taken = s.referees.find(x => x.id !== r.id && x.no === r.no);
  const has = (f: string) => problems.some(p => p.field === f);
  const canSave = !busy && !problems.length && nat !== null && !taken;

  const save = async () => {
    setBusy(true);
    try { await act({ t: 'referee', referee: candidate }); onClose(); } catch (e) { setErr(failText(e, t)); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!confirm(t('removeRefConfirm', { n: r.no }))) return;
    setBusy(true);
    try { await act({ t: 'refereeRemoved', id: r.id }); onClose(); } catch (e) { setErr(failText(e, t)); } finally { setBusy(false); }
  };

  const toggleRole = (role: Role) => set({ cannot: r.cannot.includes(role) ? r.cannot.filter(x => x !== role) : [...r.cannot, role] });
  const allDays = r.days === null;
  const toggleDay = (id: string) => {
    const cur = r.days ?? s.days.map(d => d.id);
    const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
    set({ days: next.length === s.days.length ? null : s.days.map(d => d.id).filter(x => next.includes(x)) });
  };
  const onDay = (id: string) => allDays || r.days!.includes(id);

  return (
    <div className="modal-back">
      <div className="modal" role="dialog" aria-label={t(isNew ? 'addReferee' : 'editReferee')}>
        <h2>{t(isNew ? 'addReferee' : 'editReferee')}</h2>
        <div className="grid">
          <label className={`lbl${has('no') || taken ? ' bad' : ''}`}><span>{t('colNo')}</span>
            <input className="field" type="number" min={1} max={9999} value={Number.isNaN(r.no) ? '' : r.no}
              onChange={e => set({ no: e.target.value === '' ? NaN : Math.round(Number(e.target.value)) })} />
            {taken && <span className="err-text">{t('noTakenBy', { n: r.no, name: taken.name || taken.nameEn })}</span>}
          </label>
          <label className={`lbl${has('name') ? ' bad' : ''}`}><span>{t('colName')}</span>
            <input className="field" value={r.name} maxLength={100} onChange={e => set({ name: e.target.value })} /></label>
          <label className="lbl"><span>{t('colNameEn')}</span>
            <input className="field" value={r.nameEn} maxLength={100} onChange={e => set({ nameEn: e.target.value })} /></label>
          <label className={`lbl${nat === null ? ' bad' : ''}`}><span>{t('colNat')}</span>
            <input className="field" value={natText} maxLength={40} placeholder="JPN" onChange={e => { setErr(''); setNatText(e.target.value); }}
              onBlur={() => { if (nat) setNatText(nat); }} />
            {nat === null ? <span className="err-text">{t('natBad')}</span> : nat && nat !== natText.trim() && <span className="muted small">→ {nat}</span>}
          </label>
          <label className="lbl"><span>{t('colRank')}</span>
            <input className="field" value={r.rank} maxLength={100} onChange={e => set({ rank: e.target.value })} /></label>
          <label className="lbl"><span>{t('colClub')}</span>
            <input className="field" value={r.club} maxLength={100} onChange={e => set({ club: e.target.value })} /></label>
          <label className="lbl"><span>{t('colRegion')}</span>
            <input className="field" value={r.region} maxLength={100} onChange={e => set({ region: e.target.value })} /></label>
        </div>
        {has('name') && <span className="err-text">{t('nameNeeded')}</span>}

        <div className="subcard">
          <b>{t('rolesTitle')}</b>
          <p className="help">{t('rolesHelp')}</p>
          {[KYORUGI_ROLES, POOMSAE_ROLES].map((group, i) => (
            <div key={i} className="row">
              <span className="small muted rolegroup">{t(i === 0 ? 'kyorugi' : 'poomsae')}</span>
              {group.map(role => (
                <button key={role} type="button" className={`chipbtn rolechip${r.cannot.includes(role) ? '' : ' on'}`} onClick={() => toggleRole(role)}
                  aria-pressed={!r.cannot.includes(role)}>{role} {t(ROLE_KEY[role])}</button>
              ))}
            </div>
          ))}
        </div>

        {s.days.length > 1 && (
          <div className="subcard">
            <b>{t('daysTitle')}</b>
            <div className="row">
              {s.days.map((d, i) => (
                <label key={d.id} className="check"><input type="checkbox" checked={onDay(d.id)} onChange={() => toggleDay(d.id)} />
                  {t('dayN', { n: i + 1 })}{d.date && <span className="muted small">{d.date}</span>}</label>
              ))}
            </div>
            {r.days?.length === 0 && <span className="warn-text small">{t('noDaysWarn')}</span>}
          </div>
        )}

        <div className="subcard">
          <b>{t('awayTitle')}</b>
          <p className="help">{t('awayHelp')}</p>
          {r.away.map((a, i) => {
            const bad = !(a.from && a.to && a.from < a.to);
            return (
              <div key={i} className="row">
                {s.days.length > 1 && (
                  <select className="field narrow" value={a.dayId} onChange={e => set({ away: r.away.map((x, j) => (j === i ? { ...x, dayId: e.target.value } : x)) })}>
                    {s.days.map((d, k) => <option key={d.id} value={d.id}>{t('dayN', { n: k + 1 })}</option>)}
                  </select>
                )}
                <input className={`field narrow${bad ? ' badfield' : ''}`} type="time" value={a.from} onChange={e => set({ away: r.away.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })} />
                <span>〜</span>
                <input className={`field narrow${bad ? ' badfield' : ''}`} type="time" value={a.to} onChange={e => set({ away: r.away.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)) })} />
                <button className="btn sm ghost" onClick={() => set({ away: r.away.filter((_, j) => j !== i) })}>{t('remove')}</button>
              </div>
            );
          })}
          {r.away.length < 20 && (
            <div><button className="btn sm" onClick={() => set({ away: [...r.away, { dayId: s.days[0].id, from: '12:00', to: '13:00' }] })}>{t('addAway')}</button></div>
          )}
        </div>

        <label className="lbl"><span>{t('colNote')}</span>
          <input className="field" value={r.note} maxLength={500} onChange={e => set({ note: e.target.value })} /></label>

        {err && <div className="msg err">{err}</div>}
        <div className="row">
          {!isNew && <button className="btn ghost" disabled={busy} onClick={remove}>{t('removeReferee')}</button>}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn primary" disabled={!canSave} onClick={save}>{t('save')}</button>
        </div>
      </div>
    </div>
  );
}
