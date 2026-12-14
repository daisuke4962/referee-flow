// Placing referees: each court's next bouts (up to `ahead`) get a panel. Bouts already confirmed keep
// theirs after Live has repaired time conflicts. The rest are filled again on every update, taking
// account of newly known competitors, referees going on a break and changing start times.
//
// The method is the one the spike chose (spike/README.md): fill the bouts in order of start, each slot
// with the lowest-cost referee who may take it (greedy), then one pass that revisits each choice with
// the whole plan known (light local search). No chance is involved: the same input gives the same plan.
//
// "Must" conditions are kept; when nobody is left who keeps them, the slot stays empty (shown red). For
// a side not known yet (the winner of a bout still to come), referees are first kept apart from everyone
// who may come; only when that leaves nobody are the unknown ones weighed by how likely they are.
import { byCourt, involved, type Competitor, type DayBout, type Feed } from './feed.ts';
import { roleOf, scoringSlot, slotsFor, standbySlot, teamsAt, type Confirmed, type Panel, type Slot } from './panel.ts';
import type { Referee, Role } from './referees.ts';
import type { Day } from './settings.ts';
import type { State } from './state.ts';
import { bookings, overlaps } from './timing.ts';

export type IssueCode =
  | 'empty' | 'natAthlete' | 'natPanel' | 'club' | 'region' | 'time' | 'away' | 'break' | 'out' | 'cannot' | 'team' | 'swap' | 'inPanel';

export interface Issue { slot: Slot | null; code: IssueCode; /** A "なるべく" condition broken, not a "必ず" one. */ soft: boolean }

/** A poomsae judge sitting out one performance, and who comes in (null: no standby judge left). */
export interface Swap { entry: string; out: string; in: string | null }

export interface BoutView {
  bout: DayBout;
  /** Place on its court: 0 is the bout on now (or next up). */
  index: number;
  status: 'confirmed' | 'proposed';
  panel: Panel;
  /** Slots the chair chose (pinned before confirming), and slots changed after confirming. */
  pinned: Slot[];
  changed: Slot[];
  issues: Issue[];
  /** How many bouts in a row each referee will have done on this court with this one. */
  inRow: Record<Slot, number>;
  swaps: Swap[];
}

export interface DayPlan {
  /** Court by court (index = court), in order. */
  courts: BoutView[][];
  /** Bouts that should be confirmed now, with what to record. */
  toConfirm: { bout: string; info: Confirmed }[];
  /** Bouts each referee has done today, been confirmed for, and been proposed for. */
  load: Record<string, { done: number; confirmed: number; proposed: number; roles: Partial<Record<Role, number>> }>;
  /** The roster day the plan is for. */
  dayId: string;
}

/** Costs, as in the spike (W0 there): fairness first, then the conditions "なるべく". */
const W = { fair: 1, role: 0.5, move: 0.5, keep: 0.8, tight: 2, nat: 8, panelNat: 8, club: 4, region: 4, unk: 6, swap: 3 };
/** Extra time asked for before going to another court when planning (the spike's "slack"), seconds. */
const PLAN_SLACK = 4 * 60;
/** Gaps to another court shorter than this cost a little: times drift. */
const COMFORT = 12 * 60;

interface Commit { bout: string; court: number; start: number; end: number; finished?: boolean }

/** The roster day the feed is about: by date, else by its number, else the first. */
export function rosterDay(state: State, feed: Pick<Feed, 'day'>): Day {
  const d = feed.day;
  return (d?.date && state.days.find(x => x.date === d.date)) || (d && state.days[d.n - 1]) || state.days[0];
}

/** Whether a referee may be placed in a bout at all today: here, coming today, not away then. */
export function availability(state: State, r: Referee, dayId: string, b: Pick<DayBout, 'start' | 'end'>): IssueCode | null {
  const p = state.presence[r.id]?.presence ?? 'in';
  if (p === 'out') return 'out';
  if (p === 'break') return 'break';
  if (r.days !== null && !r.days.includes(dayId)) return 'out';
  for (const a of r.away) {
    if (a.dayId !== dayId) continue;
    const [fh, fm] = a.from.split(':').map(Number), [th, tm] = a.to.split(':').map(Number);
    if (b.start < th * 3600 + tm * 60 && b.end > fh * 3600 + fm * 60) return 'away';
  }
  return null;
}

