import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, blankReferee, check, confirmInfo, initialState, type Action, type DayBout, type State } from '@referee-flow/shared';
import { Live, sheetFeed } from './live.ts';

test('no empty confirmation, even with a late roster or a legacy empty record', async () => {
  const x = setup();
  const refs = x.s.referees;
  for (const r of refs) assert.ok(x.write({ t: 'refereeRemoved', id: r.id }));
  await x.live.tick();
  assert.deepEqual(x.s.confirmed, {});
  const v = x.live.plan!.courts[0][0];
  const old = { t: 'confirmed', bout: v.bout.id, info: confirmInfo(v, x.live.feed) } as const;
  assert.equal(x.live.manualRefusal(old), 'empty');
  assert.equal(x.write(old), false);
  assert.ok(x.write(old, true));
  x.live.refresh();
  assert.deepEqual(x.s.confirmed, {});
  x.write({ t: 'refereesAdded', source: 'late', referees: refs });
  x.live.refresh();
  assert.ok(Object.values(x.s.confirmed[v.bout.id].panel).every(Boolean));
});

// Court 2 is still running. Court 1, originally much later, comes forward.
function delayed(count: number) {
  const x = setup();
  for (const r of x.s.referees.slice(count)) x.write({ t: 'refereeRemoved', id: r.id });
  x.write({ t: 'settings', settings: { ...x.s.settings, judges: 1, ta: 0, rj: 0 } });
  const now = 9 * 3600;
  const running = { ...bout(1, 1, now), end: now + 480 };
  const next = { ...bout(0, 1, now + 1800), end: now + 2280 };
  const f = { ...sheetFeed(x.s, now), items: [next, running] };
  for (const [b, j] of [[running, 'r1'], [next, 'r2']] as const) {
    assert.ok(x.write({ t: 'confirmed', bout: b.id, info: { ...b, dayN: 1, panel: { CR: 'r0', J1: j }, at: now, done: null, changed: [] } }));
  }
  x.live.feed = f;
  x.live.refresh();
  const later = now + 600;
  x.live.feed = { ...f, now: later, items: [{ ...next, start: later, end: later + 480 }, { ...running, start: later, end: later + 480 }] };
  x.live.refresh();
  return { x, running, next, later };
}

test('time drift changes only the later panel and records the substitution once', () => {
  const { x, running, next } = delayed(4);
  assert.deepEqual(x.s.confirmed[running.id].panel, { CR: 'r0', J1: 'r1' });
  assert.deepEqual(x.s.confirmed[next.id].panel, { CR: 'r3', J1: 'r2' });
  assert.deepEqual(x.s.confirmed[next.id].changed, ['CR']);
  const before = x.s;
  x.live.refresh();
  assert.equal(x.s, before);
  assert.equal(x.live.manualRefusal({ t: 'slot', bout: next.id, slot: 'CR', ref: 'r0' }), 'time');
  assert.equal(x.live.manualRefusal({ t: 'slot', bout: running.id, slot: 'CR', ref: null }), 'empty');
  assert.equal(x.live.manualRefusal({ t: 'slot', bout: next.id, slot: 'CR', ref: 'r2', swapWith: 'J1' }), null);
});

test('without a substitute the later bout waits for the actual finish plus travel time', () => {
  const { x, running, next, later } = delayed(3);
  assert.equal(x.s.confirmed[next.id], undefined);
  assert.equal(x.s.confirmed[running.id].panel.CR, 'r0');
  assert.equal(x.live.plan!.courts[0][0].panel.J1, 'r2');
  const v = x.live.plan!.courts[0][0];
  assert.equal(x.live.manualRefusal({ t: 'confirmed', bout: next.id, info: confirmInfo(v, x.live.feed) }), 'empty');
  for (const elapsed of [0, 119, 120]) {
    const now = later + elapsed;
    x.live.feed = { ...x.live.feed, now, ended: [running.id], items: [{ ...next, start: now, end: now + 480 }] };
    x.live.refresh();
    assert.equal(!!x.s.confirmed[next.id], elapsed === 120);
    if (elapsed < 120) assert.equal(x.live.manualRefusal({ t: 'slot', bout: next.id, slot: 'CR', ref: 'r0' }), 'time');
  }
});

const bout = (court: number, no: number, start = 0): DayBout => ({
  id: `sheet|${court}-${no}`, court, no, label: `${court + 1}-${no}`, event: 'K', catId: 'c', catName: 'C', round: 'F', start, end: start, sides: [],
});

