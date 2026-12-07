// A tournament is the sum of its record: every change the chair makes is one action, written as one
// line, and the state is what you get by applying them in order. The server replays the record at
// start, so a crash or a restart comes back to exactly where it stopped. (The same design as Court Flow.)
//
//  - `check` decides whether an action may be applied, before anything is written. A refused action
//    never reaches the record.
//  - `apply` never fails on an action `check` accepted, and never reads the clock or chance. Ids are
//    made before the action and travel inside it.
//  - Replaying skips an action that no longer checks rather than stopping.
import { checkDays, checkSettings, DEFAULT_SETTINGS, defaultDay, type Day, type Problem, type Settings } from './settings.ts';
import { checkReferee, MAX_REFEREES, type Referee } from './referees.ts';

/** The record's format. A record from a newer app says so on opening. */
export const SCHEMA = 1;

export type Action =
  | { t: 'settings'; settings: Settings }
  | { t: 'days'; days: Day[] }
  /** Referees added from a sheet or another tournament's roster. */
  | { t: 'refereesAdded'; source: string; referees: Referee[] }
  /** One referee added or changed. */
  | { t: 'referee'; referee: Referee }
  | { t: 'refereeRemoved'; id: string }
  /** New numbers for some or all referees: id -> number. */
  | { t: 'renumbered'; numbers: Record<string, number> };

export interface State {
  settings: Settings;
  days: Day[];
  /** In roster-number order. */
  referees: Referee[];
}

export const initialState = (): State => ({ settings: DEFAULT_SETTINGS, days: [defaultDay()], referees: [] });

export interface Refusal { code: 'invalid' | 'unknown'; detail?: string[] }

const bad = (problems: Problem[], prefix = ''): Refusal | null =>
  problems.length ? { code: 'invalid', detail: problems.map(p => `${prefix}${p.field}:${p.code}`) } : null;

/** Numbers taken by more than one referee. */
function clashes(refs: Referee[]): number[] {
  const seen = new Set<number>(), twice = new Set<number>();
  for (const r of refs) { if (seen.has(r.no)) twice.add(r.no); seen.add(r.no); }
  return [...twice];
}

export function check(s: State, a: Action): Refusal | null {
  if (!a || typeof a !== 'object') return { code: 'unknown' };
  switch (a.t) {
    case 'settings':
      if (!a.settings || typeof a.settings !== 'object') return { code: 'invalid' };
      return bad(checkSettings({ ...DEFAULT_SETTINGS, ...a.settings }));
    case 'days': {
      const p = bad(checkDays(a.days));
      if (p) return p;
      // A day referees are marked as there (or away) cannot go while they are.
      const ids = new Set(a.days.map(d => d.id));
      const used = s.referees.some(r => r.days?.some(d => !ids.has(d)) || r.away.some(x => !ids.has(x.dayId)));
      return used ? { code: 'invalid', detail: ['days:inUse'] } : null;
    }
    case 'refereesAdded': {
      if (!Array.isArray(a.referees) || !a.referees.length) return { code: 'invalid', detail: ['referees:empty'] };
      if (typeof a.source !== 'string' || a.source.length > 200) return { code: 'invalid', detail: ['source:invalid'] };
      if (s.referees.length + a.referees.length > MAX_REFEREES) return { code: 'invalid', detail: ['referees:tooMany'] };
      const ids = new Set(s.referees.map(r => r.id));
      for (const r of a.referees) {
        const p = bad(checkReferee(r, s.days), `${r?.no}:`);
        if (p) return p;
        if (ids.has(r.id)) return { code: 'invalid', detail: ['id:taken'] };
        ids.add(r.id);
      }
      const nos = clashes([...s.referees, ...a.referees]);
      return nos.length ? { code: 'invalid', detail: nos.map(n => `no:taken:${n}`) } : null;
    }
    case 'referee': {
      const p = bad(checkReferee(a.referee, s.days));
      if (p) return p;
      const isNew = !s.referees.some(r => r.id === a.referee.id);
      if (isNew && s.referees.length >= MAX_REFEREES) return { code: 'invalid', detail: ['referees:tooMany'] };
      if (s.referees.some(r => r.id !== a.referee.id && r.no === a.referee.no)) return { code: 'invalid', detail: [`no:taken:${a.referee.no}`] };
      return null;
    }
    case 'refereeRemoved':
      return s.referees.some(r => r.id === a.id) ? null : { code: 'invalid', detail: ['id:missing'] };
    case 'renumbered': {
      if (!a.numbers || typeof a.numbers !== 'object') return { code: 'invalid' };
      const entries = Object.entries(a.numbers);
      if (!entries.length) return { code: 'invalid', detail: ['numbers:empty'] };
      const ids = new Set(s.referees.map(r => r.id));
      for (const [id, no] of entries) {
        if (!ids.has(id)) return { code: 'invalid', detail: ['id:missing'] };
        if (!Number.isInteger(no) || no < 1 || no > 9999) return { code: 'invalid', detail: ['no:invalid'] };
      }
      const nos = clashes(s.referees.map(r => (a.numbers[r.id] !== undefined ? { ...r, no: a.numbers[r.id] } : r)));
      return nos.length ? { code: 'invalid', detail: nos.map(n => `no:taken:${n}`) } : null;
    }
    default:
      return { code: 'unknown' };
  }
}

const byNo = (refs: Referee[]) => [...refs].sort((a, b) => a.no - b.no);

export function apply(s: State, a: Action): State {
  switch (a.t) {
    case 'settings': return { ...s, settings: { ...DEFAULT_SETTINGS, ...a.settings } };
    case 'days': return { ...s, days: a.days };
    case 'refereesAdded': return { ...s, referees: byNo([...s.referees, ...a.referees]) };
    case 'referee': {
      const i = s.referees.findIndex(r => r.id === a.referee.id);
      const refs = i < 0 ? [...s.referees, a.referee] : s.referees.map((r, j) => (j === i ? a.referee : r));
      return { ...s, referees: byNo(refs) };
    }
    case 'refereeRemoved': return { ...s, referees: s.referees.filter(r => r.id !== a.id) };
    case 'renumbered':
      return { ...s, referees: byNo(s.referees.map(r => (a.numbers[r.id] !== undefined ? { ...r, no: a.numbers[r.id] } : r))) };
  }
}

/** Replays a record. Returns the state and how many actions were skipped because they no longer check. */
export function replay(actions: Action[]): { state: State; skipped: number } {
  let state = initialState();
  let skipped = 0;
  for (const a of actions) {
    if (check(state, a)) { skipped++; continue; }
    state = apply(state, a);
  }
  return { state, skipped };
}