/** The competitors' nationalities, clubs and regions in a bout: those known, and those who may come. */
function people(b: DayBout, comps: Record<string, Competitor>) {
  const known = new Set(b.sides.map(s => s.entry).filter((x): x is string => !!x));
  for (const p of b.performers ?? []) known.add(p);
  const all = involved(b);
  const pick = (ids: string[], f: (c: Competitor) => string[]) => ids.flatMap(id => f(comps[id] ?? { name: '', nats: [], clubs: [], regions: [] }));
  // Share of the possible competitors with each value, for weighing unknown sides by chance.
  const share = (f: (c: Competitor) => string[]) => {
    const m = new Map<string, number>();
    for (const side of b.sides) {
      if (side.entry || !side.possible.length) continue;
      for (const id of side.possible) for (const v of new Set(f(comps[id] ?? { name: '', nats: [], clubs: [], regions: [] }))) {
        m.set(v, (m.get(v) ?? 0) + 1 / side.possible.length);
      }
    }
    return m;
  };
  const sets = (f: (c: Competitor) => string[]) => ({
    known: new Set(pick([...known], f)), all: new Set(pick(all, f)), share: share(f),
  });
  return { nat: sets(c => c.nats), club: sets(c => c.clubs), region: sets(c => c.regions), known };
}
type People = ReturnType<typeof people>;

