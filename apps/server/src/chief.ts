// A court chief's device (court-fixed mode) changes only its own court: who is in each role of the
// bouts there, confirming a proposal by hand, and moving a bout sheet's court on. Everything else
// (the roster, the teams, attendance, the settings) stays with the chair.
import type { Action, DayPlan, ErrorCode, State } from '@referee-flow/shared';

export function chiefRefusal(s: State, plan: DayPlan | null, court: number, a: Action): ErrorCode | null {
  if (s.settings.mode !== 'court') return 'chiefOff';
  if (!Number.isInteger(court) || court < 0) return 'badRequest';
  const planned = (bout: string) => !!plan?.courts[court]?.some(v => v.bout.id === bout);
  switch (a?.t) {
    case 'slot': {
      const c = s.confirmed[a.bout];
      // An ended bout's record is the chair's to correct.
      return (c ? c.court === court && c.done === null : planned(a.bout)) ? null : 'otherCourt';
    }
    case 'confirmed':
      return a.info?.court === court && planned(a.bout) ? null : 'otherCourt';
    case 'sheetNext':
      return s.sheet?.bouts.find(b => b.id === a.bout)?.court === court ? null : 'otherCourt';
    default:
      return 'forbidden';
  }
}
