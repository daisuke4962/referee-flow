import { useMemo, useState } from 'react';
import {
  clock, HAND, secondsOf, slotsFor, standbySlot, teamsAt,
  type Action, type Confirmed, type Referee, type Slot, type StateReply,
} from '@referee-flow/shared';
import { failText, newId, useLive, type Act } from '../src/api.ts';
import type { Lang, T } from '../src/i18n.ts';

const nowSec = () => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };
const hhmm = (sec: number) => clock(sec);

/**
 * The day's record of bouts: who was in each. A bout run by hand (on paper, while the app could not
 * confirm it) is written in here afterwards, so it counts; an ended bout's panel can be corrected.
 */
export function LogPage({ t, lang, reply, act, liveV }: { t: T; lang: Lang; reply: StateReply; act: Act; liveV: number }) {
  const s = reply.state;
  const live = useLive(liveV, reply.rev, reply.file);
  const en = lang === 'en';
  const refs = useMemo(() => new Map(s.referees.map(r => [r.id, r])), [s.referees]);
  const days = Math.max(1, s.days.length);
  const [dayN, setDayN] = useState<number | null>(null);
  const day = dayN ?? live?.feed.day?.n ?? 1;
  const [court, setCourt] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ id: string | null } | null>(null);
  const [err, setErr] = useState('');

  const all = Object.entries(s.confirmed).filter(([, c]) => c.dayN === day);
  const courtsN = Math.max(live?.feed.courts ?? 0, s.teams[0]?.courts.length ?? 0, ...all.map(([, c]) => c.court + 1), 1);
  const rows = all.filter(([, c]) => court === null || c.court === court).sort(([, a], [, b]) => a.start - b.start || a.court - b.court);
  const handN = all.filter(([id]) => id.startsWith(HAND)).length;

  const remove = async (id: string, c: Confirmed) => {
    if (!confirm(t('logRemoveAsk', { b: c.label }))) return;
    setErr('');
    try { await act({ t: 'unrecorded', bout: id }); } catch (e) { setErr(failText(e, t)); }
  };

  return (
    <div>
      <div className="toolbar">
        <h2>{t('navLog')}</h2>
        <span className="spacer" />
        <button className="btn primary sm" disabled={!s.referees.length} onClick={() => setEdit({ id: null })}>{t('logAdd')}</button>
      </div>
      <p className="help">{t('logHelp')}</p>
      {err && <div className="msg err">{err}</div>}
      <div className="row">
        {days > 1 && (
          <div className="seg">
            {Array.from({ length: days }, (_, i) => <button key={i} className={day === i + 1 ? 'on' : ''} onClick={() => setDayN(i + 1)}>{t('dayN', { n: i + 1 })}</button>)}
          </div>
        )}
        <div className="seg">
          <button className={court === null ? 'on' : ''} onClick={() => setCourt(null)}>{t('all')}</button>
          {Array.from({ length: courtsN }, (_, c) => <button key={c} className={court === c ? 'on' : ''} onClick={() => setCourt(c)}>{t('courtN', { n: c + 1 })}</button>)}
        </div>
        <span className="muted small">{t('logCount', { n: all.length, h: handN })}</span>
      </div>
      {rows.length === 0 ? <p className="muted">{t('logNone')}</p> : (
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr><th className="num">{t('logTime')}</th><th>{t('bfCourt')}</th><th>{t('bfNo')}</th><th>{t('bfCat')}</th><th>{t('logState')}</th><th>{t('logPanel')}</th><th /></tr>
            </thead>
            <tbody>
              {rows.map(([id, c]) => {
                const hand = id.startsWith(HAND);
                return (
                  <tr key={id}>
                    <td className="num">{hhmm(c.done ?? c.start)}</td>
                    <td className="nw">{t('courtN', { n: c.court + 1 })}</td>
                    <td className="nw"><b>{c.label}</b></td>
                    <td className="small">{c.catName} <span className="muted">{c.round !== 'P' ? c.round : ''}</span></td>
                    <td>
                      <span className={`tag ${c.done === null ? 'st-locked' : 'idle'}`}>{t(c.done === null ? 'stConfirmed' : 'logEnded')}</span>
                      {hand && <span className="tag warnish">{t('logHand')}</span>}
                    </td>
                    <td className="small">
                      {Object.entries(c.panel).map(([slot, r]) => (
                        <span key={slot} className={`pslot${standbySlot(slot) ? ' muted' : ''}`}>{slot} <b className="num">{r ? refs.get(r)?.no ?? '?' : '—'}</b></span>
                      ))}
                    </td>
                    <td className="nw">
                      {c.done !== null && <button className="btn sm" onClick={() => setEdit({ id })}>{t('logEdit')}</button>}
                      {hand && <button className="btn sm" onClick={() => remove(id, c)}>{t('logRemove')}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {edit && <RecordDialog t={t} en={en} reply={reply} refs={refs} id={edit.id} dayN={day} courtsN={courtsN} defCourt={court ?? 0} act={act} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** Writing in a bout run by hand, or correcting an ended bout's panel: referees by roster number. */
function RecordDialog({ t, en, reply, refs, id, dayN, courtsN, defCourt, act, onClose }: {
  t: T; en: boolean; reply: StateReply; refs: Map<string, Referee>; id: string | null; dayN: number; courtsN: number; defCourt: number;
  act: Act; onClose: () => void;
}) {
  const s = reply.state;
  const old = id ? s.confirmed[id] : null;
  const both = s.settings.kyorugi && s.settings.poomsae;
  const [court, setCourt] = useState(old?.court ?? defCourt);
  const [label, setLabel] = useState(old?.label ?? `${defCourt + 1}-`);
  const [event, setEvent] = useState<'K' | 'P'>(old?.event ?? (s.settings.kyorugi ? 'K' : 'P'));
  const [time, setTime] = useState(hhmm(old?.done ?? nowSec()));
  const slots: Slot[] = old ? Object.keys(old.panel) : slotsFor(s.settings, event, { court, round: '' });
  const byNo = useMemo(() => new Map(s.referees.map(r => [String(r.no), r])), [s.referees]);
  const [nos, setNos] = useState<Record<Slot, string>>(() => Object.fromEntries(
    Object.entries(old?.panel ?? {}).map(([k, r]) => [k, r ? String(refs.get(r)?.no ?? '') : '']),
  ));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // In court-fixed mode, the court's team at that time, as a hint.
  const at = secondsOf(time);
  const team = s.settings.mode === 'court' && Number.isFinite(at) ? teamsAt(s.teams, at)?.courts[court] ?? [] : [];

  const refFor = (slot: Slot) => { const v = (nos[slot] ?? '').normalize('NFKC').trim(); return v ? byNo.get(v) ?? null : undefined; };
  const panel: Record<Slot, string | null> = Object.fromEntries(slots.map(k => [k, refFor(k)?.id ?? null]));
  const unknown = slots.filter(k => refFor(k) === null);
  const ids = Object.values(panel).filter(Boolean);
  const twice = ids.length !== new Set(ids).size;
  const problem = unknown.length ? t('logUnknownNo', { s: unknown.join(', ') })
    : twice ? t('logTwice')
    : !ids.length ? t('logNobody')
    : !old && !label.trim() ? t('logNoLabel')
    : !Number.isFinite(at) ? t('logNoTime') : '';

  const save = async () => {
    if (problem) return;
    setBusy(true); setErr('');
    try {
      if (!old) {
        const info: Confirmed = { court, label: label.trim(), catName: '', round: '', event, start: at, end: at, dayN, panel, at: nowSec(), done: at, changed: [] };
        await act({ t: 'recorded', bout: `${HAND}${newId()}`, info });
      } else {
        // Changed slots are emptied first, then filled, so two referees can trade places.
        const changed = slots.filter(k => (old.panel[k] ?? null) !== panel[k]);
        const acts: Action[] = [
          ...changed.filter(k => old.panel[k]).map(k => ({ t: 'slot', bout: id!, slot: k, ref: null }) as Action),
          ...changed.filter(k => panel[k]).map(k => ({ t: 'slot', bout: id!, slot: k, ref: panel[k] }) as Action),
        ];
        if (acts.length) await act(...acts);
      }
      onClose();
    } catch (e) { setErr(failText(e, t)); } finally { setBusy(false); }
  };

  const name = (r: Referee) => (en ? r.nameEn || r.name : r.name || r.nameEn);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={old ? t('logEditTitle', { b: old.label }) : t('logAddTitle')}>
        <h2>{old ? t('logEditTitle', { b: old.label }) : t('logAddTitle')}</h2>
        <p className="help">{t(old ? 'logEditHelp' : 'logAddHelp')}</p>
        {!old && (
          <div className="row">
            <label className="lbl"><span>{t('bfCourt')}</span>
              <select className="field narrow" value={court} onChange={e => { const c = +e.target.value; setCourt(c); if (/^\d*-?$/.test(label)) setLabel(`${c + 1}-`); }}>
                {Array.from({ length: Math.max(courtsN, court + 1) }, (_, c) => <option key={c} value={c}>{t('courtN', { n: c + 1 })}</option>)}
              </select>
            </label>
            <label className="lbl"><span>{t('bfNo')}</span>
              <input className="field narrow" value={label} onChange={e => setLabel(e.target.value)} autoFocus />
            </label>
            <label className="lbl"><span>{t('logTime')}</span>
              <input className="field narrow" type="time" value={time} onChange={e => setTime(e.target.value)} />
            </label>
            {both && (
              <label className="lbl"><span>{t('bfEvent')}</span>
                <select className="field narrow" value={event} onChange={e => setEvent(e.target.value as 'K' | 'P')}>
                  <option value="K">{t('kyorugi')}</option><option value="P">{t('poomsae')}</option>
                </select>
              </label>
            )}
          </div>
        )}
        {team.length > 0 && <p className="muted small">{t('logTeamHint', { list: team.map(x => refs.get(x)?.no).filter(Boolean).join(', ') })}</p>}
        <div className="recslots">
          {slots.map(k => {
            const r = refFor(k);
            return (
              <label key={k} className={`lbl inline${r === null ? ' bad' : ''}`}>
                <span className="sname">{k}</span>
                <input className="field mini num" inputMode="numeric" value={nos[k] ?? ''} onChange={e => setNos(n => ({ ...n, [k]: e.target.value }))} aria-label={k} />
                <span className="small grow">{r ? <>{name(r)}{r.nat && <span className="nat">{r.nat}</span>}</> : r === null ? <span className="err-text">{t('logNoSuch')}</span> : ''}</span>
              </label>
            );
          })}
        </div>
        {(err || problem) && <div className={`msg ${err ? 'err' : 'info'}`}>{err || problem}</div>}
        <div className="row end">
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn primary" disabled={!!problem || busy} onClick={save}>{t(old ? 'save' : 'logAddDo')}</button>
        </div>
      </div>
    </div>
  );
}
