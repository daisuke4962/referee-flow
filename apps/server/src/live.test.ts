import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, blankReferee, check, initialState, type Action, type DayBout, type State } from '@referee-flow/shared';
import { Live, sheetFeed } from './live.ts';

const bout = (court: number, no: number, start = 0): DayBout => ({
  id: `sheet|${court}-${no}`, court, no, label: `${court + 1}-${no}`, event: 'K', catId: 'c', catName: 'C', round: 'F', start, end: start, sides: [],
});

function setup() {
  let s: State = initialState();
  const write = (a: Action) => { if (check(s, a)) return false; s = apply(s, a); return true; };
  write({ t: 'refereesAdded', source: 't', referees: Array.from({ length: 30 }, (_, i) => ({ ...blankReferee(`r${i}`, i + 1), name: `R${i}` })) });
  write({ t: 'sheetBouts', source: 'x.csv', bouts: [1, 2, 3, 4, 5, 6].map(n => bout(0, n)).concat([1, 2].map(n => bout(1, n, 10 * 3600))), competitors: {} });
  write({ t: 'link', link: { kind: 'sheet' } });
  let changes = 0;
  const live = new Live(() => s, write, () => { changes++; });
  return { live, get s() { return s; }, write, changes: () => changes };
}

test('a bout sheet without times: 8 minutes a bout from now; given times are kept when later', () => {
  const { s } = setup();
  const f = sheetFeed(s, 9 * 3600);
  assert.equal(f.ok, true);
  const c0 = f.items.filter(b => b.court === 0);
  assert.deepEqual(c0.map(b => b.start - 9 * 3600), [0, 480, 960, 1440, 1920, 2400]);
  assert.deepEqual(f.items.filter(b => b.court === 1).map(b => b.start), [10 * 3600, 10 * 3600 + 480]);
});

test('the live loop confirms the bouts coming up, and marks them ended as the day moves on', async () => {
  const x = setup();
  await x.live.tick();
  const first = Object.keys(x.s.confirmed);
  assert.ok(first.includes('sheet|0-1') && first.includes('sheet|1-1'), first.join());
  assert.ok(!first.includes('sheet|0-6'));
  assert.ok(x.changes() > 0);
  assert.ok(x.live.plan!.courts[0].every(v => Object.values(v.panel).every(Boolean)));
  // The chair moves court 1 on: its first bout has ended, the next comes up and is confirmed in turn.
  assert.ok(x.write({ t: 'sheetNext', bout: 'sheet|0-1', at: 1 }));
  await x.live.tick();
  assert.notEqual(x.s.confirmed['sheet|0-1'].done, null);
  assert.equal(x.s.confirmed['sheet|1-1'].done, null);
  assert.equal(x.live.plan!.courts[0][0].bout.id, 'sheet|0-2');
  // Nothing new: nothing written, nothing pushed.
  const n = x.changes();
  const conf = JSON.stringify(x.s.confirmed);
  await x.live.tick();
  assert.equal(JSON.stringify(x.s.confirmed), conf);
  assert.equal(x.changes(), n);
});

test('Court Flow out of reach: the last bouts stay, marked, and nothing is confirmed', async () => {
  const x = setup();
  // Nothing listens on port 9 (discard): the read fails.
  x.write({ t: 'link', link: { kind: 'courtflow', url: 'http://127.0.0.1:9' } });
  await x.live.tick();
  assert.equal(x.live.feed.ok, false);
  assert.equal(x.live.feed.error, 'unreachable');
  assert.deepEqual(x.s.confirmed, {});
});

test('bouts confirmed from Court Flow are not taken as ended by a bout sheet', async () => {
  const x = setup();
  // A Court Flow bout, confirmed and still open, then a switch of source written straight to the state
  // (as an older record would have it): the sheet's loop leaves it alone.
  x.write({ t: 'link', link: { kind: 'courtflow', url: 'http://127.0.0.1:9' } });
  x.write({ t: 'confirmed', bout: 'k1|r1m1', info: { court: 0, label: '1-1', catName: 'C', round: 'F', event: 'K', start: 0, end: 1, dayN: 1, panel: { CR: 'r0' }, at: 0, done: null, changed: [] } });
  x.write({ t: 'link', link: { kind: 'sheet' } });
  assert.equal(x.s.confirmed['k1|r1m1'], undefined, 'let go when the source changes');
  await x.live.tick();
  await x.live.tick();
  assert.ok(Object.keys(x.s.confirmed).every(id => id.startsWith('sheet|')));
  assert.ok(Object.values(x.s.confirmed).every(c => c.done === null));
});

