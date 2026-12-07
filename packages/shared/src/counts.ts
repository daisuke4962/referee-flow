// What each referee did: from the confirmed panels in the record (not from proposals). Used for the
// chair's attendance page and its CSV. A poomsae standby judge counts as PJ only when they swapped in;
// as standby they are listed but not counted.
import { roleOf, standbySlot, type Confirmed } from './panel.ts';
import { ROLES, type Role } from './referees.ts';
import type { State } from './state.ts';

export interface RefCount {
  /** Bouts ended / confirmed and still to come, over every day. */
  done: number;
  coming: number;
  roles: Record<Role, number>;
  /** Every bout, in time order: "2-15 CR". */
  bouts: { bout: string; label: string; slot: string; dayN: number; start: number; done: boolean }[];
}

const empty = (): RefCount => ({ done: 0, coming: 0, roles: Object.fromEntries(ROLES.map(r => [r, 0])) as Record<Role, number>, bouts: [] });

export function refereeCounts(s: State): Record<string, RefCount> {
  const out: Record<string, RefCount> = Object.fromEntries(s.referees.map(r => [r.id, empty()]));
  const list = Object.entries(s.confirmed).sort(([, a], [, b]) => a.dayN - b.dayN || a.start - b.start);
  for (const [bout, c] of list as [string, Confirmed][]) {
    for (const [slot, id] of Object.entries(c.panel)) {
      const n = id ? out[id] : undefined;
      if (!n) continue;
      n.bouts.push({ bout, label: c.label, slot, dayN: c.dayN, start: c.start, done: c.done !== null });
      if (standbySlot(slot)) continue;
      if (c.done !== null) n.done++; else n.coming++;
      n.roles[roleOf(slot)]++;
    }
  }
  return out;
}
