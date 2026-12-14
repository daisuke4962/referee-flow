import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessBoutMapping, readBoutSheet, readTime } from './boutSheet.ts';
import { refereeCounts } from './counts.ts';
import { splitTeams, type Confirmed } from './panel.ts';
import { blankReferee } from './referees.ts';
import { apply, check, initialState, replay, type Action, type State } from './state.ts';

const NATS = ['JPN', 'KOR', 'CHN', 'USA'];
function base(n = 8): State {
  return apply(initialState(), { t: 'refereesAdded', source: 't', referees: Array.from({ length: n }, (_, i) => ({ ...blankReferee(`r${i}`, i + 1), name: `R${i}`, nat: NATS[i % 4] })) });
}
const info = (panel: Confirmed['panel'], over: Partial<Confirmed> = {}): Confirmed => ({
  court: 0, label: '1-1', catName: 'C', round: 'F', event: 'K', start: 36000, end: 36480, dayN: 1, panel, at: 35000, done: null, changed: [], ...over,
});
const run = (s: State, ...as: Action[]) => as.reduce((x, a) => { const r = check(x, a); assert.equal(r, null, `${a.t}: ${JSON.stringify(r)}`); return apply(x, a); }, s);

test('a confirmed panel is changed slot by slot, and the change is marked', () => {
  let s = run(base(), { t: 'confirmed', bout: 'b1', info: info({ CR: 'r0', J1: 'r1', J2: 'r2' }) });
  // The same referee twice in a panel is refused.
  assert.deepEqual(check(s, { t: 'slot', bout: 'b1', slot: 'J1', ref: 'r0' })?.detail, ['ref:twice']);
  // A swap is one action. Even a failed or interrupted request cannot leave a hole.
  assert.ok(check(s, { t: 'slot', bout: 'b1', slot: 'CR', ref: null }));
  assert.ok(check(s, { t: 'slot', bout: 'b1', slot: 'CR', ref: 'r1', swapWith: 'J2' }));
  s = run(s, { t: 'slot', bout: 'b1', slot: 'CR', ref: 'r1', swapWith: 'J1' });
  assert.deepEqual(s.confirmed.b1.panel, { CR: 'r1', J1: 'r0', J2: 'r2' });
  assert.deepEqual([...s.confirmed.b1.changed].sort(), ['CR', 'J1']);
  // Unpinning is for proposals only.
  assert.ok(check(s, { t: 'slot', bout: 'b1', slot: 'CR', ref: null, unpin: true }));
  // A referee in a confirmed panel cannot be taken off the roster.
  assert.deepEqual(check(s, { t: 'refereeRemoved', id: 'r0' })?.detail, ['ref:inPanel']);
  // Ended, then not again.
  s = run(s, { t: 'done', bouts: ['b1'], at: 37000 });
  assert.equal(s.confirmed.b1.done, 37000);
  assert.ok(check(s, { t: 'done', bouts: ['b1'], at: 1 }));
});

test('old records with vacancies and three-step swaps still replay', () => {
  const a: Action = { t: 'confirmed', bout: 'old', info: info({ CR: null, J1: 'r1' }) };
  assert.ok(check(base(), a));
  const { state, skipped } = replay([
    { t: 'refereesAdded', source: 'test', referees: base().referees }, a,
    { t: 'slot', bout: 'old', slot: 'J1', ref: null },
    { t: 'slot', bout: 'old', slot: 'CR', ref: 'r1' },
    { t: 'slot', bout: 'old', slot: 'J1', ref: 'r0' },
    { t: 'done', bouts: ['old'], at: 37000 },
  ]);
  assert.equal(skipped, 0);
  assert.deepEqual(state.confirmed.old.panel, { CR: 'r1', J1: 'r0' });
  assert.equal(state.confirmed.old.done, 37000);
});

