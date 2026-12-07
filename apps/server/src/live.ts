// The day as it goes: every few seconds the bouts are read (from Court Flow, or from the bout sheet in
// the record), the referees are placed again, bouts that came close enough are confirmed, and confirmed
// bouts that have ended are marked so. Every decision goes into the record as an action, like the
// chair's; the plan itself (the proposals) is worked out again each time and is not kept.
import {
  byCourt, emptyFeed, planDay, readCourtFlowFeed,
  type Action, type DayPlan, type Feed, type Panel, type State,
} from '@referee-flow/shared';

/** How often Court Flow is asked (ms). It answers from a cache, so this is light for it. */
export const POLL_MS = 3000;
const TIMEOUT_MS = 2500;

export const secondsNow = () => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };

/** The bout sheet's bouts still to come, as a feed. Without times in the sheet, 8 minutes a bout from now. */
export function sheetFeed(s: State, now: number): Feed {
  const sh = s.sheet;
  if (!sh) return { ...emptyFeed('sheet', 'noSheet'), at: Date.now(), now };
  const done = new Set(sh.done);
  const left = sh.bouts.filter(b => !done.has(b.id));
  const courts = Math.max(0, ...sh.bouts.map(b => b.court + 1));
  const items = byCourt({ courts, items: left }).flatMap(list => {
    let t = now;
    return list.map(b => {
      // A sheet's times are only a guide: what is left starts from now at the earliest.
      const dur = b.end > b.start ? b.end - b.start : 8 * 60;
      const start = Math.max(t, b.start || 0);
      t = start + dur;
      return { ...b, start, end: start + dur };
    });
  });
  return {
    ...emptyFeed('sheet'), ok: true, error: items.length ? null : 'noBouts', at: Date.now(), file: sh.source,
    day: { id: '', date: '', n: 1 }, courts, now, items, ended: sh.done, competitors: sh.competitors,
  };
}

export class Live {
  feed: Feed = emptyFeed('courtflow');
  plan: DayPlan | null = null;
  /** Bumped whenever what the pages show may have changed. */
  version = 0;
  private prevFeed: Feed | null = null;
  private proposals: Record<string, Panel> = {};
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastJson = '';

  private getState: () => State;
  /** Writes one action to the record; false if it was refused or could not be written. */
  private commit: (a: Action) => boolean;
  private onChange: () => void;

  /** How Court Flow is asked: by default over the network. A simulation of the day puts its own here. */
  private get: (url: string) => Promise<{ status: number; json: () => Promise<unknown> }>;
  /** The time of day for a bout sheet (seconds from midnight). */
  private clockNow: () => number;

  constructor(getState: () => State, commit: (a: Action) => boolean, onChange: () => void, opts: {
    get?: (url: string) => Promise<{ status: number; json: () => Promise<unknown> }>;
    now?: () => number;
  } = {}) {
    this.getState = getState;
    this.commit = commit;
    this.onChange = onChange;
    this.get = opts.get ?? (url => fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' }));
    this.clockNow = opts.now ?? secondsNow;
  }

  start() {
    if (this.timer) return;
    const run = async () => { await this.tick(); this.timer = setTimeout(run, POLL_MS); };
    void run();
  }
  stop() { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  /** Reads the bouts again, then plans. */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const s = this.getState();
      const prev = this.feed;
      this.feed = s.link.kind === 'sheet' ? sheetFeed(s, this.clockNow()) : await this.read(s.link.url, Math.max(8, s.settings.ahead + 3));
      if (this.feed.source !== prev.source || this.feed.file !== prev.file) this.prevFeed = null;
      this.refresh();
    } catch (e) {
      console.error('live:', e);
    } finally {
      this.busy = false;
    }
  }

  private async read(url: string, n: number): Promise<Feed> {
    try {
      const res = await this.get(`${url.replace(/\/+$/, '')}/api/public/referees?n=${n}`);
      if (res.status !== 200) return this.stale(res.status === 404 ? 'oldCourtFlow' : 'badReply');
      const f = readCourtFlowFeed(await res.json(), Date.now());
      return f ?? this.stale('badReply');
    } catch {
      return this.stale('unreachable');
    }
  }

  /** Not reachable: the last bouts stay on screen, marked out of date, and nothing is decided from them. */
  private stale(error: string): Feed {
    return { ...this.feed, source: 'courtflow', ok: false, error };
  }

  /** Plans again from the bouts last read (after the chair changed something, or a new read). */
  refresh() {
    let s = this.getState();
    const feed = this.feed;
    if (feed.ok && feed.day) {
      const acts = this.ended(s, feed);
      for (const a of acts) this.commit(a);
      s = this.getState();
    }
    let plan = planDay(s, feed, this.proposals);
    // Bouts close enough are confirmed, and only from a feed that is current.
    if (feed.ok && plan.toConfirm.length) {
      for (const c of plan.toConfirm) this.commit({ t: 'confirmed', bout: c.bout, info: c.info });
      s = this.getState();
      plan = planDay(s, feed, this.proposals);
    }
    this.plan = plan;
    this.proposals = Object.fromEntries(plan.courts.flat().filter(v => v.status === 'proposed').map(v => [v.bout.id, v.panel]));
    if (feed.ok) this.prevFeed = feed;
    const json = JSON.stringify([feed.ok, feed.error, feed.items, plan]);
    if (json !== this.lastJson) { this.lastJson = json; this.version++; this.onChange(); }
  }

  /**
   * Confirmed bouts no longer in the feed: ended if the feed says so, otherwise taken off (a change of
   * plan); bouts moved to another court are taken off too, and placed again there. A feed that does not
   * list ended bouts (an older Court Flow): ended if they were about to be fought (among the first two on
   * their court last time).
   */
  private ended(s: State, feed: Feed): Action[] {
    const prev = this.prevFeed;
    const ended = feed.ended ? new Set(feed.ended) : null;
    if (!ended && (!prev || !prev.ok || prev.file !== feed.file || prev.day?.n !== feed.day?.n)) return [];
    const now = new Map(feed.items.map(b => [b.id, b]));
    const before = new Map(prev ? byCourt(prev).flatMap(list => list.map((b, i) => [b.id, i] as const)) : []);
    const done: string[] = [], released: string[] = [];
    for (const [id, c] of Object.entries(s.confirmed)) {
      // Only bouts from where the bouts are read now (a bout sheet's ids start with "sheet|").
      if (c.done !== null || c.dayN !== feed.day!.n || id.startsWith('sheet|') !== (feed.source === 'sheet')) continue;
      const b = now.get(id);
      if (b) { if (b.court !== c.court) released.push(id); continue; }
      if (ended) { if (ended.has(id)) done.push(id); else released.push(id); continue; }
      // Not seen last time either (the app was restarted meanwhile): confirmed bouts are the next few, so ended.
      const at = before.get(id);
      if (at === undefined || at <= 1) done.push(id); else released.push(id);
    }
    const out: Action[] = [];
    if (done.length) out.push({ t: 'done', bouts: done, at: feed.now });
    if (released.length) out.push({ t: 'released', bouts: released });
    return out;
  }
}
