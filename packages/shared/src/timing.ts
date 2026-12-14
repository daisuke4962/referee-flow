import type { DayBout, Feed } from './feed.ts';
import { incomplete, type Panel } from './panel.ts';
import type { State } from './state.ts';

type Time = Pick<DayBout, 'court' | 'start' | 'end'>;
export interface Booking extends Time { bout: string; label: string; finished: boolean }

export function overlaps(a: Time, b: Time, gap: number): boolean {
  return a.court !== b.court && a.end + gap > b.start && b.end + gap > a.start;
}

/** A late result, not the original timetable, starts the walk to the next court. */
export function bookings(state: State, feed: Feed) {
  const items = new Map(feed.items.map(b => [b.id, b]));
  const byRef = new Map<string, Booking[]>();
  for (const [bout, c] of Object.entries(state.confirmed)) {
    if (c.dayN !== (feed.day?.n ?? 1)) continue;
    const b = items.get(bout) ?? c;
    if (c.done !== null && c.done + state.settings.moveMin * 60 <= feed.now) continue;
    const entry = { bout, label: b.label, court: b.court, start: c.done ?? b.start,
      end: c.done ?? Math.max(b.end, feed.now + 1), finished: c.done !== null };
    for (const id of Object.values(c.panel)) if (id) {
      const list = byRef.get(id) ?? [];
      list.push(entry);
      byRef.set(id, list);
    }
  }
  return byRef;
}

/** Keep the panel on court longest. After a restart, use the originally planned
 * start to break ties between bouts that became visible at the same time. */
export function repairs(state: State, feed: Feed, onCourtSince: ReadonlyMap<string, number>): Map<string, Panel> {
  const keep = new Map<string, Panel>();
  const gap = state.settings.moveMin * 60;
  const priority = (b: Booking) => b.finished ? -1 : onCourtSince.get(b.bout) ?? Number.MAX_SAFE_INTEGER;
  const remove = (bout: string, id: string | null) => {
    const panel = keep.get(bout) ?? { ...state.confirmed[bout].panel };
    for (const [slot, ref] of Object.entries(panel)) if (ref === id) delete panel[slot];
    keep.set(bout, panel);
  };
  for (const b of feed.items) {
    const c = state.confirmed[b.id];
    if (c && c.done === null && c.dayN === feed.day?.n && incomplete(c.panel)) remove(b.id, null);
  }
  for (const [id, list] of bookings(state, feed)) {
    const taken: Booking[] = [];
    list.sort((a, b) => priority(a) - priority(b) || a.start - b.start ||
      state.confirmed[a.bout].start - state.confirmed[b.bout].start ||
      state.confirmed[a.bout].at - state.confirmed[b.bout].at);
    for (const b of list) {
      if (!b.finished && taken.some(t => overlaps(t, b, gap))) remove(b.bout, id);
      else taken.push(b);
    }
  }
  return keep;
}
