import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDay, type BoutView } from './engine.ts';
import { emptyFeed, readCourtFlowFeed, type Competitor, type DayBout, type Feed } from './feed.ts';
import { blankReferee, type Referee } from './referees.ts';
import { apply, initialState, type Action, type State } from './state.ts';
import { DEFAULT_SETTINGS, type Settings } from './settings.ts';
import { scoringSlot, standbySlot } from './panel.ts';

const NATS = ['JPN', 'KOR', 'CHN', 'TPE', 'USA', 'FRA', 'GER', 'BRA', 'IRI', 'THA', 'MEX', 'ESP', 'GBR', 'ITA', 'TUR', 'AUS', 'CAN', 'PHI', 'VIE', 'MGL'];

function state(n: number, settings: Partial<Settings> = {}, more: Action[] = []): State {
  const refs: Referee[] = Array.from({ length: n }, (_, i) => ({ ...blankReferee(`r${i}`, i + 1), name: `R${i + 1}`, nat: NATS[i % NATS.length] }));
  let s = apply(initialState(), { t: 'settings', settings: { ...DEFAULT_SETTINGS, ...settings } });
  s = apply(s, { t: 'refereesAdded', source: 't', referees: refs });
  for (const a of more) s = apply(s, a);
  return s;
}

const comp = (nat: string, club = ''): Competitor => ({ name: nat, nats: nat ? [nat] : [], clubs: club ? [club] : [], regions: [] });

/** `courts` courts, `per` bouts each, 8 minutes apart from 9:00; sides known, from the nationalities given. */
function feed(courts: number, per: number, sideNats: (c: number, k: number) => [string, string]): Feed {
  const items: DayBout[] = [];
  const competitors: Record<string, Competitor> = {};
  for (let c = 0; c < courts; c++) for (let k = 0; k < per; k++) {
    const [a, b] = sideNats(c, k);
    const ea = `e${c}-${k}a`, eb = `e${c}-${k}b`;
    competitors[ea] = comp(a); competitors[eb] = comp(b);
    items.push({ id: `cat${c}|b${k}`, court: c, no: k + 1, label: `${c + 1}-${k + 1}`, event: 'K', catId: `cat${c}`, catName: `C${c}`, round: 'R16',
      start: 9 * 3600 + k * 480, end: 9 * 3600 + (k + 1) * 480, sides: [{ entry: ea, possible: [ea] }, { entry: eb, possible: [eb] }] });
  }
  return { ...emptyFeed('courtflow'), ok: true, day: { id: 'd1', date: '', n: 1 }, courts, now: 9 * 3600, items, competitors };
}

const natOf = (s: State, id: string | null) => s.referees.find(r => r.id === id)?.nat ?? '';
const all = (p: ReturnType<typeof planDay>): BoutView[] => p.courts.flat();

test('every slot is filled, nobody twice in a bout, and nationality is kept apart (official)', () => {
  const s = state(60);
  const f = feed(4, 5, (c, k) => [NATS[(c + k) % 20], NATS[(c * 3 + k + 5) % 20]]);
  const p = planDay(s, f);
  assert.equal(all(p).length, 20);
  for (const v of all(p)) {
    const ids = Object.values(v.panel);
    assert.deepEqual(Object.keys(v.panel), ['CR', 'J1', 'J2', 'J3', 'TA', 'RJ']);
    assert.ok(ids.every(x => x), `${v.bout.label} has an empty slot`);
    assert.equal(new Set(ids).size, ids.length);
    const athleteNats = v.bout.sides.map(x => f.competitors[x.entry!].nats[0]);
    for (const [slot, id] of Object.entries(v.panel)) {
      if (scoringSlot(slot)) assert.ok(!athleteNats.includes(natOf(s, id)), `${v.bout.label} ${slot}`);
    }
    const scoring = Object.entries(v.panel).filter(([o]) => scoringSlot(o)).map(([, id]) => natOf(s, id));
    assert.equal(new Set(scoring).size, scoring.length, `${v.bout.label}: panel nationalities`);
    assert.deepEqual(v.issues, []);
  }
  // The first three on each court are to be confirmed.
  assert.equal(p.toConfirm.length, 12);
});

