import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessHeaderRow, guessMapping, learnMapping, planImport, readNo, readRows } from './import.ts';
import { blankReferee } from './referees.ts';

let n = 0;
const id = () => `r${n++}`;

test('headings are matched to fields', () => {
  assert.deepEqual(guessMapping(['No.', '氏名', 'ローマ字', '国籍', '審判ランク', '所属', '都道府県', '備考']),
    { 0: 'no', 1: 'name', 2: 'nameEn', 3: 'nat', 4: 'rank', 5: 'club', 6: 'region', 7: 'note' });
  assert.deepEqual(guessMapping(['Referee No', 'Name', 'Country', 'Class']), { 0: 'no', 1: 'name', 2: 'nat', 3: 'rank' });
  assert.deepEqual(guessMapping(['審判員番号', '姓', '名', 'NOC']), { 0: 'no', 1: 'lastName', 2: 'firstName', 3: 'nat' });
  // An empty heading is not a field.
  assert.deepEqual(guessMapping(['', '氏名']), { 1: 'name' });
  // What was learned wins.
  assert.deepEqual(guessMapping(['ID', 'Full'], { full: 'nameEn' }), { 0: 'no', 1: 'nameEn' });
  assert.deepEqual(learnMapping(['Full Name '], { 0: 'name' }), { fullname: 'name' });
});

test('roster numbers are read leniently', () => {
  assert.equal(readNo('12'), 12);
  assert.equal(readNo('１２'), 12);
  assert.equal(readNo('No.12'), 12);
  assert.equal(readNo('#7'), 7);
  assert.equal(readNo('R-012'), 12);
  assert.equal(readNo('12.0'), 12);
  assert.equal(readNo(''), null);
  assert.ok(Number.isNaN(readNo('A12')));
  assert.ok(Number.isNaN(readNo('0')));
  assert.ok(Number.isNaN(readNo('12345')));
});

test('rows are read, and problems noted', () => {
  const rows = [
    ['審判員名簿'],
    ['番号', '姓', '名', '国籍', 'ランク'],
    ['1', '山田', '太郎', '日本', '国際1級'],
    ['x', '金', '民秀', 'KOR', ''],
    ['3', '', '', 'JPN', ''],
    ['4', '李', '', 'どこか', ''],
    ['', '', '', '', ''],
  ];
  const h = guessHeaderRow(rows);
  assert.equal(h, 1);
  const parsed = readRows(rows, h, guessMapping(rows[h]), id);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].ref.name, '山田 太郎');
  assert.equal(parsed[0].ref.nat, 'JPN');
  assert.equal(parsed[0].ref.rank, '国際1級');
  assert.equal(parsed[0].sheetNo, 1);
  assert.deepEqual(parsed[1].problems, ['no']);
  assert.equal(parsed[1].sheetNo, null);
  assert.deepEqual(parsed[2].problems, ['name']);
  assert.deepEqual(parsed[3].problems, ['nat']);
  assert.equal(parsed[3].ref.nat, '');
  assert.equal(parsed[3].line, 6);
});

test('an import keeps free numbers, numbers the rest after the highest, and skips people already there', () => {
  const existing = [{ ...blankReferee('e1', 1), name: '山田 太郎', nat: 'JPN' }, { ...blankReferee('e2', 2), name: '佐藤', nat: 'JPN' }];
  const rows = [
    ['番号', '氏名', '国籍'],
    ['1', '山田太郎', 'JPN'],   // already on the roster
    ['2', '鈴木', 'JPN'],       // number taken: gets a new one
    ['', '金', 'KOR'],          // no number
    ['10', '李', 'CHN'],        // keeps 10
    ['11', '李', 'CHN'],        // the same person again
    ['12', '', 'CHN'],          // no name: left out
  ];
  const parsed = readRows(rows, 0, guessMapping(rows[0]), id);
  const plan = planImport(parsed, existing);
  assert.deepEqual(plan.referees.map(r => [r.name, r.no]), [['鈴木', 11], ['金', 12], ['李', 10]]);
  assert.equal(plan.skippedExisting.length, 1);
  assert.equal(plan.skippedRepeat.length, 1);
  assert.deepEqual(plan.renumbered.map(x => [x.row.ref.name, x.no]), [['鈴木', 11]]);
  // Chosen to add them anyway, and a row left out.
  const again = planImport(parsed, existing, { keepExisting: true, skipRows: new Set([4]) });
  assert.deepEqual(again.referees.map(r => r.name), ['山田太郎', '鈴木', '李']);
});