test('pins, presence and teams; removing a referee clears them', () => {
  let s = run(base(), { t: 'slot', bout: 'x', slot: 'CR', ref: 'r3' }, { t: 'presence', ref: 'r3', presence: 'break', at: 100 },
    { t: 'teams', plans: [{ id: 'a', from: 0, courts: [['r3', 'r1'], ['r2']] }] });
  assert.deepEqual(s.pins.x, { CR: 'r3' });
  assert.ok(check(s, { t: 'teams', plans: [{ id: 'a', from: 0, courts: [['r3'], ['r3']] }] }), 'twice in teams');
  assert.ok(check(s, { t: 'presence', ref: 'r3', presence: 'gone' as never, at: 1 }));
  s = run(s, { t: 'refereeRemoved', id: 'r3' });
  assert.deepEqual(s.pins.x ?? {}, {});
  assert.equal(s.presence.r3, undefined);
  assert.deepEqual(s.teams[0].courts, [['r1'], ['r2']]);
  s = run(s, { t: 'slot', bout: 'x', slot: 'J1', ref: 'r1' }, { t: 'slot', bout: 'x', slot: 'J1', ref: null, unpin: true });
  assert.deepEqual(s.pins.x ?? {}, {});
});

test('a bout sheet is read, and moved on bout by bout', () => {
  const rows = [
    ['大会 対戦表'],
    ['コート', '試合番号', '階級', '回戦', '開始', '青', '青国籍', '赤', '赤国籍', '赤所属'],
    ['1', '2', '男子-58kg', '準決勝', '9:08', '山田', '日本', 'Kim', 'KOR', 'A道場'],
    ['1', '1', '男子-58kg', '準決勝', '9:00', 'Lee', 'Korea', 'Smith', 'Atlantis', ''],
    ['B', '1', '女子-49kg', '決勝', '0.375', '佐藤', 'JPN', '', '', ''],
    ['', '3', 'x', '', '', '', '', '', '', ''],
    ['1', '1', 'dup', '', '', '', '', '', '', ''],
  ];
  const m = guessBoutMapping(rows[1]);
  assert.deepEqual(Object.values(m), ['court', 'no', 'cat', 'round', 'start', 'blue', 'blueNat', 'red', 'redNat', 'redClub']);
  const r = readBoutSheet(rows, 1, m);
  assert.deepEqual(r.bouts.map(b => b.label), ['1-1', '1-2', '2-1']);
  assert.equal(r.courts, 2);
  assert.deepEqual(r.skipped, [6, 7]);
  assert.deepEqual(r.badNat, [4]);
  const b12 = r.bouts[1];
  assert.equal(b12.start, 9 * 3600 + 8 * 60);
  assert.deepEqual(r.competitors[b12.sides[0].entry!].nats, ['JPN']);
  assert.deepEqual(r.competitors[b12.sides[1].entry!], { name: 'Kim', nats: ['KOR'], clubs: ['A道場'], regions: [] });
  assert.equal(r.bouts[2].start, 9 * 3600);
  assert.deepEqual(r.bouts[2].sides[1], { entry: null, possible: [] });
  assert.equal(readTime('25:00'), null);
  assert.equal(readTime('0930'), 9 * 3600 + 30 * 60);

  let s = run(base(), { t: 'sheetBouts', source: 'a.xlsx', bouts: r.bouts, competitors: r.competitors }, { t: 'link', link: { kind: 'sheet' } }, { t: 'sheetNext', bout: r.bouts[0].id, at: 1 });
  assert.deepEqual(s.sheet!.done, [r.bouts[0].id]);
  assert.ok(check(s, { t: 'sheetNext', bout: r.bouts[0].id, at: 2 }), 'not twice');
  // Replayed from the record, the same.
  const again = replay([{ t: 'refereesAdded', source: 't', referees: base().referees }, { t: 'sheetBouts', source: 'a.xlsx', bouts: r.bouts, competitors: r.competitors }, { t: 'sheetNext', bout: r.bouts[0].id, at: 1 }]);
  assert.deepEqual(again.state.sheet, s.sheet);
  assert.ok(check(s, { t: 'link', link: { kind: 'courtflow', url: 'javascript:alert(1)' } }));
  // A sheet read again lets go of its open confirmed bouts; going back to Court Flow too. Ended ones stay.
  s = run(s, { t: 'confirmed', bout: r.bouts[0].id, info: info({ CR: 'r0' }) }, { t: 'done', bouts: [r.bouts[0].id], at: 2 },
    { t: 'confirmed', bout: r.bouts[1].id, info: info({ CR: 'r1' }) });
  s = run(s, { t: 'sheetBouts', source: 'b.xlsx', bouts: r.bouts, competitors: r.competitors });
  assert.deepEqual(Object.keys(s.confirmed), [r.bouts[0].id]);
  s = run(s, { t: 'confirmed', bout: r.bouts[1].id, info: info({ CR: 'r1' }) }, { t: 'link', link: { kind: 'courtflow', url: 'http://localhost:8790' } });
  assert.deepEqual(Object.keys(s.confirmed), [r.bouts[0].id]);
});