export function planDay(state: State, feed: Feed, prev: Record<string, Panel> = {}): DayPlan {
  const s = state.settings;
  const day = rosterDay(state, feed);
  const dayN = feed.day?.n ?? 1;
  const refs = new Map(state.referees.map(r => [r.id, r]));
  const order = new Map(state.referees.map((r, i) => [r.id, i]));
  const courts = byCourt(feed);
  const horizon = Math.max(1, s.ahead);
  const shown = courts.map(list => list.slice(0, horizon).filter(b => (b.event === 'K' ? s.kyorugi : s.poomsae)));
  const comps = feed.competitors;
  const hardGap = s.moveMin * 60;

  // What everyone has done and is confirmed for, today.
  const load: DayPlan['load'] = {};
  const L = (id: string) => (load[id] ??= { done: 0, confirmed: 0, proposed: 0, roles: {} });
  const commits: Map<string, Commit[]> = bookings(state, feed);
  const commit = (id: string, c: Commit) => { const l = commits.get(id) ?? []; l.push(c); commits.set(id, l); };
  const uncommit = (id: string, bout: string) => commits.set(id, (commits.get(id) ?? []).filter(c => c.bout !== bout));
  for (const c of Object.values(state.confirmed)) {
    if (c.dayN !== dayN) continue;
    for (const [slot, r] of Object.entries(c.panel)) {
      if (!r) continue;
      // A standby judge is not counted as judging, but sits at the court all the same: busy then.
      if (!standbySlot(slot)) {
        const l = L(r);
        if (c.done !== null) l.done++; else l.confirmed++;
        l.roles[roleOf(slot)] = (l.roles[roleOf(slot)] ?? 0) + 1;
      }
    }
  }
  const total = (id: string) => { const l = load[id]; return l ? l.done + l.confirmed + l.proposed : 0; };

  const views: BoutView[][] = shown.map(() => []);
  const toFill: BoutView[] = [];
  const peopleOf = new Map<string, People>();
  shown.forEach((list, c) => list.forEach((b, index) => {
    peopleOf.set(b.id, people(b, comps));
    const conf = state.confirmed[b.id];
    const v: BoutView = {
      bout: b, index, status: conf && conf.done === null ? 'confirmed' : 'proposed',
      panel: {}, pinned: [], changed: [], issues: [], inRow: {}, swaps: [],
    };
    if (v.status === 'confirmed') { v.panel = { ...conf.panel }; v.changed = conf.changed; }
    else {
      for (const slot of slotsFor(s, b.event, b)) v.panel[slot] = null;
      const pins = state.pins[b.id] ?? {};
      for (const [slot, r] of Object.entries(pins)) if (slot in v.panel) { v.panel[slot] = r; v.pinned.push(slot); }
      toFill.push(v);
    }
    views[c].push(v);
  }));
  // Pinned choices count as taken before anything is filled.
  for (const v of toFill) for (const slot of v.pinned) {
    const r = v.panel[slot];
    if (!r) continue;
    if (!standbySlot(slot)) L(r).proposed++;
    commit(r, { bout: v.bout.id, court: v.bout.court, start: v.bout.start, end: v.bout.end });
  }

  const team = (court: number, t: number): Set<string> | null => {
    if (s.mode !== 'court') return null;
    const plan = teamsAt(state.teams, t);
    const list = plan?.courts[court];
    return list && list.length ? new Set(list) : null;
  };
  /**
   * The court's team before the one in force (after a change of teams): while the new team is still busy
   * finishing on its old court, the court's previous team fills in, as a last resort, so the change happens
   * as people come free rather than leaving places empty.
   */
  const earlier = (court: number, t: number): Set<string> | null => {
    if (s.mode !== 'court') return null;
    const now = teamsAt(state.teams, t);
    const before = now ? teamsAt(state.teams.filter(p => p.from < now.from), t) : null;
    const list = before?.courts[court];
    return list && list.length ? new Set(list) : null;
  };

  /** Why a referee may not take a slot (a "must" broken), or null. `relaxed`: unknown sides only weigh. */
  const blocked = (r: Referee, v: BoutView, slot: Slot, relaxed: boolean, gap: number, handover = false): IssueCode | null => {
    const b = v.bout;
    const av = availability(state, r, day.id, b);
    if (av) return av;
    if (r.cannot.includes(roleOf(slot))) return 'cannot';
    for (const c of commits.get(r.id) ?? []) {
      // A pin in a proposal must never prompt the chair to replace a referee on court.
      if (v.status === 'confirmed' && !state.confirmed[c.bout]) continue;
      if (c.bout !== b.id && overlaps(c, b, c.finished ? hardGap : gap)) return 'time';
    }
    const tm = team(b.court, b.start);
    if (tm && !tm.has(r.id) && !(handover && earlier(b.court, b.start)?.has(r.id))) return 'team';
    const pp = peopleOf.get(b.id)!;
    const has = (set: { known: Set<string>; all: Set<string> }, x: string) => !!x && (relaxed ? set.known : set.all).has(x);
    // Poomsae keeps judges apart from performers by swapping in standby judges, not by leaving them out.
    if (s.conds.natAthlete === 'must' && b.event === 'K' && scoringSlot(slot) && has(pp.nat, r.nat)) return 'natAthlete';
    if (s.conds.natAthlete === 'must' && b.event === 'P' && standbySlot(slot) && has(pp.nat, r.nat)) return 'natAthlete';
    if (s.conds.clubAthlete === 'must' && has(pp.club, r.club)) return 'club';
    if (s.conds.regionAthlete === 'must' && has(pp.region, r.region)) return 'region';
    if (s.conds.natPanel === 'must' && scoringSlot(slot) && r.nat) {
      for (const [o, id] of Object.entries(v.panel)) {
        if (o === slot || !id || !scoringSlot(o)) continue;
        // Standby judges are kept apart from the panel, not from each other.
        if (standbySlot(slot) && standbySlot(o)) continue;
        if (refs.get(id)?.nat === r.nat) return 'natPanel';
      }
    }
    return null;
  };

  const cost = (r: Referee, v: BoutView, slot: Slot, relaxed: boolean): number => {
    const b = v.bout;
    const role = roleOf(slot);
    let c = W.fair * total(r.id) + W.role * (load[r.id]?.roles[role] ?? 0);
    // Staying on a court is preferred to moving (and the nearest other-court bout should not be tight).
    let before: Commit | null = null;
    for (const x of commits.get(r.id) ?? []) {
      if (x.bout === b.id) continue;
      if (x.end <= b.start && (!before || x.end > before.end)) before = x;
      if (x.court !== b.court) {
        const gap = x.end <= b.start ? b.start - x.end : x.start - b.end;
        if (gap < hardGap + COMFORT) c += W.tight;
      }
    }
    if (before && before.court !== b.court) c += W.move;
    if (prev[b.id]?.[slot] !== r.id) c += W.keep;
    const pp = peopleOf.get(b.id)!;
    const soft = (strength: string, set: People['nat'], x: string, w: number) => {
      if (!x || strength === 'off') return 0;
      if (strength === 'soft') return set.known.has(x) ? w : w * (set.share.get(x) ?? 0);
      // A "must" left to chance: only when nothing else was possible (relaxed).
      return relaxed && !set.known.has(x) ? W.unk * (set.share.get(x) ?? 0) : 0;
    };
    if (b.event === 'K' && scoringSlot(slot)) c += soft(s.conds.natAthlete, pp.nat, r.nat, W.nat);
    if (b.event === 'P' && !standbySlot(slot) && r.nat) {
      // Every performer sharing this judge's nationality costs a swap.
      c += W.swap * (b.performers ?? [...pp.known]).filter(e => comps[e]?.nats.includes(r.nat)).length;
    }
    c += soft(s.conds.clubAthlete, pp.club, r.club, W.club);
    c += soft(s.conds.regionAthlete, pp.region, r.region, W.region);
    if (s.conds.natPanel === 'soft' && scoringSlot(slot) && r.nat
      && Object.entries(v.panel).some(([o, id]) => o !== slot && id && scoringSlot(o) && refs.get(id)?.nat === r.nat)) c += W.panelNat;
    // Poomsae panels that stay on their court: keep the previous group's panel.
    if (b.event === 'P' && s.poomsaeBy === 'court') {
      const prevP = views[b.court].slice(0, v.index).reverse().find(x => x.bout.event === 'P');
      if (prevP && prevP.panel[slot] !== r.id) c += 3;
    }
    return c;
  };

  const choose = (v: BoutView, slot: Slot): string | null => {
    for (const [relaxed, handover] of [[false, false], [true, false], [false, true], [true, true]]) {
      if (handover && !earlier(v.bout.court, v.bout.start)) break;
      let best: Referee | null = null, bestCost = Infinity;
      for (const r of state.referees) {
        if (Object.values(v.panel).includes(r.id)) continue;
        if (blocked(r, v, slot, relaxed, hardGap + PLAN_SLACK, handover)) continue;
        const c = cost(r, v, slot, relaxed);
        if (c < bestCost - 1e-9 || (Math.abs(c - bestCost) < 1e-9 && best && order.get(r.id)! < order.get(best.id)!)) { best = r; bestCost = c; }
      }
      if (best) return best.id;
    }
    return null;
  };

  const place = (v: BoutView, slot: Slot, id: string | null) => {
    v.panel[slot] = id;
    if (!id) return;
    if (!standbySlot(slot)) {
      L(id).proposed++;
      L(id).roles[roleOf(slot)] = (L(id).roles[roleOf(slot)] ?? 0) + 1;
    }
    commit(id, { bout: v.bout.id, court: v.bout.court, start: v.bout.start, end: v.bout.end });
  };
  const unplace = (v: BoutView, slot: Slot) => {
    const id = v.panel[slot];
    v.panel[slot] = null;
    if (!id) return;
    if (!standbySlot(slot)) {
      L(id).proposed--;
      L(id).roles[roleOf(slot)] = (L(id).roles[roleOf(slot)] ?? 1) - 1;
    }
    uncommit(id, v.bout.id);
  };

  // Greedy: in order of start, the hardest slots first (CR, then judges, then the rest).
  toFill.sort((a, b) => a.bout.start - b.bout.start || a.bout.court - b.bout.court);
  for (const v of toFill) {
    for (const slot of Object.keys(v.panel)) if (!v.pinned.includes(slot)) place(v, slot, choose(v, slot));
  }
  // One pass back over the plan with everything known: a choice made early may no longer be the best.
  for (const v of [...toFill].reverse()) {
    for (const slot of Object.keys(v.panel)) {
      if (v.pinned.includes(slot)) continue;
      const was = v.panel[slot];
      unplace(v, slot);
      place(v, slot, choose(v, slot) ?? was);
    }
  }

  // Checks on every panel (confirmed ones are only checked), and the poomsae swaps.
  for (const list of views) for (const v of list) {
    const b = v.bout;
    for (const [slot, id] of Object.entries(v.panel)) {
      if (!id) { if (!standbySlot(slot)) v.issues.push({ slot, code: 'empty', soft: false }); continue; }
      const r = refs.get(id);
      if (!r) continue;
      // A confirmed bout is checked against the real minimum gap; nothing is relaxed except unknown sides.
      const why = blocked(r, v, slot, true, hardGap);
      // Someone outside the court's team was put there by the chair, or confirmed before the teams changed: said, not alarmed.
      if (why) v.issues.push({ slot, code: why, soft: why === 'team' });
      else {
        const pp = peopleOf.get(b.id)!;
        if (s.conds.natAthlete === 'soft' && b.event === 'K' && scoringSlot(slot) && r.nat && pp.nat.known.has(r.nat)) v.issues.push({ slot, code: 'natAthlete', soft: true });
        if (s.conds.clubAthlete === 'soft' && r.club && pp.club.known.has(r.club)) v.issues.push({ slot, code: 'club', soft: true });
        if (s.conds.regionAthlete === 'soft' && r.region && pp.region.known.has(r.region)) v.issues.push({ slot, code: 'region', soft: true });
        if (s.conds.natPanel === 'soft' && scoringSlot(slot) && r.nat
          && Object.entries(v.panel).some(([o, x]) => o !== slot && x && scoringSlot(o) && !(standbySlot(o) && standbySlot(slot)) && refs.get(x)?.nat === r.nat)) {
          v.issues.push({ slot, code: 'natPanel', soft: true });
        }
      }
    }
    if (b.event === 'P' && s.conds.natAthlete !== 'off') {
      const pp = peopleOf.get(b.id)!;
      const standby = Object.entries(v.panel).filter(([o, x]) => standbySlot(o) && x).map(([, x]) => x!);
      for (const e of b.performers ?? [...pp.known]) {
        const nats = comps[e]?.nats ?? [];
        if (!nats.length) continue;
        const free = standby.filter(x => !nats.includes(refs.get(x)?.nat ?? ''));
        for (const [o, x] of Object.entries(v.panel)) {
          if (standbySlot(o) || !x || !nats.includes(refs.get(x)?.nat ?? '')) continue;
          const sub = free.shift() ?? null;
          v.swaps.push({ entry: e, out: x, in: sub });
          if (!sub) v.issues.push({ slot: o, code: 'swap', soft: s.conds.natAthlete === 'soft' });
        }
      }
    }
  }

  // Bouts in a row on a court: the day's ended bouts there, then the ones shown.
  views.forEach((list, c) => {
    const done = Object.values(state.confirmed).filter(x => x.dayN === dayN && x.done !== null && x.court === c).sort((a, b) => a.start - b.start);
    const seq: Panel[] = [...done.map(x => x.panel)];
    for (const v of list) {
      for (const [slot, id] of Object.entries(v.panel)) {
        if (!id || standbySlot(slot)) continue;
        let n = 1;
        for (let k = seq.length - 1; k >= 0 && Object.entries(seq[k]).some(([o, x]) => x === id && !standbySlot(o)); k--) n++;
        v.inRow[slot] = n;
      }
      seq.push(v.panel);
    }
  });

  const toConfirm: DayPlan['toConfirm'] = [];
  for (const list of views) for (const v of list) {
    if (v.status !== 'proposed' || v.index >= s.confirmAt) continue;
    if (v.issues.some(i => !i.soft)) continue;
    const b = v.bout;
    // Court teams mode: nothing is confirmed on a court before the chair has given it a team.
    if (s.mode === 'court' && !team(b.court, b.start)) continue;
    toConfirm.push({ bout: b.id, info: confirmInfo(v, feed) });
  }
  return { courts: views, toConfirm, load, dayId: day.id };
}

