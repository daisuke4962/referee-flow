// The places in a bout's panel ("slots") and what the record keeps about the day: confirmed panels,
// the chair's changes, attendance and court teams.
import type { Role } from './referees.ts';
import { kyorugiRoles, type Settings } from './settings.ts';

/**
 * Kyorugi: CR, J1–J3, TA, RJ. Poomsae: PR (the panel's referee), P1–P6 (judges), S1–S2 (standby judges,
 * who swap in for a judge sharing a performer's nationality).
 */
export type Slot = string;
export const SLOT = /^(CR|J[1-3]|TA|RJ|PR|P[1-6]|S[12])$/;

/** Slot -> referee id, or null when nobody could be placed (shown red). */
export type Panel = Record<Slot, string | null>;

/** The slots of a bout; for kyorugi, on its court and in its round when the settings change them there. */
export function slotsFor(s: Settings, event: 'K' | 'P', where: { court: number | null; round: string } = { court: null, round: '' }): Slot[] {
  if (event === 'K') {
    const k = kyorugiRoles(s, where.court, where.round);
    return ['CR', ...Array.from({ length: k.judges }, (_, i) => `J${i + 1}`), ...(k.ta ? ['TA'] : []), ...(k.rj ? ['RJ'] : [])];
  }
  return ['PR', ...Array.from({ length: s.panel - 1 }, (_, i) => `P${i + 1}`), ...Array.from({ length: s.standby }, (_, i) => `S${i + 1}`)];
}

export function roleOf(slot: Slot): Role {
  if (slot === 'CR' || slot === 'TA' || slot === 'RJ' || slot === 'PR') return slot;
  if (slot[0] === 'J') return 'J';
  return 'PJ';
}

/** The slots kept apart by nationality from each other (the scoring officials). */
export const scoringSlot = (slot: Slot) => slot !== 'TA';
/** Standby judges: not in the panel unless they swap in. */
export const standbySlot = (slot: Slot) => slot[0] === 'S';

export function incomplete(panel: Panel): boolean {
  const required = Object.keys(panel).filter(slot => !standbySlot(slot));
  return !required.length || required.some(slot => !panel[slot]);
}

/** How the record knows a bout was confirmed: where and when it was, and its panel. */
export interface Confirmed {
  court: number;
  label: string;
  catName: string;
  round: string;
  event: 'K' | 'P';
  start: number;
  end: number;
  /** Court Flow's day number (1, 2…), so counts can be told apart by day. */
  dayN: number;
  panel: Panel;
  /** When it was confirmed, and when it ended (seconds from midnight); null while it has not. */
  at: number;
  done: number | null;
  /** Slots changed after confirming, to show them as changed on the screens. */
  changed: Slot[];
}

/** in: here and placed. break: away for now. out: gone for the day. */
export type Presence = 'in' | 'break' | 'out';
export const PRESENCES: readonly Presence[] = ['in', 'break', 'out'];

/** A court team plan: from `from` (seconds from midnight; 0 = from the start) each court's referees. */
export interface TeamPlan { id: string; from: number; courts: string[][] }

/** The team plan in force at a time. */
export function teamsAt(plans: TeamPlan[], t: number): TeamPlan | null {
  let best: TeamPlan | null = null;
  for (const p of plans) if (p.from <= t && (!best || p.from >= best.from)) best = p;
  return best;
}

/**
 * Referees split over courts evenly: those who can be CR (or PR) first, so every court gets its share,
 * and each to the court with the fewest of their nationality and the fewest people.
 */
export function splitTeams(refs: { id: string; nat: string; cannot: readonly string[] }[], courts: number): string[][] {
  const out: string[][] = Array.from({ length: Math.max(1, courts) }, () => []);
  const nats: Map<string, number>[] = out.map(() => new Map());
  const lead = (r: (typeof refs)[number]) => (r.cannot.includes('CR') && r.cannot.includes('PR') ? 1 : 0);
  const size = new Map<string, number>();
  for (const r of refs) size.set(r.nat, (size.get(r.nat) ?? 0) + 1);
  const order = [...refs].sort((a, b) => lead(a) - lead(b) || (size.get(b.nat)! - size.get(a.nat)!) || a.nat.localeCompare(b.nat));
  for (const r of order) {
    // Fewest of the same nationality, but not at the cost of one court growing much larger.
    const score = (x: number) => (r.nat ? nats[x].get(r.nat) ?? 0 : 0) * 1.5 + out[x].length;
    let best = 0;
    for (let c = 1; c < out.length; c++) if (score(c) < score(best)) best = c;
    out[best].push(r.id);
    if (r.nat) nats[best].set(r.nat, (nats[best].get(r.nat) ?? 0) + 1);
  }
  return out;
}
