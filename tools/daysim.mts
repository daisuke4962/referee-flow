// A whole tournament day, fast-forwarded: Court Flow's state and Referee Flow's live loop run side by side
// on a simulated clock. Bouts are fought as each court's first bout comes up, results go into Court Flow,
// and Referee Flow reads the feed (as JSON, as over the network) every step. Checks run all along.
//
//   npm.cmd run daysim -- [bout|court] [seed]   (Court Flow's folder must sit next to this one)
import { buildModel, quickPlan, toIds } from '../../court-flow-taekwondo/packages/shared/src/schedule.ts';
import { apply as cfApply, check as cfCheck, initialState as cfInit, type Action as CfAction, type State as CfState } from '../../court-flow-taekwondo/packages/shared/src/state.ts';
import { blankAthlete } from '../../court-flow-taekwondo/packages/shared/src/entries.ts';
import { blankCategory } from '../../court-flow-taekwondo/packages/shared/src/categories.ts';
import { defaultDay } from '../../court-flow-taekwondo/packages/shared/src/settings.ts';
import { makeDraw } from '../../court-flow-taekwondo/packages/shared/src/draw.ts';
import { refereeFeed } from '../../court-flow-taekwondo/packages/shared/src/refereeFeed.ts';
import { performers } from '../../court-flow-taekwondo/packages/shared/src/waiting.ts';
import {
  apply, blankReferee, check, clock, confirmInfo, DEFAULT_SETTINGS, initialState, OPEN_CONDS, refereeCounts, slotOptions, splitTeams, standbySlot, scoringSlot, teamsAt,
  type Action, type Panel, type State,
} from '../packages/shared/src/index.ts';
import { Live } from '../apps/server/src/live.ts';

const MODE = (process.argv[2] ?? 'bout') as 'bout' | 'court';
let seed = Number(process.argv[3] ?? 1);
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const H = (h: number, m = 0) => h * 3600 + m * 60;
const TODAY = '2027-03-06';
const COURTS = 4;