/** What the record keeps when a bout's panel is confirmed (by the app, or by the chair's button). */
export function confirmInfo(v: BoutView, feed: Pick<Feed, 'day' | 'now'>): Confirmed {
  const b = v.bout;
  return { court: b.court, label: b.label, catName: b.catName, round: b.round, event: b.event, start: b.start, end: b.end,
    dayN: feed.day?.n ?? 1, panel: { ...v.panel }, at: feed.now, done: null, changed: [] };
}

export interface SlotOption {
  ref: Referee;
  /** Every reason against (empty: free to take it). Soft ones are "なるべく" conditions. */
  issues: Issue[];
  /** Bouts today: done, confirmed and proposed. */
  load: number;
  /** Where they are placed around this bout's time (other bouts in the plan), for the chair to see. */
  busy: string[];
}

/**
 * Who could take a slot, for the chair's choice: every referee, with all the reasons against each, the
 * free ones first and the least loaded first among them.
 */
export function slotOptions(state: State, feed: Feed, plan: DayPlan, boutId: string, slot: Slot, busyElsewhere: string[] = []): SlotOption[] {
  const s = state.settings;
  const v = plan.courts.flat().find(x => x.bout.id === boutId);
  if (!v) return [];
  const b = v.bout;
  const pp = people(b, feed.competitors);
  const gap = s.moveMin * 60;
  const role = roleOf(slot);
  const tm = s.mode === 'court' ? teamsAt(state.teams, b.start)?.courts[b.court] : null;
  const refs = new Map(state.referees.map(r => [r.id, r]));
  const others = Object.entries(v.panel).filter(([o, x]) => o !== slot && x);
  const reserved = bookings(state, feed);
  const hiddenBusy = new Set(busyElsewhere);
  const out = state.referees.map(r => {
    const issues: Issue[] = [];
    const add = (code: IssueCode, soft = false) => issues.push({ slot, code, soft });
    const av = availability(state, r, plan.dayId, b);
    if (av) add(av);
    if (r.cannot.includes(role)) add('cannot');
    if (tm && tm.length && !tm.includes(r.id)) add('team', true);
    const busy: string[] = [];
    if (hiddenBusy.has(r.id)) add('time');
    for (const x of reserved.get(r.id) ?? []) {
      if (x.bout !== b.id && overlaps(x, b, gap)) { add('time'); busy.push(x.label); }
    }
    for (const x of plan.courts.flat()) {
      if (x.status === 'confirmed' || x.bout.id === b.id) continue;
      const mine = Object.entries(x.panel).find(([, id]) => id === r.id);
      if (!mine) continue;
      const near = overlaps(x.bout, b, gap);
      if (near) { add('time'); busy.push(`${x.bout.label} ${mine[0]}`); }
    }
    // Already in this panel: choosing them swaps the two places (allowed, but said).
    if (others.some(([, x]) => x === r.id)) add('inPanel', true);
    const cond = (strength: string, set: People['nat'], x: string, code: IssueCode) => {
      if (!x || strength === 'off') return;
      if (set.known.has(x)) add(code, strength === 'soft');
      else if (set.all.has(x)) add(code, true);
    };
    if (scoringSlot(slot) && (b.event === 'K' || standbySlot(slot))) cond(s.conds.natAthlete, pp.nat, r.nat, 'natAthlete');
    cond(s.conds.clubAthlete, pp.club, r.club, 'club');
    cond(s.conds.regionAthlete, pp.region, r.region, 'region');
    if (s.conds.natPanel !== 'off' && scoringSlot(slot) && r.nat
      && others.some(([o, x]) => x !== r.id && scoringSlot(o) && !(standbySlot(o) && standbySlot(slot)) && refs.get(x!)?.nat === r.nat)) add('natPanel', s.conds.natPanel === 'soft');
    const l = plan.load[r.id];
    return { ref: r, issues, load: l ? l.done + l.confirmed + l.proposed : 0, busy };
  });
  const hard = (o: SlotOption) => o.issues.some(i => !i.soft);
  return out.sort((a, b) => Number(hard(a)) - Number(hard(b)) || a.issues.length - b.issues.length || a.load - b.load || a.ref.no - b.ref.no);
}
