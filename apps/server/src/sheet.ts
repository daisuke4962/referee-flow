// Reads an entry sheet into rows of text: Excel (.xlsx) or CSV/TSV. No library: an .xlsx file is a
// zip of XML, which Node's zlib can unpack, and the few XML parts needed are simple and regular.
// Japanese CSV files saved from Excel are usually Shift_JIS, so the encoding is detected.
import { inflateRawSync } from 'node:zlib';
import { parseCsv } from '@referee-flow/shared';

export interface Sheet { name: string; rows: string[][] }
export type SheetError = 'xls' | 'unknown' | 'damaged' | 'empty';
export class SheetReadError extends Error {
  readonly code: SheetError;
  constructor(code: SheetError) { super(code); this.code = code; }
}

const MAX_ROWS = 20000;
const MAX_COLS = 200;

export function readSheets(buf: Buffer, fileName: string): { sheets: Sheet[]; encoding?: string } {
  const lower = fileName.toLowerCase();
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) return { sheets: readXlsx(buf) };
  // The old binary Excel format (.xls) starts with the OLE signature.
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0xd0cf11e0) throw new SheetReadError('xls');
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) throw new SheetReadError(lower.endsWith('.xls') ? 'xls' : 'damaged');
  const { text, encoding } = decodeText(buf);
  const rows = parseCsv(text).slice(0, MAX_ROWS).map(r => r.slice(0, MAX_COLS));
  if (!rows.length) throw new SheetReadError('empty');
  return { sheets: [{ name: fileName, rows }], encoding };
}

/** UTF-8 (with or without BOM), UTF-16 with a BOM, else Shift_JIS (Windows-31J). */
export function decodeText(buf: Buffer): { text: string; encoding: string } {
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf), encoding: 'utf-16le' };
  if (buf[0] === 0xfe && buf[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buf), encoding: 'utf-16be' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('shift_jis').decode(buf), encoding: 'shift_jis' };
  }
}

// ---------- zip ----------

function unzip(buf: Buffer): Map<string, Buffer> {
  // The end-of-central-directory record is in the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new SheetReadError('damaged');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new SheetReadError('damaged');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    // Only the parts a workbook needs.
    if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new SheetReadError('damaged');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    if (method === 0) out.set(name, data);
    else if (method === 8) out.set(name, inflateRawSync(data, { maxOutputLength: 200 * 1024 * 1024 }));
    else throw new SheetReadError('damaged');
  }
  return out;
}

// ---------- xml ----------

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()]);
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1]) : null;
};
/** The text of every <t> inside, joined: rich text runs come as several. Phonetic runs (<rPh>) are left out. */
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)]
  .map(m => unescape(m[1] ?? '')).join('');

// ---------- workbook ----------

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function dateStyles(styles: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!styles) return out;
  const custom = new Map<number, string>();
  for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(attr(m[0], 'numFmtId')), code = attr(m[0], 'formatCode') ?? '';
    custom.set(id, code);
  }
  const isDateCode = (code: string) => {
    const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return /[ymd]/i.test(bare) && !/^general$/i.test(bare);
  };
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
  let i = 0;
  for (const m of xfs.matchAll(/<xf\b[^>]*?(?:\/>|>)/g)) {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    if (BUILTIN_DATE.has(id) || (custom.has(id) && isDateCode(custom.get(id)!))) out.add(i);
    i++;
  }
  return out;
}

const colIndex = (ref: string) => {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

function serialToDate(v: number, date1904: boolean): string {
  const ms = Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) + Math.round(v * 86400) * 1000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function readXlsx(buf: Buffer): Sheet[] {
  const files = unzip(buf);
  const wb = files.get('xl/workbook.xml')?.toString('utf8');
  if (!wb) throw new SheetReadError('damaged');
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(wb);
  const rels = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id'), t = attr(m[0], 'Target');
    if (id && t) target.set(id, t.replace(/^\/?(xl\/)?/, 'xl/'));
  }
  const shared = files.get('xl/sharedStrings.xml')?.toString('utf8');
  const strings = shared ? [...shared.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1])) : [];
  const dates = dateStyles(files.get('xl/styles.xml')?.toString('utf8'));

  const sheets: Sheet[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name') ?? `Sheet${sheets.length + 1}`;
    const rid = attr(m[0], 'r:id');
    const xml = rid ? files.get(target.get(rid) ?? '')?.toString('utf8') : undefined;
    if (!xml) continue;
    const rows: string[][] = [];
    for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const r = Number(attr(`<row${rm[1]}>`, 'r') ?? rows.length + 1) - 1;
      if (r >= MAX_ROWS) break;
      const row: string[] = [];
      let next = 0;
      for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const tag = `<c${cm[1]}>`;
        const ref = attr(tag, 'r');
        const c = ref ? colIndex(ref) : next;
        next = c + 1;
        if (c >= MAX_COLS) continue;
        const body = cm[2] ?? '';
        const type = attr(tag, 't');
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let text = '';
        if (type === 's') text = strings[Number(v)] ?? '';
        else if (type === 'inlineStr') text = textOf(body);
        else if (type === 'str' || type === 'e') text = unescape(v ?? '');
        else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
        else if (v !== undefined) {
          const num = Number(v);
          const style = Number(attr(tag, 's') ?? 0);
          text = Number.isFinite(num) && dates.has(style) ? serialToDate(num, date1904)
            : Number.isFinite(num) ? String(Math.round(num * 1e9) / 1e9) : unescape(v);
        }
        row[c] = text;
      }
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
      rows[r] = row;
    }
    // Empty rows stay, so a row's position is the row number Excel shows; only the empty tail goes.
    const all = Array.from(rows, r => r ?? []);
    while (all.length && !all[all.length - 1].some(v => v.trim() !== '')) all.pop();
    if (all.length) sheets.push({ name, rows: all });
  }
  if (!sheets.length) throw new SheetReadError('empty');
  return sheets;
}
