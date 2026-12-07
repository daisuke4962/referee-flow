// A tournament's settings: what kind it is, how referees are placed, which roles each bout or
// performance needs, which clashes to avoid and how strictly, and how far ahead to plan.

/** How strictly a condition is kept: always, when possible, or not looked at. */
export type Strength = 'must' | 'soft' | 'off';
export const STRENGTHS: readonly Strength[] = ['must', 'soft', 'off'];

/**
 * official: per-bout placement, nationality kept apart, numbers only on screens.
 * open: court-fixed teams, nothing avoided, numbers and names. Either is only a starting point.
 */
export type Kind = 'official' | 'open';
/** bout: the chair places referees for every bout, on any court. court: each court has its team. */
export type Mode = 'bout' | 'court';

/** The conditions, each with its strength. */
export interface Conditions {
  /** A referee does not share a nationality with either competitor. */
  natAthlete: Strength;
  /** Referees in the same panel do not share a nationality. */
  natPanel: Strength;
  /** A referee is not from a competitor's club. */
  clubAthlete: Strength;
  /** A referee is not from a competitor's region. */
  regionAthlete: Strength;
}
export const CONDITIONS = ['natAthlete', 'natPanel', 'clubAthlete', 'regionAthlete'] as const satisfies readonly (keyof Conditions)[];

export interface Settings {
  name: string;
  venue: string;
  kind: Kind;
  mode: Mode;
  /** Which events the referees are placed for. */
  kyorugi: boolean;
  poomsae: boolean;
  /** Kyorugi: CR is always one; judges 1–3; TA (paper record) and RJ (video review) 0 or 1. */
  judges: number;
  ta: number;
  rj: number;
  /** Poomsae: the panel in all (the referee and the judges): 3, 5 or 7. Standby judges 0–2. */
  panel: number;
  standby: number;
  /** Poomsae panels change per category, or stay on their court. */
  poomsaeBy: 'category' | 'court';
  conds: Conditions;
  /** Bouts planned ahead on each court (1–5), and from how many ahead they are confirmed and shown. */
  ahead: number;
  confirmAt: number;
  /** Minutes a referee needs to go from one court to another. */
  moveMin: number;
  /** Monitor and phones: numbers only, or numbers and names. */
  showNames: boolean;
}

export const OFFICIAL_CONDS: Conditions = { natAthlete: 'must', natPanel: 'must', clubAthlete: 'off', regionAthlete: 'off' };
export const OPEN_CONDS: Conditions = { natAthlete: 'off', natPanel: 'off', clubAthlete: 'off', regionAthlete: 'off' };

export const DEFAULT_SETTINGS: Settings = {
  name: '', venue: '',
  kind: 'official', mode: 'bout',
  kyorugi: true, poomsae: false,
  judges: 3, ta: 1, rj: 1,
  panel: 5, standby: 1, poomsaeBy: 'category',
  conds: OFFICIAL_CONDS,
  ahead: 5, confirmAt: 3,
  moveMin: 2,
  showNames: false,
};

/** What choosing a kind sets; the rest of the settings stay as they are. */
export function kindPreset(kind: Kind): Partial<Settings> {
  return kind === 'official'
    ? { kind, mode: 'bout', conds: OFFICIAL_CONDS, poomsaeBy: 'category', showNames: false }
    : { kind, mode: 'court', conds: OPEN_CONDS, poomsaeBy: 'court', showNames: true };
}

/** A tournament day. Referees say which days they are there. */
export interface Day { id: string; date: string }

export const defaultDay = (): Day => ({ id: 'd1', date: '' });

/** One thing wrong with settings or days, as a message key and the field. */
export interface Problem { field: string; code: string }

const isInt = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

export function checkSettings(s: Settings): Problem[] {
  const out: Problem[] = [];
  const p = (field: string, code: string) => out.push({ field, code });
  if (typeof s.name !== 'string' || s.name.length > 100) p('name', 'tooLong');
  if (typeof s.venue !== 'string' || s.venue.length > 100) p('venue', 'tooLong');
  if (s.kind !== 'official' && s.kind !== 'open') p('kind', 'invalid');
  if (s.mode !== 'bout' && s.mode !== 'court') p('mode', 'invalid');
  if (typeof s.kyorugi !== 'boolean' || typeof s.poomsae !== 'boolean') p('events', 'invalid');
  else if (!s.kyorugi && !s.poomsae) p('events', 'noEvent');
  if (!isInt(s.judges, 1, 3)) p('judges', 'invalid');
  if (!isInt(s.ta, 0, 1)) p('ta', 'invalid');
  if (!isInt(s.rj, 0, 1)) p('rj', 'invalid');
  if (![3, 5, 7].includes(s.panel)) p('panel', 'invalid');
  if (!isInt(s.standby, 0, 2)) p('standby', 'invalid');
  if (s.poomsaeBy !== 'category' && s.poomsaeBy !== 'court') p('poomsaeBy', 'invalid');
  if (!s.conds || typeof s.conds !== 'object') p('conds', 'invalid');
  else for (const c of CONDITIONS) if (!STRENGTHS.includes(s.conds[c])) p(c, 'invalid');
  if (!isInt(s.ahead, 1, 5)) p('ahead', 'invalid');
  if (!isInt(s.confirmAt, 1, 5)) p('confirmAt', 'invalid');
  else if (isInt(s.ahead, 1, 5) && s.confirmAt > s.ahead) p('confirmAt', 'overAhead');
  if (!isInt(s.moveMin, 0, 30)) p('moveMin', 'invalid');
  if (typeof s.showNames !== 'boolean') p('showNames', 'invalid');
  return out;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function checkDays(days: Day[]): Problem[] {
  const out: Problem[] = [];
  if (!Array.isArray(days) || days.length < 1 || days.length > 7) return [{ field: 'days', code: 'count' }];
  const ids = new Set<string>();
  const dates = new Set<string>();
  days.forEach((d, i) => {
    if (!d || typeof d.id !== 'string' || !d.id || ids.has(d.id)) out.push({ field: `day${i}`, code: 'invalid' });
    else ids.add(d.id);
    if (typeof d.date !== 'string' || (d.date && !DATE.test(d.date))) out.push({ field: `day${i}`, code: 'date' });
    else if (d.date) {
      if (dates.has(d.date)) out.push({ field: `day${i}`, code: 'sameDate' });
      dates.add(d.date);
    }
  });
  return out;
}
