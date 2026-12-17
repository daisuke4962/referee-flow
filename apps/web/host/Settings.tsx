import { useEffect, useState } from 'react';
import {
  checkDays, checkSettings, CONDITIONS, kindPreset, STAGES, STRENGTHS,
  type Day, type PanelRule, type Settings, type Stage, type StateReply, type Strength,
} from '@referee-flow/shared';
import { failText, type Act } from '../src/api.ts';
import type { Key, T } from '../src/i18n.ts';

interface Draft { settings: Settings; days: Day[] }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A row of buttons, one of which is chosen. */
export function Choice<V extends string | number>({ value, options, onChange, label }: {
  value: V; options: { v: V; label: string; disabled?: boolean }[]; onChange: (v: V) => void; label?: string;
}) {
  return (
    <div className="choice" role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={String(o.v)} type="button" role="radio" aria-checked={value === o.v} disabled={o.disabled}
          className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>{o.label}</button>
      ))}
    </div>
  );
}

const STAGE_KEY: Record<Stage, Key> = { all: 'stageAll', QF: 'stageQF', SF: 'stageSF', F: 'stageF' };

/** Kyorugi roles changed on a court or from a stage on: one row per rule, the lower rows counting first. */
function PanelRules({ t, s, set, bad }: { t: T; s: Settings; set: (p: Partial<Settings>) => void; bad: (i: number) => string | null }) {
  const rules = s.panelRules;
  const put = (i: number, p: Partial<PanelRule>) => set({ panelRules: rules.map((r, k) => (k === i ? { ...r, ...p } : r)) });
  const courts = Math.max(10, ...rules.map(r => (r.court ?? 0) + 1));
  return (
    <div className="rules">
      <b>{t('rulesTitle')}</b>
      {rules.map((r, i) => (
        <div key={i} className="row rule">
          <select className="field mini" value={r.court ?? ''} aria-label={t('bfCourt')} onChange={e => put(i, { court: e.target.value === '' ? null : +e.target.value })}>
            <option value="">{t('rulesAllCourts')}</option>
            {Array.from({ length: courts }, (_, c) => <option key={c} value={c}>{t('courtN', { n: c + 1 })}</option>)}
          </select>
          <select className="field mini" value={r.from} aria-label={t('bfRound')} onChange={e => put(i, { from: e.target.value as Stage })}>
            {STAGES.map(x => <option key={x} value={x}>{t(STAGE_KEY[x])}</option>)}
          </select>
          <span className="rolename">J</span>
          <select className="field mini" value={r.judges} aria-label="J" onChange={e => put(i, { judges: +e.target.value })}>
            {[1, 2, 3].map(v => <option key={v} value={v}>{t('people', { n: v })}</option>)}
          </select>
          <span className="rolename">TA</span>
          <select className="field mini" value={r.ta} aria-label="TA" onChange={e => put(i, { ta: +e.target.value })}>
            <option value={0}>{t('none')}</option><option value={1}>{t('people', { n: 1 })}</option>
          </select>
          <span className="rolename">RJ</span>
          <select className="field mini" value={r.rj} aria-label="RJ" onChange={e => put(i, { rj: +e.target.value })}>
            <option value={0}>{t('none')}</option><option value={1}>{t('people', { n: 1 })}</option>
          </select>
          <button type="button" className="btn sm" onClick={() => set({ panelRules: rules.filter((_, k) => k !== i) })}>{t('remove')}</button>
          {bad(i) && <span className="err-text small">{bad(i)}</span>}
        </div>
      ))}
      <div className="row">
        <button type="button" className="btn sm" disabled={rules.length >= 20}
          onClick={() => set({ panelRules: [...rules, { court: null, from: 'SF', judges: 3, ta: s.ta, rj: s.rj }] })}>{t('rulesAdd')}</button>
      </div>
      <p className="help">{t('rulesHelp')}</p>
    </div>
  );
}