test('counts come from confirmed panels; standby judges are not counted', () => {
  const s = run(base(), { t: 'confirmed', bout: 'b1', info: info({ CR: 'r0', J1: 'r1' }) }, { t: 'done', bouts: ['b1'], at: 36500 },
    { t: 'confirmed', bout: 'b2', info: info({ CR: 'r1', J1: 'r0' }, { label: '1-2', start: 36500 }) },
    { t: 'confirmed', bout: 'p1', info: info({ PR: 'r2', P1: 'r0', S1: 'r3' }, { label: '2-1', event: 'P', start: 36000 }) });
  const c = refereeCounts(s);
  assert.equal(c.r0.done, 1);
  assert.equal(c.r0.coming, 2);
  assert.deepEqual([c.r0.roles.CR, c.r0.roles.J, c.r0.roles.PJ], [1, 1, 1]);
  assert.deepEqual(c.r0.bouts.map(b => `${b.label} ${b.slot}`), ['1-1 CR', '2-1 P1', '1-2 J1']);
  assert.equal(c.r3.coming, 0);
  assert.equal(c.r3.bouts.length, 1);
});

test('court teams are split evenly, nationalities spread', () => {
  const refs = Array.from({ length: 13 }, (_, i) => ({ id: `r${i}`, nat: i < 6 ? 'JPN' : NATS[i % 4], cannot: i % 5 === 0 ? ['CR', 'PR'] : [] }));
  const t = splitTeams(refs, 3);
  const sizes = t.map(c => c.length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, sizes.join());
  assert.equal(new Set(t.flat()).size, 13);
  const jpn = t.map(c => c.filter(id => refs.find(r => r.id === id)!.nat === 'JPN').length);
  assert.ok(Math.max(...jpn) - Math.min(...jpn) <= 1, jpn.join());
});

