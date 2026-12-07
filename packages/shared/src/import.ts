// Turning a roster sheet into referees. Sheets differ from one tournament to the next, so each column
// is matched to a field (guessed from its heading, then confirmed by the chair), and values are read
// leniently: full-width digits, "No.12", "日本" or "JP" for JPN.
import { blankReferee, freeNumbers, MAX_NO, nextNumber, readNat, refKey, type Referee } from './referees.ts';

export const FIELDS = ['no', 'name', 'lastName', 'firstName', 'nameEn', 'nat', 'rank', 'club', 'region', 'note'] as const;
export type Field = typeof FIELDS[number];
/** Column index -> field; a column not in the map is ignored. */
export type Mapping = Record<number, Field>;

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s　_\-・()（）［］\[\]【】:：*＊※.#]/g, '');

// Headings people write, by field. Compared after `norm`, exact first, then "contains".
const SYNONYMS: Record<Field, string[]> = {
  no: ['番号', 'No', 'No.', 'Number', '審判番号', '審判員番号', '登録番号', 'ID', 'ゼッケン', 'Referee No', '#'],
  name: ['氏名', '名前', 'お名前', '審判員名', '審判名', 'name', 'fullname', '漢字'],
  lastName: ['姓', '氏', 'lastname', 'surname', 'familyname'],
  firstName: ['名', 'firstname', 'givenname'],
  nameEn: ['ローマ字', 'ローマ字氏名', '英字', '英語表記', '英語名', 'nameen', 'englishname', 'romaji', 'namealphabet', 'アルファベット'],
  nat: ['国籍', '国', '国名', 'nationality', 'country', 'nat', 'noc', 'ioc', 'nation', '国・地域'],
  rank: ['審判ランク', 'ランク', '審判資格', '資格', '審判級', 'rank', 'refereerank', 'class', 'license', 'licence', 'grade', '級'],
  club: ['所属', '所属道場', '道場', 'クラブ', 'チーム', '団体', 'club', 'dojang', 'team', '所属団体'],
  region: ['地域', '都道府県', '県', '支部', '地区', 'region', 'prefecture', 'area', 'state', 'province'],
  note: ['備考', 'メモ', 'note', 'notes', 'remarks', 'コメント'],
};

/**
 * Guesses a field for each heading. `learned` (heading -> field from earlier imports) wins; then exact
 * synonyms, then headings that contain a synonym. A field is given to one column only.
 */
export function guessMapping(headings: string[], learned: Record<string, Field> = {}): Mapping {
  const out: Mapping = {};
  const used = new Set<Field>();
  const keys = headings.map(norm);
  const give = (i: number, f: Field) => { if (out[i] === undefined && !used.has(f)) { out[i] = f; used.add(f); } };
  keys.forEach((k, i) => { const f = learned[k]; if (k && f && (FIELDS as readonly string[]).includes(f)) give(i, f); });
  keys.forEach((k, i) => {
    if (!k) return;
    for (const f of FIELDS) if (SYNONYMS[f].some(s => norm(s) === k)) { give(i, f); break; }
  });
  keys.forEach((k, i) => {
    if (!k || k.length > 20) return;
    // Longer synonyms first, so "審判員番号" is not taken by something shorter.
    const cands = FIELDS.flatMap(f => SYNONYMS[f].map(s => [f, norm(s)] as const)).filter(([, s]) => s.length >= 2).sort((a, b) => b[1].length - a[1].length);
    for (const [f, s] of cands) if (k.includes(s)) { give(i, f); break; }
  });
  return out;
}

/** What to remember from a confirmed mapping: heading -> field. */
export function learnMapping(headings: string[], m: Mapping): Record<string, Field> {
  const out: Record<string, Field> = {};
  for (const [i, f] of Object.entries(m)) { const k = norm(headings[+i] ?? ''); if (k) out[k] = f; }
  return out;
}

/** The first row that looks like headings: the first with at least two cells filled in. */
export function guessHeaderRow(rows: string[][]): number {
  const i = rows.findIndex(r => r.filter(v => v.trim()).length >= 2);
  return i < 0 ? 0 : i;
}

// ---------- values ----------

