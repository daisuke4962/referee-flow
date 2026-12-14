import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { blankReferee, DEFAULT_SETTINGS, type DevicesReply, type LiveReply } from '@referee-flow/shared';
import { Store } from './store.ts';

test('HTTP and WebSocket enforce the paired court, live permissions, revocation and tournament switches', { timeout: 25000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-chief-http-'));
  const store = new Store(dir);
  const refs = Array.from({ length: 14 }, (_, i) => ({ ...blankReferee('r' + i, i + 1), name: 'Test ' + i, note: 'private' }));
  const bouts = [0, 1].flatMap(court => [1, 2].map(no => ({
    id: 'sheet|' + court + '-' + no, court, no, label: (court + 1) + '-' + no, event: 'K' as const,
    catId: 'test', catName: 'test', round: 'F', sides: [], start: 0, end: 0,
  })));
  store.append(1, { t: 'refereesAdded', source: 'test', referees: refs });
  store.append(2, { t: 'settings', settings: { ...DEFAULT_SETTINGS, mode: 'court', confirmAt: 1 } });
  store.append(3, { t: 'teams', plans: [{ id: 'am', from: 0, courts: [refs.slice(0, 7).map(r => r.id), refs.slice(7).map(r => r.id)] }] });
  store.append(4, { t: 'sheetBouts', source: 'test', bouts, competitors: {} });
  store.append(5, { t: 'link', link: { kind: 'sheet' } });
  writeFileSync(join(dir, 'chief-key.txt'), 'old-key-not-used');
  const server = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./index.ts', import.meta.url))], {
    windowsHide: true, env: { ...process.env, RF_PORT: '0', RF_DATA_DIR: dir },
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const port = await new Promise<string>((resolve, reject) => {
    server.once('exit', () => reject(new Error('server stopped')));
    server.stdout.on('data', data => {
      const match = /localhost:(\d+)/.exec(String(data));
      if (match) resolve(match[1]);
    });
  });
  const base = 'http://127.0.0.1:' + port + '/api/';
  const request = async (path: string, status: number, token = '', body?: unknown) => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (token) headers.set('Authorization', 'Bearer ' + token);
    const res = await fetch(base + path, { headers, method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body) });
    assert.equal(res.status, status, path);
    return res.json();
  };
  const { file, devices: [a, b] } = await request('devices', 200) as DevicesReply;
  const token = a.invite + '.' + 'a'.repeat(64);
  const other = b.invite + '.' + 'b'.repeat(64);
  await request('chief/state?k=old-key-not-used', 403);
  await request('chief/state', 403, token);
  const paired = await request('chief/pair', 200, token, {});
  assert.equal(paired.chief.court, 0);
  assert.equal(paired.state.sheet, null);
  assert.ok(!JSON.stringify(paired).includes('private'));
  await request('chief/pair', 403, a.invite + '.' + 'c'.repeat(64), {});
  await request('chief/pair', 200, other, {});
  const socket = async (key: string) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws', ['chief', key]);
    await once(ws, 'open');
    return ws;
  };
  const wsA = await socket(token), wsB = await socket(other);
  const live = await request('chief/live', 200, token) as LiveReply;
  assert.equal(live.plan!.courts[1].length, 0);
  assert.ok(live.feed.items.every(x => x.court === 0));
  assert.equal(live.busy?.[bouts[0].id].length, 6);
  const next = { t: 'sheetNext', bout: bouts[0].id, at: 0 };
  const act = (action: unknown, status: number) => request('chief/act', status, token, { base: paired.rev, action, court: 1 });
  await act({ ...next, bout: bouts[2].id }, 403);
  await act({ ...next, bout: bouts[1].id }, 403);
  await act({ t: 'slot', bout: bouts[2].id, slot: 'CR', ref: 'r9' }, 403);
  await act({ t: 'teams', plans: [] }, 403);
  await request('devices/change', 403, token, { file, op: 'reset' });
  await request('devices/change', 200, '', { file, op: 'rights', device: a.device, rights: [] });
  const viewer = await request('chief/state', 200, token);
  assert.equal(viewer.state.referees.length, 7);
  assert.deepEqual(viewer.chief.rights, []);
  await act(next, 403);
  const v = live.plan!.courts[0][1];
  const confirm = { t: 'confirmed', bout: v.bout.id, info: { court: 0, panel: v.panel } };
  await act(confirm, 403);
  await request('devices/change', 200, '', { file, op: 'rights', device: a.device, rights: ['sheetNext'] });
  await act(confirm, 403);
  await request('devices/change', 200, '', { file, op: 'rights', device: a.device, rights: ['confirmed'] });
  const changed = await act(confirm, 200);
  assert.equal(changed.state.confirmed[v.bout.id].label, v.bout.label);
  const swap = { t: 'slot', bout: v.bout.id, slot: 'CR', ref: v.panel.J1, swapWith: 'J1' };
  await request('chief/act', 403, token, { base: changed.rev, action: swap });
  await request('devices/change', 200, '', { file, op: 'rights', device: a.device, rights: ['slot'] });
  const swapped = await request('chief/act', 200, token, { base: changed.rev, action: swap });
  assert.equal(swapped.state.confirmed[v.bout.id].panel.CR, v.panel.J1);
  await request('devices/change', 200, '', { file, op: 'rights', device: a.device, rights: ['sheetNext'] });
  await request('chief/act', 200, token, { base: swapped.rev, action: next });
  const closedA = once(wsA, 'close');
  await request('devices/change', 200, '', { file, op: 'replace', device: a.device });
  assert.equal((await closedA)[0], 4003);
  await request('chief/state', 403, token);
  assert.equal(wsB.readyState, WebSocket.OPEN);
  await request('chief/state', 200, other);
  const closedB = once(wsB, 'close');
  await request('files/new', 200, '', { keepSettings: true, keepRoster: true });
  assert.equal((await closedB)[0], 4003);
  await request('chief/state', 403, other);
  await request('chief/pair', 403, other, {});
  await request('files/open', 200, '', { file });
  await request('chief/state', 200, other);
  await request('public/board', 200);
  const log = readFileSync(store.file, 'utf8');
  assert.ok(!log.includes(a.invite) && !log.includes(b.invite));
});
