import { useEffect, useMemo, useState } from 'react';
import { clock, secondsOf, splitTeams, type Referee, type StateReply, type TeamPlan } from '@referee-flow/shared';
import { failText, newId, useLive, type Act } from '../src/api.ts';
import type { Lang, T } from '../src/i18n.ts';

/**
 * Court teams (コート固定): which referees work on which court, from the start and from later times
 * (a morning and an afternoon team, say). Edited here and saved as a whole.
 */
export function TeamsPage({ t, lang, reply, act, liveV, onDirty }: {
  t: T; lang: Lang; reply: StateReply; act: Act; liveV: number; onDirty: (d: boolean) => void;
}) {
  const s = reply.state;
  const live = useLive(liveV, reply.rev, reply.file);
  const en = lang === 'en';
  const refs = useMemo(() => new Map(s.referees.map(r => [r.id, r])), [s.referees]);
  const [plans, setPlans] = useState<TeamPlan[]>(s.teams);
  const [at, setAt] = useState(0);
  const [courtsN, setCourtsN] = useState(Math.max(1, s.teams[0]?.courts.length ?? 0));
  const [newFrom, setNewFrom] = useState('13:00');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(plans) !== JSON.stringify(s.teams);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => { if (!dirty) setPlans(s.teams); }, [s.teams]); // eslint-disable-line react-hooks/exhaustive-deps
  // The number of courts: Court Flow's, when it says.
  const feedCourts = live?.feed.ok ? live.feed.courts : 0;
  useEffect(() => { if (feedCourts && !s.teams.length) setCourtsN(feedCourts); }, [feedCourts, s.teams.length]);

  const plan = plans[Math.min(at, plans.length - 1)];
  const placed = new Set(plan?.courts.flat() ?? []);
  const unplaced = s.referees.filter(r => !placed.has(r.id) && (s.presence[r.id]?.presence ?? 'in') !== 'out');
  const name = (r: Referee) => (en ? r.nameEn || r.name : r.name || r.nameEn);

  const auto = () => {
    if (plan && plan.courts.flat().length && !confirm(t('teamsAutoConfirm'))) return;
    const here = s.referees.filter(r => (s.presence[r.id]?.presence ?? 'in') !== 'out');
    const courts = splitTeams(here, courtsN);
    if (!plan) { setPlans([{ id: newId(), from: 0, courts }]); setAt(0); return; }
    setPlans(ps => ps.map(p => (p.id === plan.id ? { ...p, courts } : p)));
  };
  const move = (id: string, to: number | null) => setPlans(ps => ps.map(p => {
    if (p.id !== plan.id) return p;
    const courts = p.courts.map(c => c.filter(x => x !== id));
    if (to !== null) { while (courts.length <= to) courts.push([]); courts[to] = [...courts[to], id]; }
    return { ...p, courts };
  }));
  const setCourts = (n: number) => {
    setCourtsN(n);
    if (plan) setPlans(ps => ps.map(p => (p.id === plan.id ? { ...p, courts: Array.from({ length: n }, (_, i) => p.courts[i] ?? []) } : p)));
  };
  const addPlan = () => {
    const from = secondsOf(newFrom);
    if (!Number.isFinite(from) || plans.some(p => p.from === from)) return;
    const base = plan?.courts ?? Array.from({ length: courtsN }, () => []);
    const next = [...plans, { id: newId(), from, courts: base.map(c => [...c]) }].sort((a, b) => a.from - b.from);
    setPlans(next);
    setAt(next.findIndex(p => p.from === from));
  };
  const removePlan = () => {
    if (!plan || plan.from === 0) return;
    setPlans(ps => ps.filter(p => p.id !== plan.id));
    setAt(0);
  };
  const save = async () => {
    setBusy(true); setErr('');
    try { await act({ t: 'teams', plans }); } catch (e) { setErr(failText(e, t)); } finally { setBusy(false); }
  };

  return (
    <div>
      <div className="toolbar">
        <h2>{t('navTeams')}</h2>
        <span className="spacer" />
        {dirty && <button className="btn sm" onClick={() => setPlans(s.teams)}>{t('discard')}</button>}
        <button className="btn primary sm" disabled={!dirty || busy} onClick={save}>{t('save')}</button>
      </div>
      <p className="help">{t('teamsHelp')}</p>
      {err && <div className="msg err">{err}</div>}
      <div className="row">
        <div className="seg">
          {plans.map((p, i) => <button key={p.id} className={i === at ? 'on' : ''} onClick={() => setAt(i)}>{p.from === 0 ? t('teamsFromStart') : t('teamsFrom', { t: clock(p.from) })}</button>)}
        </div>
        {plans.length > 0 && <>
          <input className="field narrow" type="time" value={newFrom} onChange={e => setNewFrom(e.target.value)} aria-label={t('teamsAddPlan')} />
          <button className="btn sm" onClick={addPlan}>{t('teamsAddPlan')}</button>
          {plan && plan.from !== 0 && <button className="btn sm" onClick={removePlan}>{t('teamsRemovePlan')}</button>}
        </>}
        <span className="spacer" />
        <label className="lbl inline"><span>{t('teamsCourts')}</span>
          <input className="field narrow" type="number" min={1} max={20} value={plan?.courts.length || courtsN} onChange={e => setCourts(Math.max(1, Math.min(20, +e.target.value || 1)))} />
        </label>
        <button className="btn sm" onClick={auto} disabled={!s.referees.length}>{t('teamsAuto')}</button>
      </div>
      {!plan && <p className="muted">{t('teamsNone')}</p>}
      {plan && (
        <div className="courts">
          {plan.courts.map((ids, c) => {
            const nats = new Map<string, number>();
            for (const id of ids) { const n = refs.get(id)?.nat; if (n) nats.set(n, (nats.get(n) ?? 0) + 1); }
            return (
              <section key={c} className="court">
                <h3>{t('courtN', { n: c + 1 })} <span className="muted small">{t('people', { n: ids.length })}</span></h3>
                <ul className="members">
                  {ids.map(id => {
                    const r = refs.get(id);
                    if (!r) return null;
                    return (
                      <li key={id}>
                        <b className="num">{r.no}</b> <span className="grow">{name(r)}</span>
                        {r.nat && <span className={`nat${(nats.get(r.nat) ?? 0) > 1 ? ' dup' : ''}`}>{r.nat}</span>}
                        <select className="field mini" value={c} onChange={e => move(id, e.target.value === '' ? null : +e.target.value)} aria-label={t('teamsMove')}>
                          {plan.courts.map((_, k) => <option key={k} value={k}>{t('courtN', { n: k + 1 })}</option>)}
                          <option value="">{t('teamsOut')}</option>
                        </select>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {unplaced.length > 0 && (
            <section className="court">
              <h3>{t('teamsUnplaced')} <span className="muted small">{t('people', { n: unplaced.length })}</span></h3>
              <ul className="members">
                {unplaced.map(r => (
                  <li key={r.id}>
                    <b className="num">{r.no}</b> <span className="grow">{name(r)}</span>{r.nat && <span className="nat">{r.nat}</span>}
                    <select className="field mini" value="" onChange={e => e.target.value !== '' && move(r.id, +e.target.value)} aria-label={t('teamsMove')}>
                      <option value="">—</option>
                      {plan.courts.map((_, k) => <option key={k} value={k}>{t('courtN', { n: k + 1 })}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