test('nobody is on two courts at once, with time to move', () => {
  const s = state(40);
  const p = planDay(s, feed(4, 5, () => ['', '']));
  const by = new Map<string, BoutView[]>();
  for (const v of all(p)) for (const id of Object.values(v.panel)) if (id) by.set(id, [...(by.get(id) ?? []), v]);
  for (const [id, vs] of by) {
    for (const a of vs) for (const b of vs) {
      if (a === b || a.bout.court === b.bout.court) continue;
      const gap = a.bout.end <= b.bout.start ? b.bout.start - a.bout.end : a.bout.start - b.bout.end;
      assert.ok(gap >= 120, `${id}: ${a.bout.label} and ${b.bout.label}`);
    }
  }
});

test('work is spread evenly', () => {
  const s = state(48);
  const p = planDay(s, feed(4, 5, () => ['', '']));
  const counts = s.referees.map(r => p.load[r.id]?.proposed ?? 0);
  // 20 bouts × 6 = 120 places over 48 referees: 2 or 3 each.
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, counts.join(','));
});

test('an unknown side is kept apart from everyone who may come', () => {
  const s = state(30);
  const f = feed(1, 2, () => ['JPN', 'KOR']);
  // The second bout: the winner of a bout between a CHN and a USA competitor, against a known FRA one.
  f.competitors.x1 = comp('CHN'); f.competitors.x2 = comp('USA');
  f.items[1].sides = [{ entry: null, possible: ['x1', 'x2'] }, f.items[1].sides[1]];
  f.items[1].sides[1] = { entry: 'fra', possible: ['fra'] };
  f.competitors.fra = comp('FRA');
  const v = planDay(s, f).courts[0][1];
  for (const [slot, id] of Object.entries(v.panel)) if (scoringSlot(slot)) assert.ok(!['CHN', 'USA', 'FRA'].includes(natOf(s, id)), slot);
});

test('a slot nobody can take stays empty and is reported', () => {
  // Five referees for a six-person panel.
  const p = planDay(state(5), feed(1, 1, () => ['', '']));
  const v = p.courts[0][0];
  assert.equal(Object.values(v.panel).filter(x => x === null).length, 1);
  assert.deepEqual(v.issues.map(i => i.code), ['empty']);
  assert.deepEqual(p.toConfirm, []);
});

test('only standby may be vacant; a pinned clash cannot auto-confirm', () => {
  const f = feed(2, 1, () => ['', '']);
  const s = state(14, {}, f.items.map(b => ({ t: 'slot', bout: b.id, slot: 'CR', ref: 'r0' })));
  assert.equal(planDay(s, f).toConfirm.length, 0);
  const p = feed(1, 1, () => ['', '']);
  p.items[0].event = 'P';
  const plan = planDay(state(3, { poomsae: true, panel: 3, standby: 1 }), p);
  assert.equal(plan.toConfirm.length, 1);
  assert.equal(plan.toConfirm[0].info.panel.S1, null);
});

test('a conflicting pin blocks the proposal without flagging the referee already on court', () => {
  const f = feed(2, 1, () => ['', '']);
  let s = state(14);
  const [first] = planDay(s, f).toConfirm;
  s = apply(s, { t: 'confirmed', ...first });
  s = apply(s, { t: 'slot', bout: f.items[1].id, slot: 'CR', ref: first.info.panel.CR });
  const p = planDay(s, f);
  assert.deepEqual(p.courts[0][0].issues, []);
  assert.ok(p.courts[1][0].issues.some(i => i.code === 'time' && i.slot === 'CR'));
  assert.deepEqual(p.toConfirm, []);
});

