// What the referee-room monitor and the referees' phones see: each court's bouts on now and to come,
// and who is in them, by roster number (and name, when the tournament says so). Read-only and open on
// the venue's network without a key, like Court Flow's progress view, so it holds nothing more than
// those screens show: no nationalities, no issues, no attendance.
import type { DayPlan } from './engine.ts';
import type { Competitor } from './feed.ts';
import { standbySlot, type Slot } from './panel.ts';
import type { State } from './state.ts';

export interface BoardSlot {
  slot: Slot;
  /** Roster number; null when nobody is placed. */
  no: number | null;
  /** Names, only when the tournament shows them. */
  name: string;
  nameEn: string;
  /** Changed after the bout was confirmed. */
  changed: boolean;
  /** A poomsae standby judge. */
  standby: boolean;
}

export interface BoardBout {
  id: string;
  label: string;
  catName: string;
  round: string;
  event: 'K' | 'P';
  /** Expected start, seconds from midnight. */
  start: number;
  /** Place on its court: 0 is the bout on now (or next up). */
  index: number;
  /** Proposals are shown faintly: they may still change. */
  status: 'confirmed' | 'proposed';
  slots: BoardSlot[];
  /** Poomsae: who sits out which performer, and who comes in. */
  swaps: { performer: string; out: number | null; in: number | null }[];
}

export interface Board {
  /** Changes whenever anything shown may have changed; a page that has it is answered { same: true }. */
  v: string;
  name: string;
  showNames: boolean;
  /** False while the bouts cannot be read (the board shows the last ones, marked out of date). */
  ok: boolean;
  courts: BoardBout[][];
}

export type BoardReply = Board | { same: true };

export function buildBoard(s: State, plan: DayPlan | null, competitors: Record<string, Competitor>, ok: boolean, v: string): Board {
  const refs = new Map(s.referees.map(r => [r.id, r]));
  const show = s.settings.showNames;
  const no = (id: string | null) => (id ? refs.get(id)?.no ?? null : null);
  const courts = (plan?.courts ?? []).map(list => list.map((b): BoardBout => ({
    id: b.bout.id, label: b.bout.label, catName: b.bout.catName, round: b.bout.round, event: b.bout.event,
    start: b.bout.start, index: b.index, status: b.status,
    slots: Object.entries(b.panel).map(([slot, id]) => {
      const r = id ? refs.get(id) : undefined;
      return {
        slot, no: r?.no ?? null, name: show && r ? r.name : '', nameEn: show && r ? r.nameEn : '',
        changed: b.status === 'confirmed' && b.changed.includes(slot), standby: standbySlot(slot),
      };
    }),
    swaps: b.swaps.map(x => ({ performer: competitors[x.entry]?.name ?? '', out: no(x.out), in: no(x.in) })),
  })));
  return { v, name: s.settings.name, showNames: show, ok, courts };
}

/** A referee's bouts on the board, soonest first: what their phone shows. */
export function myBouts(board: Board, refNo: number): { court: number; bout: BoardBout; slot: BoardSlot }[] {
  const out: { court: number; bout: BoardBout; slot: BoardSlot }[] = [];
  board.courts.forEach((list, court) => {
    for (const bout of list) for (const slot of bout.slots) if (slot.no === refNo) out.push({ court, bout, slot });
  });
  return out.sort((a, b) => a.bout.start - b.bout.start || a.bout.index - b.bout.index || a.court - b.court);
}