const clean = (s: string | undefined) => (s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();

/** A roster number: "12", "１２", "No.12", "#12", "R-012". '' -> null; unreadable -> NaN. */
export function readNo(s: string): number | null {
  const v = clean(s).replace(/^(no\.?|#|r-?)\s*/i, '');
  if (!v) return null;
  if (!/^\d{1,4}(\.0+)?$/.test(v)) return NaN;
  const n = Math.round(Number(v));
  return n >= 1 && n <= MAX_NO ? n : NaN;
}

export type RowProblem = 'name' | 'nat' | 'no';

export interface ParsedRow {
  /** The line in the sheet, from 1. */
  line: number;
  ref: Referee;
  /** The number in the sheet; null when there was none (or it could not be read). */
  sheetNo: number | null;
  problems: RowProblem[];
}

/**
 * Reads the rows under the heading row. Numbers are left at 0 here; `planImport` gives them. A row
 * with nothing in the mapped columns is skipped.
 */
export function readRows(rows: string[][], headerRow: number, m: Mapping, newId: () => string): ParsedRow[] {
  const col: Partial<Record<Field, number>> = {};
  for (const [i, f] of Object.entries(m)) col[f] = +i;
  const get = (r: string[], f: Field) => (col[f] === undefined ? '' : clean(r[col[f]!]));
  const out: ParsedRow[] = [];
  rows.forEach((r, i) => {
    if (i <= headerRow) return;
    if (!Object.values(m).some(f => get(r, f))) return;
    const ref = blankReferee(newId(), 0);
    const problems: RowProblem[] = [];
    ref.name = get(r, 'name') || [get(r, 'lastName'), get(r, 'firstName')].filter(Boolean).join(' ');
    ref.nameEn = get(r, 'nameEn');
    if (!ref.name && !ref.nameEn) problems.push('name');
    const nat = readNat(get(r, 'nat'));
    if (nat === null) problems.push('nat');
    ref.nat = nat ?? '';
    ref.rank = get(r, 'rank');
    ref.club = get(r, 'club');
    ref.region = get(r, 'region');
    ref.note = get(r, 'note');
    for (const f of ['name', 'nameEn', 'rank', 'club', 'region'] as const) ref[f] = ref[f].slice(0, 100);
    ref.note = ref.note.slice(0, 500);
    const no = readNo(get(r, 'no'));
    if (Number.isNaN(no)) problems.push('no');
    out.push({ line: i + 1, ref, sheetNo: no === null || Number.isNaN(no) ? null : no, problems });
  });
  return out;
}

export interface ImportPlan {
  referees: Referee[];
  /** Already on the roster (same name and nationality): not added again. */
  skippedExisting: ParsedRow[];
  /** The same person twice in the sheet: the later rows are not added. */
  skippedRepeat: ParsedRow[];
  /** Rows whose number was taken (on the roster or higher up the sheet) and got a new one. */
  renumbered: { row: ParsedRow; no: number }[];
}

/**
 * What an import adds. Rows without a name are left out, as are rows the chair chose to skip. Numbers
 * from the sheet are kept when free; the others get the next numbers after the roster's highest.
 */
export function planImport(parsed: ParsedRow[], existing: Referee[], opts: { keepExisting?: boolean; skipRows?: Set<number> } = {}): ImportPlan {
  const plan: ImportPlan = { referees: [], skippedExisting: [], skippedRepeat: [], renumbered: [] };
  const known = new Set(existing.map(refKey));
  const seen = new Set<string>();
  const rows: ParsedRow[] = [];
  for (const row of parsed) {
    if (row.problems.includes('name') || opts.skipRows?.has(row.line)) continue;
    const k = refKey(row.ref);
    if (seen.has(k)) { plan.skippedRepeat.push(row); continue; }
    seen.add(k);
    if (!opts.keepExisting && known.has(k)) { plan.skippedExisting.push(row); continue; }
    rows.push(row);
  }
  const taken = new Set(existing.map(r => r.no));
  const numbered = new Map<ParsedRow, number>();
  for (const row of rows) {
    if (row.sheetNo !== null && !taken.has(row.sheetNo)) { numbered.set(row, row.sheetNo); taken.add(row.sheetNo); }
  }
  const missing = rows.filter(r => !numbered.has(r));
  const free = freeNumbers(taken, missing.length, nextNumber(taken));
  missing.forEach((row, i) => {
    numbered.set(row, free[i]);
    if (row.sheetNo !== null) plan.renumbered.push({ row, no: free[i] });
  });
  plan.referees = rows.filter(r => numbered.get(r) !== undefined).map(r => ({ ...r.ref, no: numbered.get(r)! }));
  return plan;
}
