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
import { incomplete, PRESENCES, SLOT, standbySlot, type Confirmed, type Panel, type Presence, type Slot, type TeamPlan } from './panel.ts';
import type { Competitor, DayBout } from './feed.ts';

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
  | { t: 'renumbered'; numbers: Record<string, number> }
  // ---------- the day ----------
  /** Where the bouts come from: Court Flow at an address, or a bout sheet. */
  | { t: 'link'; link: Link }
  /** A bout's panel confirmed (by the app, when the bout comes close enough). */
  | { t: 'confirmed'; bout: string; info: Confirmed }
  /**
   * The chair puts a referee in a slot (null: leaves it empty). On a confirmed bout it changes the panel;
   * on one not yet confirmed it holds (pins) the choice. With unpin it gives an unconfirmed slot back to the app.
   */
  | { t: 'slot'; bout: string; slot: Slot; ref: string | null; unpin?: boolean; swapWith?: Slot }
  /** Confirmed bouts that have ended (at: seconds from midnight), or that left their court (released). */
  | { t: 'done'; bouts: string[]; at: number }
  | { t: 'released'; bouts: string[] }
  | { t: 'presence'; ref: string; presence: Presence; at: number }
  | { t: 'teams'; plans: TeamPlan[] }
  /** A bout sheet, when there is no Court Flow: it replaces the one before. */
  | { t: 'sheetBouts'; source: string; bouts: DayBout[]; competitors: Record<string, Competitor> }
  /** The bout on now on a court (by the sheet) has ended: the next one comes up. */
  | { t: 'sheetNext'; bout: string; at: number }
  /**
   * A bout run by hand (on paper, while the app could not confirm it) written in afterwards, so it counts.
   * Its id starts with "hand|"; it is ended from the start (info.done is set).
   */
  | { t: 'recorded'; bout: string; info: Confirmed }
  /** A bout written in by hand taken out again (entered by mistake). */
  | { t: 'unrecorded'; bout: string };

/** Bouts written in by hand afterwards. */
export const HAND = 'hand|';

export type Link = { kind: 'courtflow'; url: string } | { kind: 'sheet' };
export const DEFAULT_LINK: Link = { kind: 'courtflow', url: 'http://localhost:8790' };

export interface SheetDay { source: string; bouts: DayBout[]; competitors: Record<string, Competitor>; done: string[] }

export interface State {
  settings: Settings;
  days: Day[];
  /** In roster-number order. */
  referees: Referee[];
  link: Link;
  /** Bout id -> its confirmed panel. */
  confirmed: Record<string, Confirmed>;
  /** Bout id -> slots the chair chose before the bout was confirmed. */
  pins: Record<string, Panel>;
  /** Referee id -> where they are; missing: here (in). */
  presence: Record<string, { presence: Presence; at: number }>;
  teams: TeamPlan[];
  sheet: SheetDay | null;
}

export const initialState = (): State => ({
  settings: DEFAULT_SETTINGS, days: [defaultDay()], referees: [],
  link: DEFAULT_LINK, confirmed: {}, pins: {}, presence: {}, teams: [], sheet: null,
});

export interface Refusal { code: 'invalid' | 'unknown'; detail?: string[] }

const bad = (problems: Problem[], prefix = ''): Refusal | null =>
  problems.length ? { code: 'invalid', detail: problems.map(p => `${prefix}${p.field}:${p.code}`) } : null;

/** Numbers taken by more than one referee. */
function clashes(refs: Referee[]): number[] {
  const seen = new Set<number>(), twice = new Set<number>();
  for (const r of refs) { if (seen.has(r.no)) twice.add(r.no); seen.add(r.no); }
  return [...twice];
}