test('confirmed panels are kept, pins are kept, and breaks are taken into account', () => {
  const f = feed(1, 4, () => ['', '']);
  let s = state(30);
  const first = planDay(s, f);
  const c0 = first.toConfirm[0];
  s = apply(s, { t: 'confirmed', bout: c0.bout, info: c0.info });
  const cr = c0.info.panel.CR!;
  // The CR of the confirmed bout goes on a break: the panel stays, with an issue.
  s = apply(s, { t: 'presence', ref: cr, presence: 'break', at: 0 });
  // The chair pins someone as CR of the last bout.
  s = apply(s, { t: 'slot', bout: 'cat0|b3', slot: 'CR', ref: 'r29' });
  const p = planDay(s, f);
  const [v0, , , v3] = p.courts[0];
  assert.equal(v0.status, 'confirmed');
  assert.deepEqual(v0.panel, c0.info.panel);
  assert.deepEqual(v0.issues, [{ slot: 'CR', code: 'break', soft: false }]);
  assert.equal(v3.panel.CR, 'r29');
  assert.deepEqual(v3.pinned, ['CR']);
  for (const v of p.courts[0].slice(1)) assert.ok(!Object.values(v.panel).includes(cr));
  // Already confirmed: not to be confirmed again.
  assert.ok(!p.toConfirm.some(x => x.bout === c0.bout));
});

test('court teams: each court is filled from its own team', () => {
  const s0 = state(16, { mode: 'court', conds: { natAthlete: 'off', natPanel: 'off', clubAthlete: 'off', regionAthlete: 'off' } });
  // Before the chair has made the teams, nothing is confirmed.
  assert.deepEqual(planDay(s0, feed(2, 3, () => ['', ''])).toConfirm, []);
  const ids = s0.referees.map(r => r.id);
  const s = apply(s0, { t: 'teams', plans: [{ id: 'p1', from: 0, courts: [ids.slice(0, 8), ids.slice(8)] }] });
  const p = planDay(s, feed(2, 3, () => ['', '']));
  for (const v of p.courts[0]) for (const id of Object.values(v.panel)) assert.ok(ids.slice(0, 8).includes(id!));
  for (const v of p.courts[1]) for (const id of Object.values(v.panel)) assert.ok(ids.slice(8).includes(id!));
  assert.equal(p.toConfirm.length, 6);
});

test('poomsae: a standby judge swaps in for a judge sharing a performer’s nationality', () => {
  // Six referees, one JPN. Left alone, the app keeps the JPN judge off the panel (no swap needed);
  // here the chair has put them on it.
  const refs = ['JPN', 'KOR', 'CHN', 'USA', 'FRA', 'GER'];
  let s = state(0, { kyorugi: false, poomsae: true, panel: 5, standby: 1 });
  s = apply(s, { t: 'refereesAdded', source: 't', referees: refs.map((nat, i) => ({ ...blankReferee(`p${i}`, i + 1), name: nat, nat })) });
  const f: Feed = { ...emptyFeed('courtflow'), ok: true, day: { id: 'd1', date: '', n: 1 }, courts: 1, now: 9 * 3600,
    items: [{ id: 'pc|g', court: 0, no: 1, label: '1-1', event: 'P', catId: 'pc', catName: 'P', round: 'P', start: 9 * 3600, end: 10 * 3600, sides: [], performers: ['m1', 'm2'] }],
    competitors: { m1: comp('BRA'), m2: comp('JPN') } };
  const free = planDay(s, f).courts[0][0];
  assert.ok(!Object.entries(free.panel).some(([o, x]) => !standbySlot(o) && x === 'p0'));
  assert.deepEqual(free.swaps, []);
  s = apply(s, { t: 'slot', bout: 'pc|g', slot: 'P1', ref: 'p0' });
  const v = planDay(s, f).courts[0][0];
  assert.deepEqual(Object.keys(v.panel), ['PR', 'P1', 'P2', 'P3', 'P4', 'S1']);
  const standby = v.panel.S1!;
  const jpn = 'p0';
  // The JPN referee is not the standby (a standby must be able to swap in for the JPN performer).
  assert.notEqual(standby, jpn);
  assert.deepEqual(v.swaps, [{ entry: 'm2', out: jpn, in: standby }]);
  assert.deepEqual(v.issues, []);
  assert.ok(Object.entries(v.panel).filter(([o]) => !standbySlot(o)).every(([, x]) => x));
});

