import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ChiefAccess } from './chiefAccess.ts';

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'rf-access-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = 'a.jsonl';
  return { dir, file, access: new ChiefAccess(dir, file) };
}

test('first browser binds, repeated scans survive restart, another tournament stays independent', t => {
  const { dir, file, access } = setup(t);
  const [a, b] = access.devices(2);
  const token = a.invite + '.' + 'a'.repeat(64);
  assert.notEqual(a.invite, b.invite);
  assert.equal(access.authenticate(token, 2), undefined);
  assert.equal(access.authenticate(token, 0, true), undefined);
  assert.equal(access.authenticate(token, 2, true)?.court, 0);
  assert.equal(access.authenticate(token, 2, true)?.device, a.device);
  assert.equal(access.authenticate(a.invite + '.' + 'b'.repeat(64), 2, true), undefined);
  const saved = readFileSync(join(dir, file + '.chief.json'), 'utf8');
  assert.ok(!saved.includes('a'.repeat(64)));
  assert.equal(new ChiefAccess(dir, file).authenticate(token, 2)?.device, a.device);
  const other = new ChiefAccess(dir, 'b.jsonl');
  assert.notEqual(other.devices(2)[0].invite, a.invite);
  assert.equal(other.authenticate(token, 2, true), undefined);
  assert.equal(other.change({ file, op: 'reset' }, 2), false);
});

test('add, edit permissions, replace, remove and reset only affect the selected scope', t => {
  const { file, access } = setup(t);
  const [a, b] = access.devices(2);
  const key = (x: typeof a) => x.invite + '.' + 'b'.repeat(64);
  assert.ok(access.change({ file, op: 'add', device: a.device }, 2));
  const extra = access.devices(2)[1];
  assert.equal(extra.court, 0);
  for (const x of [a, b, extra]) assert.ok(access.authenticate(key(x), 2, true));
  assert.ok(access.change({ file, op: 'rights', device: a.device, rights: [] }, 2));
  assert.deepEqual(access.authenticate(key(a), 2)?.rights, []);
  assert.equal(access.authenticate(key(extra), 2)?.rights.length, 3);
  assert.ok(access.change({ file, op: 'replace', device: a.device }, 2));
  assert.equal(access.authenticate(key(a), 2, true), undefined);
  assert.deepEqual(access.devices(2)[0].rights, []);
  assert.ok(access.change({ file, op: 'remove', device: extra.device }, 2));
  assert.equal(access.authenticate(key(extra), 2), undefined);
  assert.equal(access.change({ file, op: 'remove', device: b.device }, 2), false);
  assert.equal(access.authenticate(key(b), 1), undefined);
  assert.equal(access.authenticate(key(b), 2)?.court, 1);
  assert.ok(access.change({ file, op: 'reset' }, 2));
  assert.equal(access.authenticate(key(b), 2, true), undefined);
});

test('corrupt credentials do not silently issue new keys', t => {
  const { dir, file } = setup(t);
  const path = join(dir, file + '.chief.json');
  writeFileSync(path, '[{}]');
  assert.throws(() => new ChiefAccess(dir, file));
  assert.equal(readFileSync(path, 'utf8'), '[{}]');
});