export function check(s: State, a: Action, replaying = false): Refusal | null {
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
      if (!s.referees.some(r => r.id === a.id)) return { code: 'invalid', detail: ['id:missing'] };
      // Someone who has been in a confirmed panel stays on the roster: the day's record names them.
      return Object.values(s.confirmed).some(c => Object.values(c.panel).includes(a.id)) ? { code: 'invalid', detail: ['ref:inPanel'] } : null;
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
    case 'link':
      if (!a.link || (a.link.kind !== 'sheet' && !(a.link.kind === 'courtflow' && typeof a.link.url === 'string' && /^https?:\/\/[^\s]{1,200}$/.test(a.link.url)))) {
        return { code: 'invalid', detail: ['link:invalid'] };
      }
      return null;
    case 'confirmed': {
      const c = a.info;
      if (typeof a.bout !== 'string' || !a.bout || a.bout.length > 300) return { code: 'invalid', detail: ['bout:invalid'] };
      if (!c || typeof c !== 'object' || !Number.isInteger(c.court) || c.court < 0 || !Number.isFinite(c.start) || !Number.isFinite(c.end)
        || (c.event !== 'K' && c.event !== 'P') || !Number.isFinite(c.at) || c.done !== null || !Array.isArray(c.changed)) return { code: 'invalid', detail: ['info:invalid'] };
      if (s.confirmed[a.bout] && s.confirmed[a.bout].done === null) return { code: 'invalid', detail: ['bout:confirmed'] };
      if (!replaying && c.panel && incomplete(c.panel)) return { code: 'invalid', detail: ['panel:empty'] };
      return panelProblem(s, c.panel);
    }
    case 'slot': {
      if (typeof a.slot !== 'string' || !SLOT.test(a.slot)) return { code: 'invalid', detail: ['slot:invalid'] };
      if (a.ref !== null && !s.referees.some(r => r.id === a.ref)) return { code: 'invalid', detail: ['ref:missing'] };
      const c = s.confirmed[a.bout];
      if (a.swapWith !== undefined && (!c || c.done !== null || !a.ref || a.slot === a.swapWith ||
          !SLOT.test(a.swapWith) || c.panel[a.swapWith] !== a.ref || !c.panel[a.slot])) {
        return { code: 'invalid', detail: ['slot:swap'] };
      }
      if (c) {
        if (a.unpin) return { code: 'invalid', detail: ['slot:confirmed'] };
        if (!(a.slot in c.panel)) return { code: 'invalid', detail: ['slot:notInPanel'] };
        if (!replaying && c.done === null && !a.ref && !standbySlot(a.slot)) return { code: 'invalid', detail: ['panel:empty'] };
        return panelProblem(s, { ...c.panel, [a.slot]: a.ref, ...(a.swapWith ? { [a.swapWith]: c.panel[a.slot] } : {}) });
      }
      if (typeof a.bout !== 'string' || !a.bout || a.bout.length > 300) return { code: 'invalid', detail: ['bout:invalid'] };
      if (a.unpin) return null;
      return panelProblem(s, { ...(s.pins[a.bout] ?? {}), [a.slot]: a.ref });
    }
    case 'done':
    case 'released':
      if (!Array.isArray(a.bouts) || !a.bouts.length || a.bouts.some(b => !s.confirmed[b] || s.confirmed[b].done !== null)) return { code: 'invalid', detail: ['bout:notOpen'] };
      if (a.t === 'done' && !Number.isFinite(a.at)) return { code: 'invalid' };
      return null;
    case 'presence':
      if (!s.referees.some(r => r.id === a.ref) || !PRESENCES.includes(a.presence) || !Number.isFinite(a.at)) return { code: 'invalid' };
      return null;
    case 'teams': {
      if (!Array.isArray(a.plans) || a.plans.length > 20) return { code: 'invalid', detail: ['teams:invalid'] };
      const ids = new Set(s.referees.map(r => r.id));
      const from = new Set<number>();
      for (const p of a.plans) {
        if (!p || typeof p.id !== 'string' || !Number.isInteger(p.from) || p.from < 0 || p.from >= 86400 || from.has(p.from)) return { code: 'invalid', detail: ['teams:invalid'] };
        from.add(p.from);
        if (!Array.isArray(p.courts) || p.courts.length > 50) return { code: 'invalid', detail: ['teams:invalid'] };
        const seen = new Set<string>();
        for (const c of p.courts) {
          if (!Array.isArray(c) || c.some(id => !ids.has(id) || seen.has(id))) return { code: 'invalid', detail: ['teams:member'] };
          c.forEach(id => seen.add(id));
        }
      }
      return null;
    }
    case 'sheetBouts':
      if (!Array.isArray(a.bouts) || a.bouts.length > 5000 || !a.competitors || typeof a.competitors !== 'object' || typeof a.source !== 'string') return { code: 'invalid' };
      if (new Set(a.bouts.map(b => b.id)).size !== a.bouts.length) return { code: 'invalid', detail: ['bouts:twice'] };
      return a.bouts.every(b => b && typeof b.id === 'string' && Number.isInteger(b.court) && b.court >= 0 && b.court < 50 && Number.isFinite(b.start))
        ? null : { code: 'invalid', detail: ['bouts:invalid'] };
    case 'recorded': {
      const c = a.info;
      if (typeof a.bout !== 'string' || !a.bout.startsWith(HAND) || a.bout.length > 300 || s.confirmed[a.bout]) return { code: 'invalid', detail: ['bout:invalid'] };
      if (!c || typeof c !== 'object' || !Number.isInteger(c.court) || c.court < 0 || c.court >= 50 || !Number.isFinite(c.start) || !Number.isFinite(c.end)
        || (c.event !== 'K' && c.event !== 'P') || !Number.isInteger(c.dayN) || c.dayN < 1 || typeof c.label !== 'string' || !c.label.trim() || c.label.length > 40
        || !Number.isFinite(c.at) || !Number.isFinite(c.done) || !Array.isArray(c.changed)) return { code: 'invalid', detail: ['info:invalid'] };
      if (!Object.values(c.panel ?? {}).some(Boolean)) return { code: 'invalid', detail: ['panel:empty'] };
      return panelProblem(s, c.panel);
    }
    case 'unrecorded':
      return typeof a.bout === 'string' && a.bout.startsWith(HAND) && s.confirmed[a.bout] ? null : { code: 'invalid', detail: ['bout:invalid'] };
    case 'sheetNext':
      if (!s.sheet || !s.sheet.bouts.some(b => b.id === a.bout) || s.sheet.done.includes(a.bout) || !Number.isFinite(a.at)) return { code: 'invalid' };
      return null;
    default:
      return { code: 'unknown' };
  }
}

