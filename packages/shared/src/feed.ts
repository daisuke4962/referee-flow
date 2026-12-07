// The day's bouts as Referee Flow sees them: each court's bouts still to come, in order. They come from
// Court Flow over the venue's network (GET /api/public/referees), or from a bout sheet when there is no
// Court Flow. The first bout on each court is the one on now (or next up).
//
// The feed is not part of the record: it is read again after a restart. What the record keeps is what
// the chair and the app decided (confirmed panels, changes, attendance, court teams).

export interface Competitor {
  name: string;
  /** For a pair or team, every member's (different ones only). Empty when not known: not checked. */
  nats: string[];
  clubs: string[];
  regions: string[];
}

export interface Side {
  /** The entry, once known. */
  entry: string | null;
  /** Everyone who may still come into this side. */
  possible: string[];
}

export interface DayBout {
  /** Stable within the tournament: "<category id>|<bout name>". */
  id: string;
  /** Court from 0, and its number there from 1. */
  court: number;
  no: number;
  /** "2-15". */
  label: string;
  event: 'K' | 'P';
  catId: string;
  catName: string;
  /** F, SF, QF, R16…, 3rd, RR1…, or P (a poomsae group). */
  round: string;
  /** Expected start and end, seconds from midnight. */
  start: number;
  end: number;
  /** Upper (blue) and lower (red). Empty for a poomsae group. */
  sides: Side[];
  /** A poomsae group: the performers still to perform, in order. */
  performers?: string[];
}

export interface Feed {
  /** Where the bouts come from, and whether it answered. */
  source: 'courtflow' | 'sheet';
  ok: boolean;
  /** Why not, when not: 'unreachable' | 'badReply' | 'noPlan' | 'noDay'. */
  error: string | null;
  /** When the feed was last read (ms since 1970), and Court Flow's record and day. */
  at: number;
  file: string;
  practice: boolean;
  day: { id: string; date: string; n: number } | null;
  courts: number;
  /** The time of day the bouts' times are counted from (seconds from midnight). */
  now: number;
  items: DayBout[];
  /**
   * The day's bouts that have ended, by id (Court Flow lists them; the bout sheet keeps them). Null from an
   * older Court Flow that does not: then a confirmed bout leaving the feed is judged by where it was.
   */
  ended: string[] | null;
  competitors: Record<string, Competitor>;
}

export const emptyFeed = (source: Feed['source'], error: string | null = null): Feed => ({
  source, ok: false, error, at: 0, file: '', practice: false, day: null, courts: 0, now: 0, items: [], ended: null, competitors: {},
});

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr).slice(0, 2000) : []);

/**
 * Court Flow's reply, checked field by field: another app's data is never trusted to be well formed.
 * Null when it is not a feed at all.
 */
export function readCourtFlowFeed(o: unknown, at: number): Feed | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (!Array.isArray(r.items) || !isNum(r.now) || !isNum(r.courts)) return null;
  const items: DayBout[] = [];
  for (const x of r.items as unknown[]) {
    if (!x || typeof x !== 'object') continue;
    const i = x as Record<string, unknown>;
    if (!isStr(i.id) || !isNum(i.court) || !isNum(i.no) || !isNum(i.start) || !isNum(i.end)) continue;
    if (i.court < 0 || i.court >= 50) continue;
    const sides = Array.isArray(i.sides) ? (i.sides as unknown[]).slice(0, 2).map(sd => {
      const s = (sd ?? {}) as Record<string, unknown>;
      return { entry: isStr(s.entry) ? s.entry : null, possible: strs(s.possible) };
    }) : [];
    items.push({
      id: i.id, court: i.court, no: i.no, label: isStr(i.label) ? i.label : `${i.court + 1}-${i.no}`,
      event: i.event === 'P' ? 'P' : 'K', catId: isStr(i.catId) ? i.catId : '', catName: isStr(i.catName) ? i.catName : '',
      round: isStr(i.round) ? i.round : '', start: i.start, end: i.end, sides,
      ...(Array.isArray(i.performers) ? { performers: strs(i.performers) } : {}),
    });
  }
  const competitors: Record<string, Competitor> = {};
  if (r.competitors && typeof r.competitors === 'object') {
    for (const [id, c] of Object.entries(r.competitors as Record<string, unknown>)) {
      const v = (c ?? {}) as Record<string, unknown>;
      competitors[id] = { name: isStr(v.name) ? v.name : '', nats: strs(v.nats), clubs: strs(v.clubs), regions: strs(v.regions) };
    }
  }
  const d = r.day as Record<string, unknown> | null;
  const day = d && isStr(d.id) ? { id: d.id, date: isStr(d.date) ? d.date : '', n: isNum(d.n) ? d.n : 1 } : null;
  return {
    source: 'courtflow', ok: true, error: day ? (items.length ? null : 'noBouts') : 'noDay', at,
    file: isStr(r.file) ? r.file : '', practice: r.practice === true, day, courts: Math.min(50, Math.max(0, Math.round(r.courts))),
    now: r.now, items, ended: Array.isArray(r.ended) ? (r.ended as unknown[]).filter(isStr).slice(0, 20000) : null, competitors,
  };
}

/** Each court's bouts in order (index = court). */
export function byCourt(feed: Pick<Feed, 'courts' | 'items'>): DayBout[][] {
  const n = Math.max(feed.courts, ...feed.items.map(i => i.court + 1), 0);
  const out: DayBout[][] = Array.from({ length: n }, () => []);
  for (const it of feed.items) out[it.court].push(it);
  for (const list of out) list.sort((a, b) => a.start - b.start || a.no - b.no);
  return out;
}

/** The entries a bout may involve: both sides' possible competitors, or a group's performers. */
export const involved = (b: DayBout): string[] => [...new Set([...b.sides.flatMap(s => s.possible), ...(b.performers ?? [])])];

/** "09:05" for seconds from midnight. */
export const clock = (sec: number) => `${String(Math.floor(sec / 3600) % 24).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}`;
/** Seconds from midnight for "HH:MM". */
export const secondsOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 3600 + m * 60; };