const STRENGTH_KEY: Record<Strength, Key> = { must: 'strMust', soft: 'strSoft', off: 'strOff' };
const COND_KEY: Record<typeof CONDITIONS[number], Key> = {
  natAthlete: 'condNatAthlete', natPanel: 'condNatPanel', clubAthlete: 'condClubAthlete', regionAthlete: 'condRegionAthlete',
};
const COND_HELP: Record<typeof CONDITIONS[number], Key> = {
  natAthlete: 'condNatAthleteHelp', natPanel: 'condNatPanelHelp', clubAthlete: 'condClubAthleteHelp', regionAthlete: 'condRegionAthleteHelp',
};

/** The tournament's settings: what kind it is, how referees are placed, the roles and the conditions. */
export function SettingsPage({ t, reply, act, onDirty }: { t: T; reply: StateReply; act: Act; onDirty: (d: boolean) => void }) {
  const saved: Draft = { settings: reply.state.settings, days: reply.state.days };
  const [draft, setDraft] = useState<Draft>(saved);
  const [base, setBase] = useState(reply.rev);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = !same(draft, saved);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  // Changed elsewhere: follow it when nothing is being edited here; otherwise say so.
  useEffect(() => {
    if (reply.rev === base) return;
    if (!dirty) { setDraft(saved); setBase(reply.rev); }
  }, [reply.rev]);  // eslint-disable-line react-hooks/exhaustive-deps

  const s = draft.settings;
  const set = (p: Partial<Settings>) => { setMsg(null); setDraft(d => ({ ...d, settings: { ...d.settings, ...p } })); };
  const setDays = (days: Day[]) => { setMsg(null); setDraft(d => ({ ...d, days })); };
  const problems = [...checkSettings(s), ...checkDays(draft.days)];
  const has = (field: string) => problems.some(p => p.field === field || p.field.startsWith(field));

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const acts = [];
      if (!same(draft.settings, saved.settings)) acts.push({ t: 'settings' as const, settings: draft.settings });
      if (!same(draft.days, saved.days)) acts.push({ t: 'days' as const, days: draft.days });
      await act(...acts);
      setBase(reply.rev + acts.length);
      setMsg({ kind: 'ok', text: t('saved') });
    } catch (e) {
      setMsg({ kind: 'err', text: failText(e, t) });
    } finally {
      setBusy(false);
    }
  };

  const perBout = 1 + s.judges + s.ta + s.rj;
  const dayInUse = (id: string) => reply.state.referees.some(r => r.days?.includes(id) || r.away.some(a => a.dayId === id));
  const ahead = Array.from({ length: 5 }, (_, i) => i + 1);

  return (
    <div className="settings">
      <div className="savebar">
        <h2 className="grow">{t('navSettings')}</h2>
        {reply.rev !== base && dirty && <span className="warn-text small">{t('remoteChanged')}</span>}
        {msg && <span className={msg.kind === 'ok' ? 'ok-text' : 'err-text'}>{msg.text}</span>}
        <button className="btn" disabled={!dirty || busy} onClick={() => { setDraft(saved); setBase(reply.rev); setMsg(null); }}>{t('discard')}</button>
        <button className="btn primary" disabled={!dirty || busy || problems.length > 0} onClick={save}>{t('save')}</button>
      </div>

      <section className="section">
        <h3>{t('secTournament')}</h3>
        <div className="section-body">
          <div className="grid">
            <label className={`lbl${has('name') ? ' bad' : ''}`}><span>{t('tName')}</span>
              <input className="field" value={s.name} maxLength={100} onChange={e => set({ name: e.target.value })} /></label>
            <label className={`lbl${has('venue') ? ' bad' : ''}`}><span>{t('tVenue')}</span>
              <input className="field" value={s.venue} maxLength={100} onChange={e => set({ venue: e.target.value })} /></label>
          </div>
          <div className="days">
            {draft.days.map((d, i) => (
              <div key={d.id} className="row">
                <span className="daylabel">{t('dayN', { n: i + 1 })}</span>
                <input className={`field narrow${has(`day${i}`) ? ' badfield' : ''}`} type="date" value={d.date} aria-label={t('dayN', { n: i + 1 })}
                  onChange={e => setDays(draft.days.map(x => (x.id === d.id ? { ...x, date: e.target.value } : x)))} />
                {draft.days.length > 1 && (
                  <button className="btn sm ghost" disabled={dayInUse(d.id)} title={dayInUse(d.id) ? t('dayInUse') : ''}
                    onClick={() => setDays(draft.days.filter(x => x.id !== d.id))}>{t('remove')}</button>
                )}
              </div>
            ))}
            {problems.some(p => p.code === 'sameDate') && <span className="err-text">{t('sameDate')}</span>}
            {draft.days.length < 7 && (
              <div><button className="btn sm" onClick={() => {
                let n = draft.days.length + 1;
                while (draft.days.some(x => x.id === `d${n}`)) n++;
                setDays([...draft.days, { id: `d${n}`, date: '' }]);
              }}>{t('addDay')}</button></div>
            )}
          </div>
        </div>
      </section>

      <section className="section">
        <h3>{t('secKind')}</h3>
        <div className="section-body">
          <Choice value={s.kind} label={t('secKind')} onChange={k => set(kindPreset(k))}
            options={[{ v: 'official', label: t('kindOfficial') }, { v: 'open', label: t('kindOpen') }]} />
          <p className="help">{t(s.kind === 'official' ? 'kindOfficialHelp' : 'kindOpenHelp')}</p>
        </div>
      </section>

      <section className="section">
        <h3>{t('secMode')}</h3>
        <div className="section-body">
          <Choice value={s.mode} label={t('secMode')} onChange={mode => set({ mode })}
            options={[{ v: 'bout', label: t('modeBout') }, { v: 'court', label: t('modeCourt') }]} />
          <p className="help">{t(s.mode === 'bout' ? 'modeBoutHelp' : 'modeCourtHelp')}</p>
        </div>
      </section>

      <section className="section">
        <h3>{t('secEvents')}</h3>
        <div className="section-body">
          <div className="row">
            <label className="check"><input type="checkbox" checked={s.kyorugi} onChange={e => set({ kyorugi: e.target.checked })} /> {t('kyorugi')}</label>
            <label className="check"><input type="checkbox" checked={s.poomsae} onChange={e => set({ poomsae: e.target.checked })} /> {t('poomsae')}</label>
          </div>
          {has('events') && <span className="err-text">{t('noEvent')}</span>}

          {s.kyorugi && (
            <div className="subcard">
              <b>{t('kyorugiRoles')}</b>
              <div className="rolegrid">
                <span className="rolename">CR</span><span>{t('roleCR')}</span><span className="muted">{t('alwaysOne')}</span>
                <span className="rolename">J</span><span>{t('roleJ')}</span>
                <Choice value={s.judges} label={t('roleJ')} onChange={judges => set({ judges })} options={[1, 2, 3].map(v => ({ v, label: t('people', { n: v }) }))} />
                <span className="rolename">TA</span><span>{t('roleTA')}</span>
                <Choice value={s.ta} label={t('roleTA')} onChange={ta => set({ ta })} options={[{ v: 0, label: t('none') }, { v: 1, label: t('people', { n: 1 }) }]} />
                <span className="rolename">RJ</span><span>{t('roleRJ')}</span>
                <Choice value={s.rj} label={t('roleRJ')} onChange={rj => set({ rj })} options={[{ v: 0, label: t('none') }, { v: 1, label: t('people', { n: 1 }) }]} />
              </div>
              <p className="help">{t('perBout', { n: perBout })} {t('kyorugiRolesHelp')}</p>
              <PanelRules t={t} s={s} set={set} bad={i => {
                const p = problems.find(x => x.field === `panelRules${i}`);
                return p ? t(p.code === 'everything' ? 'rulesEverything' : 'rulesInvalid') : null;
              }} />
            </div>
          )}

          {s.poomsae && (
            <div className="subcard">
              <b>{t('poomsaePanel')}</b>
              <div className="rolegrid">
                <span className="rolename">{t('panelAll')}</span><span>{t('panelAllHelp')}</span>
                <Choice value={s.panel} label={t('panelAll')} onChange={panel => set({ panel })}
                  options={[3, 5, 7].map(v => ({ v, label: t('panelN', { n: v, j: v - 1 }) }))} />
                <span className="rolename">{t('standby')}</span><span>{t('standbyHelp')}</span>
                <Choice value={s.standby} label={t('standby')} onChange={standby => set({ standby })}
                  options={[0, 1, 2].map(v => ({ v, label: v ? t('people', { n: v }) : t('none') }))} />
                <span className="rolename">{t('poomsaeBy')}</span><span />
                <Choice value={s.poomsaeBy} label={t('poomsaeBy')} onChange={poomsaeBy => set({ poomsaeBy })}
                  options={[{ v: 'category', label: t('byCategory') }, { v: 'court', label: t('byCourt') }]} />
              </div>
              <p className="help">{t(s.poomsaeBy === 'category' ? 'byCategoryHelp' : 'byCourtHelp')}</p>
            </div>
          )}
        </div>
      </section>

      <section className="section">
        <h3>{t('secConds')}</h3>
        <div className="section-body">
          <p className="help">{t('condsHelp')}</p>
          <table className="table conds">
            <tbody>
              {CONDITIONS.map(c => (
                <tr key={c}>
                  <td><b>{t(COND_KEY[c])}</b><div className="muted small">{t(COND_HELP[c])}</div></td>
                  <td className="nw">
                    <Choice value={s.conds[c]} label={t(COND_KEY[c])} onChange={v => set({ conds: { ...s.conds, [c]: v } })}
                      options={STRENGTHS.map(v => ({ v, label: t(STRENGTH_KEY[v]) }))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="help">{t('condsAlways')}</p>
        </div>
      </section>

      <section className="section">
        <h3>{t('secAhead')}</h3>
        <div className="section-body">
          <div className="rolegrid">
            <span className="rolename">{t('ahead')}</span><span>{t('aheadHelp')}</span>
            <Choice value={s.ahead} label={t('ahead')} onChange={a => set({ ahead: a, confirmAt: Math.min(s.confirmAt, a) })}
              options={ahead.map(v => ({ v, label: t('boutsN', { n: v }) }))} />
            <span className="rolename">{t('confirmAt')}</span><span>{t('confirmAtHelp')}</span>
            <Choice value={s.confirmAt} label={t('confirmAt')} onChange={confirmAt => set({ confirmAt })}
              options={ahead.map(v => ({ v, label: t('boutsN', { n: v }), disabled: v > s.ahead }))} />
            <span className="rolename">{t('moveMin')}</span><span>{t('moveMinHelp')}</span>
            <label className="row nowrap">
              <input className={`field tiny${has('moveMin') ? ' badfield' : ''}`} type="number" min={0} max={30} value={s.moveMin}
                onChange={e => set({ moveMin: e.target.value === '' ? NaN : Math.round(Number(e.target.value)) })} />
              <span>{t('minutes')}</span>
            </label>
          </div>
        </div>
      </section>

      <section className="section">
        <h3>{t('secShow')}</h3>
        <div className="section-body">
          <Choice value={s.showNames ? 1 : 0} label={t('secShow')} onChange={v => set({ showNames: v === 1 })}
            options={[{ v: 0, label: t('showNumbers') }, { v: 1, label: t('showNumbersNames') }]} />
          <p className="help">{t('showHelp')}</p>
        </div>
      </section>
    </div>
  );
}