// ---------------------------------------------------------------- Court Flow: the tournament
let cf: CfState = cfInit();
const cfDo = (a: CfAction) => { const r = cfCheck(cf, a); if (r) throw new Error(`CF ${a.t}: ${JSON.stringify(r)}`); cf = cfApply(cf, a); };
cfDo({ t: 'days', days: [{ ...defaultDay(), id: 'd1', courts: COURTS, start: '09:00', date: TODAY }] });
const ATH_NATS = ['JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'KOR', 'KOR', 'CHN', 'TPE', 'USA', 'FRA', 'BRA', 'IRI', 'THA', 'PHI', 'VIE', ''];
const sizes = [16, 12, 9, 8, 8, 7, 6, 5, 4, 4, 3, 2, 14, 10, 8, 6, 5, 4, 3, 2];
const psizes = [10, 8, 6];
const cats = [
  ...sizes.map((n, i) => ({ ...blankCategory(`k${i}`), name: `K${i} (${n})`, format: 'bracket' as const, n })),
  ...psizes.map((n, i) => ({ ...blankCategory(`p${i}`, 'P'), name: `P${i} (${n})`, format: 'score' as const, n })),
];
cfDo({ t: 'categoriesAdded', categories: cats.map(({ n: _, ...c }) => c) });
const athletes = [], entries = [], assign: [string, string][] = [];
let k = 0;
for (const c of cats) for (let i = 0; i < c.n; i++, k++) {
  athletes.push({ ...blankAthlete(`a${k}`), name: `選手${k}`, club: `道場${Math.floor(rand() * 25)}`, nat: pick(ATH_NATS), region: '' });
  entries.push({ id: `e${k}`, event: c.event, type: 'single' as const, athleteIds: [`a${k}`], label: '', categoryHint: '', withdrawn: false });
  assign.push([`e${k}`, c.id]);
}
cfDo({ t: 'import', source: 'sim', athletes, entries });
cfDo({ t: 'assign', changes: assign });
const athleteMap = new Map(cf.athletes.map(a => [a.id, a]));
for (const c of cf.categories) {
  const es = cf.entries.filter(e => cf.assigned[e.id] === c.id);
  cfDo({ t: 'draw', categoryId: c.id, draw: { ...makeDraw(c, es, [], athleteMap, rand), locked: true } });
}
{ const M = buildModel(cf, 'd1'); cfDo({ t: 'plan', dayId: 'd1', plan: { courts: toIds(M, quickPlan(M)), how: 'auto' } }); }

// ---------------------------------------------------------------- Referee Flow
const REF_NATS = ['JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'JPN', 'KOR', 'KOR', 'KOR', 'CHN', 'CHN', 'TPE', 'TPE', 'USA', 'USA', 'FRA', 'GER', 'BRA', 'IRI', 'THA', 'PHI', 'VIE', 'MAS', 'INA', 'AUS', 'CAN', 'ESP', 'ITA', 'GBR', 'MEX', 'TUR', 'EGY', 'JOR', 'UZB', 'KAZ', 'MGL'];
let rf: State = initialState();
let chairActs = 0;
const rfDo = (a: Action, chair = false) => {
  if (check(rf, a) || (chair && live.manualRefusal(a))) return false;
  rf = apply(rf, a);
  if (chair) chairActs++;
  return true;
};
rfDo({ t: 'settings', settings: { ...DEFAULT_SETTINGS, name: 'sim', poomsae: true, ...(MODE === 'court' ? { kind: 'open', mode: 'court', conds: OPEN_CONDS, poomsaeBy: 'court' } : {}) } });
rfDo({ t: 'refereesAdded', source: 'sim', referees: REF_NATS.map((nat, i) => ({ ...blankReferee(`r${i}`, i + 1), name: `R${i + 1}`, nat, club: i % 9 === 0 ? `道場${i % 25}` : '' })) });
// One referee is away from 12:00 to 13:00 (from the roster).
rf = apply(rf, { t: 'referee', referee: { ...rf.referees.find(r => r.id === 'r5')!, away: [{ dayId: rf.days[0].id, from: '12:00', to: '13:00' }] } });
rfDo({ t: 'link', link: { kind: 'courtflow', url: 'http://cf' } });
if (MODE === 'court') {
  const a = splitTeams(rf.referees, COURTS);
  // At 13:00 courts 1 and 2 swap teams, and one referee moves from court 3 to court 4.
  const b = [a[1], a[0], a[2].slice(1), [...a[3], a[2][0]]];
  rfDo({ t: 'teams', plans: [{ id: 'am', from: 0, courts: a }, { id: 'pm', from: H(13), courts: b }] });
}

// ---------------------------------------------------------------- the clock, the network, the loop
let now = H(8, 50);
let outage = false;
const get = async (url: string) => {
  if (outage) throw new Error('unreachable');
  const n = Number(new URL(url).searchParams.get('n'));
  const body = JSON.parse(JSON.stringify({ app: 'sim', file: 'sim.jsonl', rev: 0, now, practice: false, ...refereeFeed(cf, TODAY, now, n) }));
  return { status: 200, json: async () => body };
};
let pushes = 0;
const newLive = () => new Live(() => rf, a => rfDo(a), () => { pushes++; }, { get, now: () => now });
let live = newLive();

// What happened, for the checks.
const firstPanel = new Map<string, { panel: Panel; at: number }>();
const chairChanged = new Set<string>();
const fought = new Map<string, { court: number; start: number; end: number; panel: Panel | null; confirmedAt: number | null; label: string; sides: string[] }>();
const problems: string[] = [];
const note = (s: string) => { if (problems.length < 60) problems.push(`${clock(now)} ${s}`); };
let maxTick = 0, waits = 0, alertsSeen = 0, unfixed = 0, handovers = 0, byHand = 0;
const alertKinds = new Map<string, number>(), seenAlert = new Set<string>();
const absentAt = new Map<string, [number, number]>(); // referee -> [from, to) not to be newly confirmed

type Running = { id: string; start: number; end: number; perf?: string[] };
const running: (Running | null)[] = Array.from({ length: COURTS }, () => null);
const dur = () => (rand() < 0.05 ? 900 + rand() * 600 : 300 + rand() * 300);

async function step() {
  // Scripted events.
  if (now === H(10, 30)) { rfDo({ t: 'presence', ref: 'r20', presence: 'break', at: now }, true); absentAt.set('r20', [H(10, 30), H(11)]); }
  if (now === H(11)) rfDo({ t: 'presence', ref: 'r20', presence: 'in', at: now }, true);
  if (now === H(11, 30)) outage = true;
  if (now === H(11, 50)) outage = false;
  if (now === H(13)) { rfDo({ t: 'presence', ref: 'r30', presence: 'out', at: now }, true); absentAt.set('r30', [H(13), H(24)]); }
  if (now === H(14)) live = newLive(); // Referee Flow restarted
  absentAt.set('r5', [H(12), H(13)]);

  const t0 = performance.now();
  await live.tick();
  maxTick = Math.max(maxTick, performance.now() - t0);

  // A time conflict may trigger a recorded substitution before the bout, never mid-bout.
  for (const r of running) if (r && fought.get(r.id)?.panel && !rf.confirmed[r.id]) note(`${r.id}: running bout lost its panel`);
  for (const [id, c] of Object.entries(rf.confirmed)) {
    if (!firstPanel.has(id)) {
      firstPanel.set(id, { panel: { ...c.panel }, at: now });
      for (const [slot, r] of Object.entries(c.panel)) {
        // On a break or gone: not confirmed meanwhile. Away by the roster: not for bouts in that time.
        const ab = r && absentAt.get(r);
        if (ab && r !== 'r5' && now >= ab[0] && now < ab[1]) note(`${c.label} ${slot} confirmed with ${r} while on a break or gone`);
        if (r === 'r5' && c.start < H(13) && c.end > H(12)) note(`${c.label} ${slot} confirmed with r5, away then`);
      }
    } else {
      const previous = firstPanel.get(id)!;
      const changes = Object.keys(previous.panel).filter(slot => previous.panel[slot] !== c.panel[slot]);
      if (changes.length) {
        if (fought.has(id)) note(`${c.label}: panel changed after start`);
        if (changes.some(slot => !c.changed.includes(slot))) note(`${c.label}: unmarked panel change`);
        previous.panel = { ...c.panel };
      }
    }
  }

  // The chair: a slot with a "must" problem in a bout on now or next is given to the first free referee,
  // one change at a time, the plan worked out again after each (as on the screen).
  const tried = new Set<string>();
  for (let guard = 0; guard < 20; guard++) {
    const p = live.plan!;
    const hit = p.courts.flat().flatMap(v => (v.status === 'confirmed' && v.index <= 1 ? v.issues.filter(i => !i.soft && i.slot).map(i => ({ v, i })) : []))
      .find(({ v, i }) => !tried.has(`${v.bout.id}|${i.slot}`));
    if (!hit) break;
    const { v, i: is } = hit;
    tried.add(`${v.bout.id}|${is.slot}`);
    alertsSeen++;
    const key = `${v.bout.id}|${is.slot}|${is.code}`;
    if (!seenAlert.has(key)) { seenAlert.add(key); alertKinds.set(is.code, (alertKinds.get(is.code) ?? 0) + 1); }
    const opt = slotOptions(rf, live.feed, p, v.bout.id, is.slot!).find(o => !o.issues.length);
    if (process.env.DEBUG) console.log(clock(now), 'alert', v.bout.label, is.slot, is.code, v.panel[is.slot!], '->', opt?.ref.id ?? 'none');
    if (opt && rfDo({ t: 'slot', bout: v.bout.id, slot: is.slot!, ref: opt.ref.id }, true)) {
      chairChanged.add(v.bout.id); firstPanel.set(v.bout.id, { panel: { ...rf.confirmed[v.bout.id].panel }, at: now });
      live.refresh();
    } else unfixed++;
  }
  const plan = live.plan!;
  // Court Flow out of reach: the chair confirms by hand the bouts about to start (the 確定する button).
  // The chair sees what is being fought: on each court, while fewer than `confirmAt` confirmed bouts are left
  // to fight, the next proposal is confirmed.
  if (!live.feed.ok) {
    live.plan!.courts.forEach(list => {
      const left = () => live.plan!.courts[list[0]?.bout.court ?? 0].filter(v => v.status === 'confirmed' && fought.get(v.bout.id)?.end !== undefined ? fought.get(v.bout.id)!.end === Infinity : v.status === 'confirmed').length;
      while (left() < rf.settings.confirmAt) {
        const v = live.plan!.courts[list[0]?.bout.court ?? 0].find(x => x.status === 'proposed');
        if (!v || !rfDo({ t: 'confirmed', bout: v.bout.id, info: confirmInfo(v, { day: live.feed.day, now }) }, true)) break;
        byHand++; live.refresh();
      }
    });
  }
  // Scripted chair choices: at 10:00 a pin on court 3's fifth bout; at 10:10 a change on court 2's second.
  if (now === H(10)) { const v = plan.courts[2][4]; if (v && v.status === 'proposed') rfDo({ t: 'slot', bout: v.bout.id, slot: 'J1', ref: 'r43' }, true); }
  if (now === H(10, 10)) {
    const v = plan.courts[1][1];
    const o = v && v.status === 'confirmed' ? slotOptions(rf, live.feed, plan, v.bout.id, 'J2').find(x => !x.issues.length) : null;
    if (v && o && rfDo({ t: 'slot', bout: v.bout.id, slot: 'J2', ref: o.ref.id }, true)) { chairChanged.add(v.bout.id); firstPanel.set(v.bout.id, { panel: { ...rf.confirmed[v.bout.id].panel }, at: now }); }
  }

  // Court Flow: each court's first bout is fought; when it ends its result goes in.
  const feed = refereeFeed(cf, TODAY, now, 2);
  for (let c = 0; c < COURTS; c++) {
    const first = feed.items.find(i => i.court === c);
    let r = running[c];
    if (!first) { running[c] = null; continue; }
    if (!r || r.id !== first.id) {
      if (first.event === 'K' && first.sides.some(x => !x.entry)) { waits++; continue; } // waiting for a bout elsewhere
      if (now < first.start - 600) continue; // not before its time
      r = running[c] = { id: first.id, start: now, end: now + (first.event === 'P' ? 150 : dur()), perf: first.performers };
      const conf = rf.confirmed[first.id];
      if (!conf) note(`${first.label} starts without a confirmed panel${live.feed.ok ? '' : ` (on screen for court ${c + 1}: ${live.plan!.courts[c]?.map(v => `${v.bout.label}${v.status === 'confirmed' ? '*' : ''}${fought.get(v.bout.id)?.end === Infinity ? '(now)' : fought.has(v.bout.id) ? '(done)' : ''}`).join(' ')})`}`);
      fought.set(first.id, { court: c, start: now, end: Infinity, panel: conf ? { ...conf.panel } : null, confirmedAt: firstPanel.get(first.id)?.at ?? null, label: first.label, sides: first.sides.map(x => x.entry!) });
      // Rules, with the real competitors.
      if (conf) {
        const nats = (ids: string[]) => ids.flatMap(id => feed.competitors[id]?.nats ?? []);
        const aNats = first.event === 'K' && rf.settings.conds.natAthlete === 'must' ? nats(first.sides.map(x => x.entry!)) : [];
        const ps = Object.entries(conf.panel);
        for (const [slot, id] of ps) {
          if (!id) { if (!standbySlot(slot)) note(`${first.label} ${slot} empty`); continue; }
          const n = rf.referees.find(x => x.id === id)!.nat;
          if (scoringSlot(slot) && aNats.includes(n)) note(`${first.label} ${slot} ${id} same nationality as a competitor (${n})`);
          if (rf.settings.conds.natPanel === 'must' && scoringSlot(slot) && !standbySlot(slot) && ps.some(([o, x]) => o !== slot && x && scoringSlot(o) && !standbySlot(o) && rf.referees.find(y => y.id === x)!.nat === n)) note(`${first.label} ${slot} same nationality in the panel (${n})`);
        }
        if (MODE === 'court') {
          // The team in force at the bout's planned start; while teams change, the court's earlier team may fill in.
          const plan = teamsAt(rf.teams, conf.start);
          const tm = plan?.courts[c] ?? [];
          const before = plan ? teamsAt(rf.teams.filter(p => p.from < plan.from), conf.start)?.courts[c] ?? [] : [];
          for (const id of Object.values(conf.panel)) {
            if (!id || tm.includes(id) || chairChanged.has(first.id)) continue;
            if (before.includes(id)) handovers++; else note(`${first.label}: ${id} not in court ${c + 1}'s team`);
          }
        }
      }
    }
    if (now >= r.end) {
      if (first.event === 'K') {
        cfDo({ t: 'result', categoryId: first.catId, bout: first.id.split('|')[1], result: { winner: pick(first.sides.map(x => x.entry!)), method: 'pts', score: '2-1', at: now } });
        fought.get(first.id)!.end = now;
        running[c] = null;
      } else {
        const next = performers(cf, first.catId).find(id => !cf.scores[first.catId]?.[id]);
        if (next) cfDo({ t: 'score', categoryId: first.catId, entryId: next, score: Math.round((6 + rand() * 3) * 100) / 100, at: now });
        r.end = now + 150;
        if (!performers(cf, first.catId).some(id => !cf.scores[first.catId]?.[id])) { fought.get(first.id)!.end = now; running[c] = null; }
      }
    }
  }
}

const started = performance.now();
while (now < H(21)) {
  await step();
  now += 20;
  const left = refereeFeed(cf, TODAY, now, 1).items.length;
  if (!left) break;
}
// A few more ticks so the last results are seen.
for (let i = 0; i < 3; i++) { now += 20; await step(); }

// ---------------------------------------------------------------- after the day
const end = now;
const out: string[] = [];
const all = [...fought.values()];
const bouts = all.length;
out.push(`mode ${MODE}, seed ${process.argv[3] ?? 1}: ${bouts} bouts/groups on ${COURTS} courts, 09:00–${clock(end)}, ${rf.referees.length} referees`);
out.push(`ticks: max ${maxTick.toFixed(1)} ms; pushes ${pushes}; waits for another court ${waits} steps; whole run ${((performance.now() - started) / 1000).toFixed(1)} s`);

// Every fought bout ended in Referee Flow too, and nothing else did.
const notDone = [...fought.entries()].filter(([id, b]) => b.end !== Infinity && rf.confirmed[id] && rf.confirmed[id].done === null).map(([, b]) => b.label);
const doneIds = Object.entries(rf.confirmed).filter(([, c]) => c.done !== null).map(([id]) => id);
const wrongDone = doneIds.filter(id => !fought.has(id) || fought.get(id)!.end === Infinity);
out.push(`ended in Referee Flow: ${doneIds.length} of ${bouts} fought; not marked ended: ${notDone.length} ${notDone.join(' ')}; marked ended but not fought: ${wrongDone.length}`);
const open = Object.entries(rf.confirmed).filter(([, c]) => c.done === null).map(([, c]) => c.label);
if (open.length) out.push(`still open at the end: ${open.join(' ')}`);

// Confirmed ahead of time.
const leads = all.filter(b => b.confirmedAt !== null).map(b => (b.start - b.confirmedAt!) / 60).sort((a, b) => a - b);
out.push(`confirmed before the bout started: ${leads.length}/${bouts}; lead min ${leads[0]?.toFixed(0)} / median ${leads[Math.floor(leads.length / 2)]?.toFixed(0)} min`);

// Nobody on two courts at once, or without time to move (from the real times).
const byRef = new Map<string, { c: number; s: number; e: number; l: string }[]>();
for (const b of all) for (const id of Object.values(b.panel ?? {})) if (id) byRef.set(id, [...(byRef.get(id) ?? []), { c: b.court, s: b.start, e: b.end, l: b.label }]);
let clashes = 0, tight = 0;
for (const [id, xs] of byRef) for (const a of xs) for (const b of xs) {
  if (a === b || a.c === b.c || a.s > b.s) continue;
  if (a.e > b.s) { clashes++; note(`${id} on ${a.l} [${clock(a.s)}-${a.e === Infinity ? '∞' : clock(a.e)}] and ${b.l} [${clock(b.s)}-${b.e === Infinity ? '∞' : clock(b.e)}] at once`); } else if (b.s - a.e < rf.settings.moveMin * 60) tight++;
}
out.push(`on two courts at once: ${clashes}; less than ${rf.settings.moveMin} min to move: ${tight}`);

// Fairness, from Referee Flow's own counts.
const counts = refereeCounts(rf);
const here = rf.referees.filter(r => r.id !== 'r30');
const n = here.map(r => counts[r.id].done);
out.push(`bouts per referee (here all day): min ${Math.min(...n)} max ${Math.max(...n)} mean ${(n.reduce((a, b) => a + b, 0) / n.length).toFixed(1)}`);
const jpn = here.filter(r => r.nat === 'JPN').map(r => counts[r.id].done), other = here.filter(r => r.nat !== 'JPN').map(r => counts[r.id].done);
out.push(`  JPN referees mean ${(jpn.reduce((a, b) => a + b, 0) / jpn.length).toFixed(1)}, others ${(other.reduce((a, b) => a + b, 0) / other.length).toFixed(1)}`);
let maxRow = 0;
for (const v of live.plan!.courts.flat()) for (const x of Object.values(v.inRow)) maxRow = Math.max(maxRow, x);
const perCourt = [...Array(COURTS).keys()].map(c => {
  const seq = all.filter(b => b.court === c).sort((a, b) => a.start - b.start);
  let best = 0;
  const run = new Map<string, number>();
  for (const b of seq) {
    const ids = new Set(Object.entries(b.panel ?? {}).filter(([o, x]) => x && !standbySlot(o)).map(([, x]) => x!));
    for (const id of [...run.keys()]) if (!ids.has(id)) run.delete(id);
    for (const id of ids) { run.set(id, (run.get(id) ?? 0) + 1); best = Math.max(best, run.get(id)!); }
  }
  return best;
});
out.push(`most bouts in a row on one court: ${perCourt.join(' / ')}`);
out.push(`the chair acted ${chairActs} times (scripted ones included); alerts on bouts on now or next: ${alertsSeen}, with nobody free to put in: ${unfixed}`);
if (MODE === 'court') out.push(`places filled by the court's morning team while its afternoon team was still busy: ${handovers}`);
out.push(`confirmed by hand while Court Flow was out of reach: ${byHand}`);
out.push(`different alerts by kind: ${[...alertKinds].map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
const released = Object.keys(rf.confirmed).length;
out.push(`problems (${problems.length}):`);
for (const p of problems) out.push(`  ${p}`);
console.log(out.join('\n'));