test('Court Flow’s reply is read defensively', () => {
  assert.equal(readCourtFlowFeed(null, 0), null);
  assert.equal(readCourtFlowFeed({ items: 'x' }, 0), null);
  const f = readCourtFlowFeed({ now: 100, courts: 2, day: { id: 'd1', date: '2027-03-06', n: 1 }, file: 'x.jsonl',
    items: [{ id: 'a|b', court: 1, no: 3, start: 1, end: 2, sides: [{ entry: 'e1', possible: ['e1'] }, { possible: 'bad' }] }, { id: 5 }],
    competitors: { e1: { name: 'A', nats: ['JPN', 3], clubs: null } } }, 7)!;
  assert.equal(f.items.length, 1);
  assert.equal(f.items[0].label, '2-3');
  assert.deepEqual(f.items[0].sides[1], { entry: null, possible: [] });
  assert.deepEqual(f.competitors.e1, { name: 'A', nats: ['JPN'], clubs: [], regions: [] });
  assert.equal(f.error, null);
});

test('a poomsae standby judge sits at the court: not placed on another court meanwhile', () => {
  let s = state(0, { kyorugi: true, poomsae: true, panel: 3, standby: 1, judges: 1, ta: 0, rj: 0, conds: { natAthlete: 'off', natPanel: 'off', clubAthlete: 'off', regionAthlete: 'off' } });
  // Six referees: four for the poomsae group (3 + standby), and two more than a kyorugi bout of CR + J1 needs.
  s = apply(s, { t: 'refereesAdded', source: 't', referees: Array.from({ length: 6 }, (_, i) => ({ ...blankReferee(`q${i}`, i + 1), name: `Q${i}` })) });
  const f: Feed = { ...emptyFeed('courtflow'), ok: true, day: { id: 'd1', date: '', n: 1 }, courts: 2, now: 9 * 3600,
    items: [
      { id: 'p|g', court: 0, no: 1, label: '1-1', event: 'P', catId: 'p', catName: 'P', round: 'P', start: 9 * 3600, end: 10 * 3600, sides: [], performers: ['m1'] },
      { id: 'k|b', court: 1, no: 1, label: '2-1', event: 'K', catId: 'k', catName: 'K', round: 'F', start: 9 * 3600, end: 9 * 3600 + 480, sides: [] },
    ], competitors: { m1: comp('') } };
  // The group is confirmed; its standby judge has judged nothing, so is the least loaded of all.
  s = apply(s, { t: 'confirmed', bout: 'p|g', info: { court: 0, label: '1-1', catName: 'P', round: 'P', event: 'P', start: 9 * 3600, end: 10 * 3600, dayN: 1,
    panel: { PR: 'q0', P1: 'q1', P2: 'q2', S1: 'q3' }, at: 0, done: null, changed: [] } });
  const k = planDay(s, f).courts[1][0];
  assert.deepEqual(Object.values(k.panel).sort(), ['q4', 'q5']);
});

test('court teams changing at a time: the court’s earlier team fills in while the new one is still busy', () => {
  const s0 = state(12, { mode: 'court', judges: 3, ta: 1, rj: 1, conds: { natAthlete: 'off', natPanel: 'off', clubAthlete: 'off', regionAthlete: 'off' } });
  const A = s0.referees.slice(0, 6).map(r => r.id), B = s0.referees.slice(6).map(r => r.id);
  let s = apply(s0, { t: 'teams', plans: [{ id: 'am', from: 0, courts: [A, B] }, { id: 'pm', from: 9 * 3600 + 1800, courts: [B, A] }] });
  // Court 2's last morning bout, confirmed with team B, runs late past the change.
  const f = feed(2, 1, () => ['', '']);
  f.items[0] = { ...f.items[0], start: 9 * 3600 + 1800, end: 9 * 3600 + 2280 };
  f.items[1] = { ...f.items[1], start: 9 * 3600 + 1500, end: 9 * 3600 + 2100 };
  s = apply(s, { t: 'confirmed', bout: f.items[1].id, info: { court: 1, label: '2-1', catName: 'C', round: 'F', event: 'K', start: f.items[1].start, end: f.items[1].end, dayN: 1,
    panel: { CR: B[0], J1: B[1], J2: B[2], J3: B[3], TA: B[4], RJ: B[5] }, at: 0, done: null, changed: [] } });
  const v = planDay(s, f).courts[0][0];
  // Team B (court 1's afternoon team) is busy: team A stays on until it is free, and each place says so.
  assert.deepEqual(Object.values(v.panel).sort(), [...A].sort());
  assert.ok(v.issues.length === 6 && v.issues.every(i => i.code === 'team' && i.soft));
});
