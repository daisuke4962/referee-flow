import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, blankReferee, buildBoard, DEFAULT_SETTINGS, initialState, myBouts, type BoutView, type Confirmed, type DayPlan, type State } from '@referee-flow/shared';
import { chiefRefusal } from './chief.ts';

const refs = Array.from({ length: 6 }, (_, i) => ({ ...blankReferee(`r${i}`, i + 1), name: `審判${i + 1}`, nameEn: `Ref ${i + 1}`, nat: 'JPN' }));
const view = (id: string, court: number, index: number, panel: Record<string, string | null>, over: Partial<BoutView> = {}): BoutView => ({
  bout: { id, court, no: index + 1, label: `${court + 1}-${index + 1}`, event: 'K', catId: 'c', catName: 'C', round: 'F', start: 36000 + index * 600, end: 36480 + index * 600, sides: [] },
  index, status: 'proposed', panel, pinned: [], changed: [], issues: [], inRow: {}, swaps: [], ...over,
});
const info = (court: number): Confirmed => ({ court, label: 'x', catName: '', round: '', event: 'K', start: 1, end: 2, dayN: 1, panel: { CR: 'r0' }, at: 0, done: null, changed: [] });

function setup(mode: 'court' | 'bout'): { s: State; plan: DayPlan } {
  let s = apply(initialState(), { t: 'refereesAdded', source: 't', referees: refs });
  s = apply(s, { t: 'settings', settings: { ...DEFAULT_SETTINGS, mode } });
  s = apply(s, { t: 'confirmed', bout: 'a1', info: info(0) });
  const plan: DayPlan = {
    courts: [[view('a1', 0, 0, { CR: 'r0', J1: 'r1' }, { status: 'confirmed', changed: ['J1'] }), view('a2', 0, 1, { CR: 'r2', J1: 'r0' })], [view('b1', 1, 0, { CR: 'r3', J1: null })]],
    toConfirm: [], load: {}, dayId: 'd',
  };
  return { s, plan };
}

test('a court chief changes only their own court, and only in court-fixed mode', () => {
  const { s, plan } = setup('court');
  assert.equal(chiefRefusal(s, plan, 0, { t: 'slot', bout: 'a1', slot: 'J1', ref: 'r4' }), null);
  assert.equal(chiefRefusal(s, plan, 0, { t: 'slot', bout: 'a2', slot: 'J1', ref: 'r4' }), null);
  assert.equal(chiefRefusal(s, plan, 1, { t: 'slot', bout: 'a1', slot: 'J1', ref: 'r4' }), 'otherCourt');
  assert.equal(chiefRefusal(s, plan, 0, { t: 'slot', bout: 'b1', slot: 'J1', ref: 'r4' }), 'otherCourt');
  assert.equal(chiefRefusal(s, plan, 0, { t: 'slot', bout: 'nowhere', slot: 'J1', ref: 'r4' }), 'otherCourt');
  assert.equal(chiefRefusal(s, plan, 0, { t: 'confirmed', bout: 'a2', info: info(0) }), null);
  assert.equal(chiefRefusal(s, plan, 0, { t: 'confirmed', bout: 'a2', info: info(1) }), 'otherCourt');
  assert.equal(chiefRefusal(s, plan, 0, { t: 'presence', ref: 'r0', presence: 'out', at: 1 }), 'forbidden');
  assert.equal(chiefRefusal(s, plan, 0, { t: 'teams', plans: [] }), 'forbidden');
  // An ended bout is the chair's to correct.
  const done = apply(s, { t: 'done', bouts: ['a1'], at: 5 });
  assert.equal(chiefRefusal(done, plan, 0, { t: 'slot', bout: 'a1', slot: 'J1', ref: 'r4' }), 'otherCourt');
  assert.equal(chiefRefusal(setup('bout').s, plan, 0, { t: 'slot', bout: 'a2', slot: 'J1', ref: 'r4' }), 'chiefOff');
});

test('each chief permission is independent, including view only', () => {
  const { s, plan } = setup('court');
  const place = { t: 'slot', bout: 'a1', slot: 'CR', ref: 'r1' } as const;
  const confirm = { t: 'confirmed', bout: 'a2', info: info(0) } as const;
  assert.equal(chiefRefusal(s, plan, 0, place, []), 'forbidden');
  assert.equal(chiefRefusal(s, plan, 0, place, ['confirmed']), 'forbidden');
  assert.equal(chiefRefusal(s, plan, 0, confirm, ['slot']), 'forbidden');
  assert.equal(chiefRefusal(s, plan, 0, confirm, ['confirmed']), null);
  assert.equal(chiefRefusal(s, plan, 1, confirm, ['confirmed']), 'otherCourt');
  assert.equal(chiefRefusal(s, plan, 0, { t: 'sheetNext', bout: 'a1', at: 0 }, ['sheetNext']), 'otherCourt');
});

test('the board shows numbers, names only when asked, and each referee their bouts', () => {
  const { s, plan } = setup('court');
  const b = buildBoard(s, plan, {}, true, 'v1');
  assert.equal(b.courts[0][0].slots[0].no, 1);
  assert.equal(b.courts[0][0].slots[0].name, '', 'no names unless the tournament shows them');
  assert.equal(b.courts[0][0].slots[1].changed, true);
  assert.equal(b.courts[1][0].slots[1].no, null);
  assert.ok(!JSON.stringify(b).includes('JPN'), 'no nationalities on the open board');
  const named = buildBoard(apply(s, { t: 'settings', settings: { ...s.settings, showNames: true } }), plan, {}, true, 'v2');
  assert.equal(named.courts[0][0].slots[0].name, '審判1');
  // Referee 1 is CR on 1-1 (now) and J1 on 1-2.
  assert.deepEqual(myBouts(b, 1).map(x => `${x.bout.label} ${x.slot.slot} ${x.bout.index}`), ['1-1 CR 0', '1-2 J1 1']);
  assert.deepEqual(myBouts(b, 6), []);
});