function setup() {
  let s: State = initialState();
  const write = (a: Action, legacy = false) => { if (check(s, a, legacy)) return false; s = apply(s, a); return true; };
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

test('a delayed Court Flow response cannot overwrite the next tournament after reset', async () => {
  const x = setup();
  let s = initialState();
  let resolve!: (value: { status: number; json: () => Promise<unknown> }) => void;
  const get = () => new Promise<{ status: number; json: () => Promise<unknown> }>(done => { resolve = done; });
  const live = new Live(() => s, () => false, () => {}, { get });
  const delayed = live.tick();
  s = x.s;
  live.reset();
  assert.equal(live.feed.source, 'sheet');
  resolve({ status: 200, json: async () => ({ file: 'previous', now: 0, items: [], courts: 2 }) });
  await delayed;
  assert.equal(live.feed.source, 'sheet');
  assert.equal(live.feed.file, 'x.csv');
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


test('Court Flow lists ended bouts: what ended is marked so, even several at once after an outage', async () => {
  let s: State = initialState();
  const write = (a: Action) => { if (check(s, a)) return false; s = apply(s, a); return true; };
  write({ t: 'refereesAdded', source: 't', referees: Array.from({ length: 30 }, (_, i) => ({ ...blankReferee(`r${i}`, i + 1), name: `R${i}` })) });
  write({ t: 'link', link: { kind: 'courtflow', url: 'http://cf' } });
  const all = [1, 2, 3, 4, 5, 6, 7].map(n => ({ ...bout(0, n, 9 * 3600 + n * 480), id: `k|b${n}` }));
  let left = all, ended: string[] = [], up = true;
  const get = async () => {
    if (!up) throw new Error('down');
    const body = { now: 9 * 3600, courts: 1, day: { id: 'd1', date: '', n: 1 }, file: 'cf.jsonl', items: left, ended, competitors: {} };
    return { status: 200, json: async () => JSON.parse(JSON.stringify(body)) };
  };
  const live = new Live(() => s, write, () => {}, { get });
  await live.tick();
  assert.deepEqual(Object.keys(s.confirmed).sort(), ['k|b1', 'k|b2', 'k|b3']);
  // Court Flow out of reach while three bouts are fought; one more is taken off the day (no result).
  up = false;
  await live.tick();
  left = all.slice(4); ended = ['k|b1', 'k|b2', 'k|b3'];
  up = true;
  await live.tick();
  for (const id of ['k|b1', 'k|b2', 'k|b3']) assert.notEqual(s.confirmed[id].done, null, id);
  // Bout 4 was never confirmed; bouts 5–7 are confirmed now.
  assert.deepEqual(Object.keys(s.confirmed).filter(id => s.confirmed[id].done === null).sort(), ['k|b5', 'k|b6', 'k|b7']);
  // A confirmed bout taken off without a result is let go, not counted as ended.
  left = all.slice(5); ended = ['k|b1', 'k|b2', 'k|b3'];
  await live.tick();
  assert.equal(s.confirmed['k|b5'], undefined);
});

test('Court Flow out of reach: the chair confirms by hand, and it is marked ended once Court Flow is back', async () => {
  let s: State = initialState();
  const write = (a: Action) => { if (check(s, a)) return false; s = apply(s, a); return true; };
  write({ t: 'refereesAdded', source: 't', referees: Array.from({ length: 30 }, (_, i) => ({ ...blankReferee(`r${i}`, i + 1), name: `R${i}` })) });
  write({ t: 'link', link: { kind: 'courtflow', url: 'http://cf' } });
  const all = [1, 2, 3, 4, 5, 6].map(n => ({ ...bout(0, n, 9 * 3600 + n * 480), id: `k|b${n}` }));
  let left = all, ended: string[] = [], up = true;
  const get = async () => {
    if (!up) throw new Error('down');
    return { status: 200, json: async () => JSON.parse(JSON.stringify({ now: 9 * 3600, courts: 1, day: { id: 'd1', date: '', n: 1 }, file: 'cf.jsonl', items: left, ended, competitors: {} })) };
  };
  const live = new Live(() => s, write, () => {}, { get });
  await live.tick();
  up = false;
  await live.tick();
  // Nothing more is confirmed by the app; the chair confirms bout 4 from its card.
  const v = live.plan!.courts[0].find(x => x.bout.id === 'k|b4')!;
  assert.equal(v.status, 'proposed');
  assert.ok(write({ t: 'confirmed', bout: v.bout.id, info: confirmInfo(v, { day: live.feed.day, now: 9 * 3600 + 1800 }) }));
  live.refresh();
  assert.equal(live.plan!.courts[0].find(x => x.bout.id === 'k|b4')!.status, 'confirmed');
  assert.deepEqual(s.confirmed['k|b4'].panel, v.panel);
  // Back: bouts 1–4 have ended meanwhile.
  left = all.slice(4); ended = ['k|b1', 'k|b2', 'k|b3', 'k|b4'];
  up = true;
  await live.tick();
  for (const id of ended) assert.notEqual(s.confirmed[id].done, null, id);
});

