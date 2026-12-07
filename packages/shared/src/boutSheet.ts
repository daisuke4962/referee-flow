// A bout sheet, for days without Court Flow: an Excel or CSV list of bouts, one row each. Columns are
// matched from their headings as with the roster, then confirmed by the chair. The chair moves the
// day on with 次の試合へ; times in the sheet are only a guide.
import type { Competitor, DayBout } from './feed.ts';
import { readNat } from './referees.ts';

export const BOUT_FIELDS = ['court', 'no', 'cat', 'round', 'event', 'start', 'blue', 'blueNat', 'blueClub', 'red', 'redNat', 'redClub'] as const;
export type BoutField = typeof BOUT_FIELDS[number];
export type BoutMapping = Record<number, BoutField>;

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s　_\-・()（）［］\[\]【】:：*＊※.#]/g, '');

const SYNONYMS: Record<BoutField, string[]> = {
  court: ['コート', 'court', 'コート番号', '試合場', 'mat', 'ring'],
  no: ['試合番号', '番号', 'No', 'bout', 'boutno', 'match', 'matchno', '試合No'],
  cat: ['階級', 'カテゴリー', '種目', '部門', 'category', 'division', 'weight', 'class'],
  round: ['回戦', 'ラウンド', 'round', 'stage'],
  event: ['競技', 'キョルギプムセ', 'event', 'discipline'],
  start: ['開始', '開始時刻', '時刻', '予定時刻', 'start', 'time', 'starttime'],
  blue: ['青', '青選手', '青氏名', 'blue', 'bluename', 'チョン', '青コーナー'],
  blueNat: ['青国籍', '青国', 'bluenat', 'bluecountry', 'bluenoc'],
  blueClub: ['青所属', 'blueclub', 'blueteam'],
  red: ['赤', '赤選手', '赤氏名', 'red', 'redname', 'ホン', '赤コーナー'],
  redNat: ['赤国籍', '赤国', 'rednat', 'redcountry', 'rednoc'],
  redClub: ['赤所属', 'redclub', 'redteam'],
};

/** Guesses a field per heading: exact synonyms first, then headings containing one (longest first). */
export function guessBoutMapping(headings: string[]): BoutMapping {
  const out: BoutMapping = {};
  const used = new Set<BoutField>();
  const keys = headings.map(norm);
  const give = (i: number, f: BoutField) => { if (out[i] === undefined && !used.has(f)) { out[i] = f; used.add(f); } };
  keys.forEach((k, i) => { if (k) for (const f of BOUT_FIELDS) if (SYNONYMS[f].some(s => norm(s) === k)) { give(i, f); break; } });
  const cands = BOUT_FIELDS.flatMap(f => SYNONYMS[f].map(s => [f, norm(s)] as const)).filter(([, s]) => s.length >= 2).sort((a, b) => b[1].length - a[1].length);
  keys.forEach((k, i) => { if (k && k.length <= 20) for (const [f, s] of cands) if (k.includes(s)) { give(i, f); break; } });
  return out;
}

const clean = (s: string | undefined) => (s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const int = (s: string) => { const m = clean(s).match(/\d+/); return m ? Number(m[0]) : null; };

/** "9:30", "09:30:00", "930", or Excel's fraction of a day (0.395833…). Null when unreadable. */
export function readTime(s: string): number | null {
  const v = clean(s);
  if (!v) return null;
  let m = v.match(/^(\d{1,2})[:：時](\d{2})/);
  if (m) return +m[1] < 24 && +m[2] < 60 ? +m[1] * 3600 + +m[2] * 60 : null;
  m = v.match(/^(\d{1,2})(\d{2})$/);
  if (m) return +m[1] < 24 && +m[2] < 60 ? +m[1] * 3600 + +m[2] * 60 : null;
  const f = Number(v);
  if (Number.isFinite(f) && f > 0 && f < 1) return Math.round(f * 86400 / 60) * 60;
  return null;
}

export interface BoutSheetRead {
  bouts: DayBout[];
  competitors: Record<string, Competitor>;
  /** Rows left out (no court or no bout number), by row number from 1. */
  skipped: number[];
  /** Nationalities that could not be read (left unknown: not checked). */
  badNat: number[];
  courts: number;
}

/**
 * Reads the bout rows. Courts are numbered as in the sheet ("A" is 1); bouts keep the sheet's order on
 * each court, sorted by number. Without times, the live loop gives each 8 minutes from now.
 */
export function readBoutSheet(rows: string[][], headerRow: number, m: BoutMapping): BoutSheetRead {
  const col: Partial<Record<BoutField, number>> = {};
  for (const [c, f] of Object.entries(m)) col[f] = +c;
  const get = (r: string[], f: BoutField) => (col[f] === undefined ? '' : clean(r[col[f]!]));
  const bouts: DayBout[] = [];
  const competitors: Record<string, Competitor> = {};
  const skipped: number[] = [], badNat: number[] = [];
  const seen = new Set<string>();
  rows.slice(headerRow + 1).forEach((r, k) => {
    const rowNo = headerRow + k + 2;
    if (!r.some(v => clean(v))) return;
    const cv = get(r, 'court');
    const court = /^[A-Za-z]$/.test(cv) ? cv.toUpperCase().charCodeAt(0) - 64 : int(cv);
    const no = int(get(r, 'no'));
    if (!court || court > 50 || !no) { skipped.push(rowNo); return; }
    const id = `sheet|${court}-${no}`;
    if (seen.has(id)) { skipped.push(rowNo); return; }
    seen.add(id);
    const ev = get(r, 'event').toLowerCase();
    const event: 'K' | 'P' = /^(p|プムセ|품새|poomsae)/.test(ev) ? 'P' : 'K';
    const start = readTime(get(r, 'start')) ?? 0;
    const side = (who: 'blue' | 'red') => {
      const name = get(r, who);
      if (!name) return { entry: null, possible: [] };
      const natText = get(r, who === 'blue' ? 'blueNat' : 'redNat');
      const nat = natText ? readNat(natText) ?? '' : '';
      if (natText && !nat && !badNat.includes(rowNo)) badNat.push(rowNo);
      const club = get(r, who === 'blue' ? 'blueClub' : 'redClub');
      const e = `${id}|${who}`;
      competitors[e] = { name, nats: nat ? [nat] : [], clubs: club ? [club] : [], regions: [] };
      return { entry: e, possible: [e] };
    };
    const sides = event === 'K' ? [side('blue'), side('red')] : [];
    bouts.push({
      id, court: court - 1, no, label: `${court}-${no}`, event, catId: get(r, 'cat'), catName: get(r, 'cat'),
      round: get(r, 'round') || (event === 'P' ? 'P' : ''), start, end: start, sides,
      ...(event === 'P' ? { performers: [] } : {}),
    });
  });
  bouts.sort((a, b) => a.court - b.court || a.no - b.no);
  return { bouts, competitors, skipped, badNat, courts: Math.max(0, ...bouts.map(b => b.court + 1)) };
}
