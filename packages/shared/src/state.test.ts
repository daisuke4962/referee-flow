import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, check, initialState, replay, type Action, type State } from './state.ts';
import { blankReferee, type Referee } from './referees.ts';
import { DEFAULT_SETTINGS, kindPreset } from './settings.ts';

const ref = (id: string, no: number, p: Partial<Referee> = {}): Referee => ({ ...blankReferee(id, no), name: `R${no}`, ...p });
const run = (actions: Action[]): State => actions.reduce((s, a) => {
  const r = check(s, a);
  assert.equal(r, null, JSON.stringify(r));
  return apply(s, a);
}, initialState());

test('settings are checked before they go in', () => {
  const s = initialState();
  assert.equal(check(s, { t: 'settings', settings: { ...DEFAULT_SETTINGS, name: '全日本' } }), null);
  assert.ok(check(s, { t: 'settings', settings: { ...DEFAULT_SETTINGS, judges: 4 } }));
  assert.ok(check(s, { t: 'settings', settings: { ...DEFAULT_SETTINGS, panel: 4 } }));
  assert.ok(check(s, { t: 'settings', settings: { ...DEFAULT_SETTINGS, kyorugi: false, poomsae: false } }));
  assert.ok(check(s, { t: 'settings', settings: { ...DEFAULT_SETTINGS, ahead: 3, confirmAt: 4 } }));
  assert.ok(check(s, { t: 'settings', settings: { ...DEFAULT_SETTINGS, conds: { ...DEFAULT_SETTINGS.conds, natPanel: 'maybe' as never } } }));
  // An older record without a newer setting still replays: the default fills it in.
  const { judges: _j, ...older } = DEFAULT_SETTINGS;
  assert.equal(check(s, { t: 'settings', settings: older as never }), null);
});

test('the kinds of tournament set their defaults', () => {
  assert.deepEqual(kindPreset('official').conds, { natAthlete: 'must', natPanel: 'must', clubAthlete: 'off', regionAthlete: 'off' });
  assert.equal(kindPreset('official').mode, 'bout');
  assert.equal(kindPreset('open').mode, 'court');
  assert.equal(kindPreset('open').showNames, true);
  assert.equal(kindPreset('open').conds!.natAthlete, 'off');
});

test('referees are added, changed, renumbered and removed, kept in number order', () => {
  let s = run([
    { t: 'refereesAdded', source: 'roster.xlsx', referees: [ref('a', 3), ref('b', 1)] },
    { t: 'referee', referee: ref('c', 2, { nat: 'KOR' }) },
  ]);
  assert.deepEqual(s.referees.map(r => r.id), ['b', 'c', 'a']);
  // A number already taken is refused, in each way of giving one.
  assert.deepEqual(check(s, { t: 'referee', referee: ref('d', 3) })?.detail, ['no:taken:3']);
  assert.ok(check(s, { t: 'referee', referee: { ...s.referees[0], no: 2 } }));
  assert.ok(check(s, { t: 'refereesAdded', source: 'x', referees: [ref('d', 5), ref('e', 5)] }));
  assert.ok(check(s, { t: 'refereesAdded', source: 'x', referees: [ref('a', 9)] }), 'an id already used');
  assert.ok(check(s, { t: 'renumbered', numbers: { a: 1 } }));
  // Swapping two numbers in one go is fine.
  s = run([...[], { t: 'refereesAdded', source: 'x', referees: s.referees }, { t: 'renumbered', numbers: { a: 1, b: 3 } }]);
  assert.deepEqual(s.referees.map(r => [r.id, r.no]), [['a', 1], ['c', 2], ['b', 3]]);
  s = apply(s, { t: 'referee', referee: { ...s.referees[0], cannot: ['CR'] } });
  assert.deepEqual(s.referees[0].cannot, ['CR']);
  assert.ok(check(s, { t: 'refereeRemoved', id: 'zz' }));
  s = apply(s, { t: 'refereeRemoved', id: 'c' });
  assert.deepEqual(s.referees.map(r => r.id), ['a', 'b']);
});

test('a day referees are marked for cannot be removed', () => {
  const s = run([
    { t: 'days', days: [{ id: 'd1', date: '2027-03-06' }, { id: 'd2', date: '2027-03-07' }] },
    { t: 'refereesAdded', source: 'x', referees: [ref('a', 1, { days: ['d2'] })] },
  ]);
  assert.deepEqual(check(s, { t: 'days', days: [{ id: 'd1', date: '2027-03-06' }] })?.detail, ['days:inUse']);
  assert.ok(check(s, { t: 'days', days: [{ id: 'd1', date: '2027-03-06' }, { id: 'd2', date: '2027-03-06' }] }), 'the same date twice');
  assert.ok(check(s, { t: 'days', days: [] }));
});

test('a replay skips what no longer checks', () => {
  const { state, skipped } = replay([
    { t: 'refereesAdded', source: 'x', referees: [ref('a', 1)] },
    { t: 'referee', referee: ref('b', 1) },
    { t: 'bogus' } as never,
  ]);
  assert.equal(state.referees.length, 1);
  assert.equal(skipped, 2);
});
