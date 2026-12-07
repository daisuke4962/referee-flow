import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOM, csvCell, safeFileName, toCsv } from './csv.ts';

test('cells are quoted when needed, and formulas are defused', () => {
  assert.equal(csvCell('山田 太郎'), '山田 太郎');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line\nbreak'), '"line\nbreak"');
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('+81'), "'+81");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('-cmd'), "'-cmd");
  assert.equal(csvCell('-30kg'), '-30kg');
  assert.equal(csvCell(-2.5), '-2.5');
  assert.equal(csvCell(null), '');
});

test('a CSV starts with the BOM and ends lines with CRLF', () => {
  assert.equal(toCsv([['a', 1], ['b', null]]), `${BOM}a,1\r\nb,\r\n`);
  assert.equal(safeFileName('春季大会: 出場者/一覧?'), '春季大会_ 出場者_一覧_');
  assert.equal(safeFileName('  '), 'referee-flow');
});

test('CSV and tab-separated text are split into rows', async () => {
  const { parseCsv } = await import('./csv.ts');
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n1,2'), [['a', 'b'], ['x, y', 'say "hi"'], ['1', '2']]);
  assert.deepEqual(parseCsv('a\tb\nc\td\n'), [['a', 'b'], ['c', 'd']]);
});