/** A panel names referees on the roster, each once. */
function panelProblem(s: State, panel: Panel): Refusal | null {
  if (!panel || typeof panel !== 'object') return { code: 'invalid', detail: ['panel:invalid'] };
  const ids = new Set(s.referees.map(r => r.id));
  const seen = new Set<string>();
  for (const [slot, ref] of Object.entries(panel)) {
    if (!SLOT.test(slot)) return { code: 'invalid', detail: ['slot:invalid'] };
    if (ref === null) continue;
    if (typeof ref !== 'string' || !ids.has(ref)) return { code: 'invalid', detail: ['ref:missing'] };
    if (seen.has(ref)) return { code: 'invalid', detail: ['ref:twice'] };
    seen.add(ref);
  }
  return null;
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
    case 'refereeRemoved': {
      const { [a.id]: _, ...presence } = s.presence;
      const pins = Object.fromEntries(Object.entries(s.pins).map(([b, p]) => [b, Object.fromEntries(Object.entries(p).filter(([, r]) => r !== a.id))]));
      const teams = s.teams.map(p => ({ ...p, courts: p.courts.map(c => c.filter(id => id !== a.id)) }));
      return { ...s, referees: s.referees.filter(r => r.id !== a.id), presence, pins, teams };
    }
    case 'renumbered':
      return { ...s, referees: byNo(s.referees.map(r => (a.numbers[r.id] !== undefined ? { ...r, no: a.numbers[r.id] } : r))) };
    // Bouts confirmed from the other source will not be seen again: they are let go (ended ones stay, for the counts).
    case 'link': return a.link.kind === s.link.kind ? { ...s, link: a.link } : { ...s, link: a.link, confirmed: openGone(s.confirmed, () => true), pins: {} };
    case 'confirmed': {
      // The chair's choices made before confirming are in the panel now; the pins have done their work.
      const { [a.bout]: _, ...pins } = s.pins;
      return { ...s, confirmed: { ...s.confirmed, [a.bout]: a.info }, pins };
    }
    case 'slot': {
      const c = s.confirmed[a.bout];
      if (c) {
        // A change after the bout ended corrects the record; it is not news to show on the screens.
        const panel = { ...c.panel, [a.slot]: a.ref };
        if (a.swapWith) panel[a.swapWith] = c.panel[a.slot];
        const changed = c.done !== null ? c.changed : [...new Set([...c.changed, a.slot, ...(a.swapWith ? [a.swapWith] : [])])];
        return { ...s, confirmed: { ...s.confirmed, [a.bout]: { ...c, panel, changed } } };
      }
      const { [a.slot]: _, ...rest } = s.pins[a.bout] ?? {};
      const pin = a.unpin ? rest : { ...rest, [a.slot]: a.ref };
      const { [a.bout]: __, ...others } = s.pins;
      return { ...s, pins: Object.keys(pin).length ? { ...others, [a.bout]: pin } : others };
    }
    case 'done': {
      const confirmed = { ...s.confirmed };
      for (const b of a.bouts) confirmed[b] = { ...confirmed[b], done: a.at };
      return { ...s, confirmed };
    }
    case 'released': {
      const confirmed = { ...s.confirmed };
      for (const b of a.bouts) delete confirmed[b];
      return { ...s, confirmed };
    }
    case 'presence': return { ...s, presence: { ...s.presence, [a.ref]: { presence: a.presence, at: a.at } } };
    case 'teams': return { ...s, teams: [...a.plans].sort((x, y) => x.from - y.from) };
    case 'sheetBouts': return {
      ...s, sheet: { source: a.source, bouts: a.bouts, competitors: a.competitors, done: [] },
      ...(s.link.kind === 'sheet' ? { confirmed: openGone(s.confirmed, id => id.startsWith('sheet|')), pins: {} } : {}),
    };
    case 'sheetNext': return { ...s, sheet: { ...s.sheet!, done: [...s.sheet!.done, a.bout] } };
    case 'recorded': return { ...s, confirmed: { ...s.confirmed, [a.bout]: { ...a.info, changed: [] } } };
    case 'unrecorded': {
      const { [a.bout]: _, ...confirmed } = s.confirmed;
      return { ...s, confirmed };
    }
  }
}

/** The confirmed bouts without those not yet ended that `gone` picks. */
function openGone(c: State['confirmed'], gone: (id: string) => boolean): State['confirmed'] {
  return Object.fromEntries(Object.entries(c).filter(([id, x]) => x.done !== null || !gone(id)));
}

/** Replays a record. Returns the state and how many actions were skipped because they no longer check. */
export function replay(actions: Action[]): { state: State; skipped: number } {
  let state = initialState();
  let skipped = 0;
  for (const a of actions) {
    // Older versions saved empty confirmations and three-step swaps. Replay them
    // faithfully so ended bouts keep their history and Live can repair open ones.
    if (check(state, a, true)) { skipped++; continue; }
    state = apply(state, a);
  }
  return { state, skipped };
}
