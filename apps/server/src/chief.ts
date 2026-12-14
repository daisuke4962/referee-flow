// A court chief's device (court-fixed mode) changes only its own court: who is in each role of the
// bouts there, confirming a proposal by hand, and moving a bout sheet's court on. Everything else
// (the roster, the teams, attendance, the settings) stays with the chair.
import { bookings, CHIEF_RIGHTS, involved, overlaps, type Action, type ChiefRight, type ChiefSession, type DayPlan, type ErrorCode, type LiveReply, type State, type StateReply } from '@referee-flow/shared';

export function chiefRefusal(s: State, plan: DayPlan | null, court: number, a: Action, rights: readonly ChiefRight[] = CHIEF_RIGHTS): ErrorCode | null {
  if (s.settings.mode !== 'court') return 'chiefOff';
  if (!Number.isInteger(court) || court < 0) return 'badRequest';
  if (!rights.some(r => r === a?.t)) return 'forbidden';
  const planned = (bout: string) => !!plan?.courts[court]?.some(v => v.bout.id === bout);
  switch (a?.t) {
    case 'slot': {
      const c = s.confirmed[a.bout];
      // An ended bout's record is the chair's to correct.
      return planned(a.bout) && (!c || (c.court === court && c.done === null)) ? null : 'otherCourt';
    }
    case 'confirmed':
      return a.info?.court === court && planned(a.bout) ? null : 'otherCourt';
    case 'sheetNext':
      return s.link.kind === 'sheet' && plan?.courts[court]?.[0]?.bout.id === a.bout &&
        s.sheet?.bouts.find(b => b.id === a.bout)?.court === court ? null : 'otherCourt';
    default:
      return 'forbidden';
  }
}

/** The chief uses the same assignment components as the chair, without the full
 * tournament history, import data, private notes, or the chair's connection URL. */
export function chiefState(r: StateReply, chief: ChiefSession, plan: DayPlan | null): StateReply {
  const s = r.state;
  const teams = s.teams.map(p => ({ ...p, courts: p.courts.map((ids, i) => i === chief.court ? ids : []) }));
  const assigned = new Set(teams.flatMap(p => p.courts[chief.court] ?? []));
  for (const v of plan?.courts[chief.court] ?? []) for (const ref of Object.values(v.panel)) if (ref) assigned.add(ref);
  const edit = chief.rights.includes('slot');
  return { ...r, chief, state: {
    ...s, sheet: null, link: s.link.kind === 'sheet' ? s.link : { kind: 'courtflow', url: '' }, pins: {},
    referees: s.referees.filter(x => edit || assigned.has(x.id)).map(x => ({
      ...x, note: '', rank: '', ...(!edit ? { club: '', region: '', days: null, away: [], cannot: [] } : {}),
    })),
    teams, presence: edit ? s.presence : {},
    confirmed: Object.fromEntries(Object.entries(s.confirmed).filter(([, x]) => x.court === chief.court && x.done === null)),
  } };
}

export function chiefLive(s: State, r: LiveReply, who: ChiefSession): LiveReply {
  const court = who.court;
  const items = r.feed.items.filter(b => b.court === court);
  const ids = new Set(items.flatMap(involved));
  const competitors = Object.fromEntries(Object.entries(r.feed.competitors).filter(([id]) => ids.has(id)));
  // Retain cross-court collision warnings without exposing the other courts' panels.
  const busy: Record<string, string[]> = {};
  const edit = who.rights.includes('slot');
  if (edit) {
    const taken = bookings(s, r.feed);
    for (const v of r.plan?.courts[court] ?? []) {
      busy[v.bout.id] = [...taken].filter(([, entries]) => entries.some(x =>
        overlaps(x, v.bout, s.settings.moveMin * 60))).map(([id]) => id);
    }
  }
  return { ...r, busy, feed: { ...r.feed, file: '', items, competitors, ended: null },
    plan: r.plan && { ...r.plan, courts: r.plan.courts.map((list, i) => i === court ? list : []),
      load: edit ? r.plan.load : {}, toConfirm: [] } };
}