test('a bout run by hand is written in afterwards, counts, can be corrected and taken out', () => {
  const hand = info({ CR: 'r0', J1: 'r1', J2: null }, { label: '2-7', court: 1, done: 37000, at: 39000 });
  let s = base();
  // Only "hand|" ids, ended, with someone in the panel.
  assert.ok(check(s, { t: 'recorded', bout: 'b9', info: hand }));
  assert.ok(check(s, { t: 'recorded', bout: 'hand|1', info: { ...hand, done: null } }));
  assert.ok(check(s, { t: 'recorded', bout: 'hand|1', info: { ...hand, panel: { CR: null } } }));
  assert.ok(check(s, { t: 'recorded', bout: 'hand|1', info: { ...hand, label: ' ' } }));
  assert.deepEqual(check(s, { t: 'recorded', bout: 'hand|1', info: { ...hand, panel: { CR: 'r0', J1: 'r0' } } })?.detail, ['ref:twice']);
  s = run(s, { t: 'recorded', bout: 'hand|1', info: hand });
  assert.ok(check(s, { t: 'recorded', bout: 'hand|1', info: hand }), 'not twice');
  let n = refereeCounts(s);
  assert.equal(n.r0.done, 1);
  assert.equal(n.r1.roles.J, 1);
  // Corrected later: an ended bout's change is not marked as news.
  s = run(s, { t: 'slot', bout: 'hand|1', slot: 'J2', ref: 'r2' });
  assert.deepEqual(s.confirmed['hand|1'].changed, []);
  assert.equal(refereeCounts(s).r2.done, 1);
  // A change of source leaves it alone; the live loop's 'done' and 'released' never take it.
  s = run(s, { t: 'link', link: { kind: 'sheet' } });
  assert.ok(s.confirmed['hand|1']);
  assert.ok(check(s, { t: 'done', bouts: ['hand|1'], at: 1 }));
  assert.ok(check(s, { t: 'released', bouts: ['hand|1'] }));
  // Taken out; only hand-written bouts can be.
  s = run(s, { t: 'confirmed', bout: 'b1', info: info({ CR: 'r3' }) });
  assert.ok(check(s, { t: 'unrecorded', bout: 'b1' }));
  s = run(s, { t: 'unrecorded', bout: 'hand|1' });
  n = refereeCounts(s);
  assert.equal(n.r0.done, 0);
  assert.equal(replay([{ t: 'refereesAdded', source: 't', referees: s.referees }, { t: 'recorded', bout: 'hand|1', info: hand }]).skipped, 0);
});

test('kyorugi roles change by court and from a stage on; the last rule that fits counts', async () => {
  const { DEFAULT_SETTINGS, checkSettings, kyorugiRoles } = await import('./settings.ts');
  const { slotsFor } = await import('./panel.ts');
  const s = { ...DEFAULT_SETTINGS, judges: 1, ta: 0, rj: 0, panelRules: [
    { court: null, from: 'SF' as const, judges: 3, ta: 1, rj: 0 },
    { court: 2, from: 'all' as const, judges: 2, ta: 0, rj: 1 },
  ] };
  assert.deepEqual(checkSettings(s), []);
  assert.deepEqual(slotsFor(s, 'K', { court: 0, round: 'QF' }), ['CR', 'J1']);
  assert.deepEqual(slotsFor(s, 'K', { court: 0, round: 'SF' }), ['CR', 'J1', 'J2', 'J3', 'TA']);
  assert.deepEqual(slotsFor(s, 'K', { court: 0, round: '3rd' }), ['CR', 'J1', 'J2', 'J3', 'TA'], 'a bronze bout is the final');
  assert.deepEqual(slotsFor(s, 'K', { court: 0, round: 'RR2' }), ['CR', 'J1'], 'a round robin has no stage');
  // Court 3 (index 2) is below the semi-final rule, so it wins there, even in a final.
  assert.deepEqual(kyorugiRoles(s, 2, 'F'), { judges: 2, ta: 0, rj: 1 });
  assert.deepEqual(slotsFor(s, 'K'), ['CR', 'J1'], 'no court or round: the tournament\'s own');
  assert.equal(slotsFor(s, 'P').length, 6, 'poomsae is not changed by these rules');
  // A rule for everything is the tournament's own numbers; bad values are refused.
  assert.deepEqual(checkSettings({ ...s, panelRules: [{ court: null, from: 'all', judges: 2, ta: 0, rj: 0 }] }).map(p => p.code), ['everything']);
  assert.ok(checkSettings({ ...s, panelRules: [{ court: 0, from: 'SF', judges: 4, ta: 0, rj: 0 }] }).length);
  assert.ok(checkSettings({ ...s, panelRules: [{ court: 0, from: 'X' as never, judges: 1, ta: 0, rj: 0 }] }).length);
});
