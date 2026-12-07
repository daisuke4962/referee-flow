import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, crc32 } from 'node:zlib';
import { readSheets, decodeText, SheetReadError } from './sheet.ts';

/** A minimal zip writer, enough to build an .xlsx the way Excel stores it (deflated parts). */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8'), data = deflateRawSync(raw), nameBuf = Buffer.from(name);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const xlsx = zip({
  '[Content_Types].xml': '<Types/>',
  'xl/workbook.xml': '<workbook><sheets><sheet name="エントリー" sheetId="1" r:id="rId1"/><sheet name="Empty" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>氏名</t></si><si><t>生年月日</t></si><si><r><t>山田</t></r><r><t xml:space="preserve"> 太郎</t></r><rPh sb="0" eb="2"><t>ヤマダ</t></rPh></si><si><t>A &amp; B道場</t></si><si><t>体重</t></si></sst>',
  'xl/styles.xml': '<styleSheet><numFmts count="1"><numFmt numFmtId="176" formatCode="yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="176"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>4</v></c></row>'
    + '<row r="2" spans="1:4"/>'
    + '<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3" s="1"><v>41004</v></c><c r="C3" t="s"><v>3</v></c><c r="D3"><v>45.200000000000003</v></c></row>'
    + '<row r="4"><c r="A4" t="inlineStr"><is><t>佐藤 花子</t></is></c><c r="B4" s="2"><v>41276</v></c><c r="D4" t="str"><v>38kg</v></c></row>'
    + '<row r="5"><c r="A5" s="1"/></row>'
    + '</sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData/></worksheet>',
});

test('xlsx: shared, rich and inline strings, dates by style, numbers, empty rows kept in place', () => {
  const { sheets } = readSheets(xlsx, 'entries.xlsx');
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, 'エントリー');
  assert.deepEqual(sheets[0].rows, [
    ['氏名', '生年月日', '', '体重'],
    [],
    ['山田 太郎', '2012-04-05', 'A & B道場', '45.2'],
    ['佐藤 花子', '2013-01-02', '', '38kg'],
  ]);
});

test('csv: UTF-8 with BOM, and Shift_JIS from Excel', () => {
  const utf = Buffer.from('﻿氏名,所属\n山田,A道場\n', 'utf8');
  assert.deepEqual(readSheets(utf, 'a.csv').sheets[0].rows, [['氏名', '所属'], ['山田', 'A道場']]);
  // "氏名,所属\r\n山田,Ａ道場\r\n" in Shift_JIS
  const sjis = Buffer.from('8e8196bc2c8f8a91ae0d0a8e5293632c826093b98fea0d0a', 'hex');
  const r = readSheets(sjis, 'b.csv');
  assert.equal(r.encoding, 'shift_jis');
  assert.deepEqual(r.sheets[0].rows, [['氏名', '所属'], ['山田', 'Ａ道場']]);
  assert.equal(decodeText(Buffer.from('abc')).encoding, 'utf-8');
});

test('old .xls and damaged files are refused with a reason', () => {
  const xls = Buffer.from('d0cf11e0a1b11ae1000000', 'hex');
  assert.throws(() => readSheets(xls, 'old.xls'), (e: unknown) => e instanceof SheetReadError && e.code === 'xls');
  assert.throws(() => readSheets(xlsx.subarray(0, 200), 'cut.xlsx'), (e: unknown) => e instanceof SheetReadError && e.code === 'damaged');
  assert.throws(() => readSheets(Buffer.from(''), 'empty.csv'), (e: unknown) => e instanceof SheetReadError && e.code === 'empty');
});
