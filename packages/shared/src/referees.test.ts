import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankReferee, checkReferee, freeNumbers, nextNumber, readNat, refKey, renumber, type Referee } from './referees.ts';

const days = [{ id: 'd1', date: '' }, { id: 'd2', date: '' }];
const ref = (p: Partial<Referee>): Referee => ({ ...blankReferee(p.id ?? 'x', p.no ?? 1), name: '山田', ...p });

test('nationalities are read from codes, names and ISO codes', () => {
  assert.equal(readNat('JPN'), 'JPN');
  assert.equal(readNat(' jpn '), 'JPN');
  assert.equal(readNat('ＪＰＮ'), 'JPN');
  assert.equal(readNat('日本'), 'JPN');
  assert.equal(readNat('Japan'), 'JPN');
  assert.equal(readNat('JP'), 'JPN');
  assert.equal(readNat('韓国'), 'KOR');
  assert.equal(readNat('Republic of Korea'), 'KOR');
  assert.equal(readNat('DEU'), 'GER');
  assert.equal(readNat('Chinese Taipei'), 'TPE');
  assert.equal(readNat('台湾'), 'TPE');
  assert.equal(readNat('UK'), 'GBR');
  assert.equal(readNat('XYZ'), 'XYZ');
  assert.equal(readNat(''), '');
  assert.equal(readNat('どこか'), null);
  assert.equal(readNat('12'), null);
});

test('a referee needs a number, a name and a readable nationality', () => {
  assert.deepEqual(checkReferee(ref({}), days), []);
  assert.deepEqual(checkReferee(ref({ name: '', nameEn: 'YAMADA Taro' }), days), []);
  assert.ok(checkReferee(ref({ name: '' }), days).some(p => p.field === 'name'));
  assert.ok(checkReferee(ref({ no: 0 }), days).some(p => p.field === 'no'));
  assert.ok(checkReferee(ref({ no: 1.5 }), days).some(p => p.field === 'no'));
  assert.ok(checkReferee(ref({ nat: 'jpn' }), days).some(p => p.field === 'nat'));
  assert.ok(checkReferee(ref({ cannot: ['CR', 'CR'] }), days).some(p => p.field === 'cannot'));
  assert.ok(checkReferee(ref({ cannot: ['XX' as never] }), days).some(p => p.field === 'cannot'));
  assert.ok(checkReferee(ref({ days: ['d3'] }), days).some(p => p.field === 'days'));
  assert.deepEqual(checkReferee(ref({ days: ['d2'] }), days), []);
  assert.deepEqual(checkReferee(ref({ away: [{ dayId: 'd1', from: '11:00', to: '12:30' }] }), days), []);
  assert.ok(checkReferee(ref({ away: [{ dayId: 'd1', from: '13:00', to: '12:30' }] }), days).some(p => p.field === 'away'));
  assert.ok(checkReferee(ref({ away: [{ dayId: 'd9', from: '11:00', to: '12:30' }] }), days).some(p => p.field === 'away'));
});

test('the same person is found again by name and nationality', () => {
  assert.equal(refKey({ name: '山田 太郎', nameEn: '', nat: 'JPN' }), refKey({ name: '山田太郎', nameEn: 'x', nat: 'JPN' }));
  assert.notEqual(refKey({ name: '山田太郎', nameEn: '', nat: 'JPN' }), refKey({ name: '山田太郎', nameEn: '', nat: 'KOR' }));
  assert.equal(refKey({ name: '', nameEn: 'Kim Min-su', nat: 'KOR' }), refKey({ name: '', nameEn: 'KIM MINSU', nat: 'KOR' }));
});

test('numbers: the free ones, the next one, and renumbering in an order', () => {
  assert.deepEqual(freeNumbers([1, 2, 4], 3), [3, 5, 6]);
  assert.deepEqual(freeNumbers([1, 2, 4], 2, 10), [10, 11]);
  assert.equal(nextNumber([]), 1);
  assert.equal(nextNumber([5, 2, 9]), 10);
  const refs = [ref({ id: 'a', no: 7, name: 'い', nat: 'KOR' }), ref({ id: 'b', no: 3, name: 'あ', nat: 'JPN' }), ref({ id: 'c', no: 5, name: 'う', nat: '' })];
  assert.deepEqual(renumber(refs, 'current', 1), { b: 1, c: 2, a: 3 });
  assert.deepEqual(renumber(refs, 'nat', 101), { b: 101, a: 102, c: 103 });
  assert.deepEqual(renumber(refs, 'name', 1), { b: 1, a: 2, c: 3 });
});
