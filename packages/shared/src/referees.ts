// The referees of a tournament. Each has a number (the key shown on screens), a name, a nationality
// (a three-letter code) and a rank, which is shown for reference only and never used in placing.
//
// At first every referee may take every role; the chair takes roles away from particular people.
import type { Day, Problem } from './settings.ts';

/**
 * Kyorugi: CR (centre referee), J (judge), TA (paper record), RJ (video review).
 * Poomsae: PR (the panel's referee), PJ (judge; standby judges are judges too).
 */
export const ROLES = ['CR', 'J', 'TA', 'RJ', 'PR', 'PJ'] as const;
export type Role = typeof ROLES[number];
export const KYORUGI_ROLES: readonly Role[] = ['CR', 'J', 'TA', 'RJ'];
export const POOMSAE_ROLES: readonly Role[] = ['PR', 'PJ'];

/** A time a referee is away on a day ("HH:MM", from before to). */
export interface Away { dayId: string; from: string; to: string }

export interface Referee {
  id: string;
  /** The number on the roster, shown on every screen. Unique within the tournament. */
  no: number;
  name: string;
  /** The name in roman letters, for overseas referees and the English screens. */
  nameEn: string;
  /** Three capital letters (IOC style, as WT uses), or '' when not known: then it is not checked. */
  nat: string;
  /** Free text, for reference. */
  rank: string;
  club: string;
  region: string;
  /** Roles this referee does not take. */
  cannot: Role[];
  /** The days they are there (day ids), or null for every day. */
  days: string[] | null;
  away: Away[];
  note: string;
}

export const MAX_NO = 9999;
export const MAX_REFEREES = 2000;

export function blankReferee(id: string, no: number): Referee {
  return { id, no, name: '', nameEn: '', nat: '', rank: '', club: '', region: '', cannot: [], days: null, away: [], note: '' };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function checkReferee(r: Referee, days: Day[]): Problem[] {
  const out: Problem[] = [];
  const p = (field: string, code: string) => out.push({ field, code });
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || r.id.length > 40) return [{ field: 'id', code: 'invalid' }];
  if (!Number.isInteger(r.no) || r.no < 1 || r.no > MAX_NO) p('no', 'invalid');
  for (const f of ['name', 'nameEn', 'rank', 'club', 'region'] as const) {
    if (typeof r[f] !== 'string' || r[f].length > 100) p(f, 'tooLong');
  }
  if (typeof r.name === 'string' && typeof r.nameEn === 'string' && !r.name.trim() && !r.nameEn.trim()) p('name', 'required');
  if (typeof r.nat !== 'string' || (r.nat !== '' && !/^[A-Z]{3}$/.test(r.nat))) p('nat', 'invalid');
  if (typeof r.note !== 'string' || r.note.length > 500) p('note', 'tooLong');
  if (!Array.isArray(r.cannot) || r.cannot.some(x => !ROLES.includes(x)) || new Set(r.cannot).size !== r.cannot.length) p('cannot', 'invalid');
  const dayIds = new Set(days.map(d => d.id));
  if (r.days !== null && (!Array.isArray(r.days) || r.days.some(d => !dayIds.has(d)) || new Set(r.days).size !== r.days.length)) p('days', 'invalid');
  if (!Array.isArray(r.away) || r.away.length > 20) p('away', 'invalid');
  else for (const a of r.away) {
    if (!a || !dayIds.has(a.dayId) || !TIME.test(a.from) || !TIME.test(a.to) || a.from >= a.to) { p('away', 'invalid'); break; }
  }
  return out;
}

/** The name to show: the one in the screen's language when there is one. */
export function refName(r: Referee, en = false): string {
  return (en ? r.nameEn || r.name : r.name || r.nameEn).trim();
}

/** For finding the same person again (in another sheet, a later tournament): the name and nationality. */
export function refKey(r: Pick<Referee, 'name' | 'nameEn' | 'nat'>): string {
  const n = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s　・.,'-]/g, '');
  return `${n(r.name) || n(r.nameEn)}|${r.nat}`;
}

/** The lowest numbers not yet taken, as many as asked for, from `from` up. */
export function freeNumbers(taken: Iterable<number>, count: number, from = 1): number[] {
  const used = new Set(taken);
  const out: number[] = [];
  for (let n = Math.max(1, from); out.length < count && n <= MAX_NO; n++) if (!used.has(n)) out.push(n);
  return out;
}

/** The next number after the highest taken (so new people go at the end of the roster). */
export function nextNumber(taken: Iterable<number>): number {
  let max = 0;
  for (const n of taken) if (n > max) max = n;
  return max + 1;
}

/** How to order the roster when the numbers are given again. */
export type RenumberOrder = 'current' | 'nat' | 'name';

/** New numbers, from `start` in the order chosen: referee id -> number. */
export function renumber(refs: Referee[], order: RenumberOrder, start: number, en = false): Record<string, number> {
  const list = [...refs].sort((a, b) => a.no - b.no);
  const byName = (a: Referee, b: Referee) => refName(a, en).localeCompare(refName(b, en), en ? 'en' : 'ja');
  // By code; those with no nationality last.
  const natOrder = (a: Referee, b: Referee) => Number(!a.nat) - Number(!b.nat) || (a.nat < b.nat ? -1 : a.nat > b.nat ? 1 : 0);
  if (order === 'nat') list.sort((a, b) => natOrder(a, b) || byName(a, b) || a.no - b.no);
  if (order === 'name') list.sort((a, b) => byName(a, b) || a.no - b.no);
  return Object.fromEntries(list.map((r, i) => [r.id, start + i]));
}

// ---------- nationality ----------

// Codes as WT and the IOC write them, with the names and two-letter codes people put in sheets.
// Any other three capital letters are taken as they are.
const NATIONS = `
JPN|日本|Japan|JP KOR|韓国,大韓民国|Korea,South Korea,Republic of Korea|KR PRK|北朝鮮|North Korea,DPR Korea|KP
CHN|中国,中華人民共和国|China|CN TPE|台湾,チャイニーズタイペイ|Chinese Taipei,Taiwan|TW HKG|香港|Hong Kong|HK
MAC|マカオ|Macau,Macao|MO MGL|モンゴル|Mongolia|MN PHI|フィリピン|Philippines|PH THA|タイ|Thailand|TH
VIE|ベトナム|Vietnam,Viet Nam|VN MAS|マレーシア|Malaysia|MY SGP|シンガポール|Singapore|SG INA|インドネシア|Indonesia|ID
IND|インド|India|IN NEP|ネパール|Nepal|NP PAK|パキスタン|Pakistan|PK BAN|バングラデシュ|Bangladesh|BD
SRI|スリランカ|Sri Lanka|LK KAZ|カザフスタン|Kazakhstan|KZ UZB|ウズベキスタン|Uzbekistan|UZ KGZ|キルギス|Kyrgyzstan|KG
TJK|タジキスタン|Tajikistan|TJ IRI|イラン|Iran|IR IRQ|イラク|Iraq|IQ JOR|ヨルダン|Jordan|JO
KSA|サウジアラビア|Saudi Arabia|SA UAE|アラブ首長国連邦|United Arab Emirates|AE AFG|アフガニスタン|Afghanistan|AF
LBN|レバノン|Lebanon|LB AUS|オーストラリア|Australia|AU NZL|ニュージーランド|New Zealand|NZ
USA|アメリカ,アメリカ合衆国,米国|United States,USA,America|US CAN|カナダ|Canada|CA MEX|メキシコ|Mexico|MX
BRA|ブラジル|Brazil|BR ARG|アルゼンチン|Argentina|AR CHI|チリ|Chile|CL COL|コロンビア|Colombia|CO
PER|ペルー|Peru|PE VEN|ベネズエラ|Venezuela|VE DOM|ドミニカ共和国|Dominican Republic|DO CUB|キューバ|Cuba|CU
PUR|プエルトリコ|Puerto Rico|PR GBR|イギリス,英国|Great Britain,United Kingdom,UK|GB FRA|フランス|France|FR
GER|ドイツ|Germany|DE ITA|イタリア|Italy|IT ESP|スペイン|Spain|ES POR|ポルトガル|Portugal|PT
NED|オランダ|Netherlands|NL BEL|ベルギー|Belgium|BE SUI|スイス|Switzerland|CH AUT|オーストリア|Austria|AT
DEN|デンマーク|Denmark|DK SWE|スウェーデン|Sweden|SE NOR|ノルウェー|Norway|NO FIN|フィンランド|Finland|FI
IRL|アイルランド|Ireland|IE POL|ポーランド|Poland|PL CZE|チェコ|Czechia,Czech Republic|CZ SVK|スロバキア|Slovakia|SK
HUN|ハンガリー|Hungary|HU CRO|クロアチア|Croatia|HR SRB|セルビア|Serbia|RS SLO|スロベニア|Slovenia|SI
BIH|ボスニア・ヘルツェゴビナ|Bosnia and Herzegovina|BA MKD|北マケドニア|North Macedonia|MK GRE|ギリシャ|Greece|GR
BUL|ブルガリア|Bulgaria|BG ROU|ルーマニア|Romania|RO MDA|モルドバ|Moldova|MD TUR|トルコ|Turkey,Turkiye|TR
UKR|ウクライナ|Ukraine|UA RUS|ロシア|Russia|RU BLR|ベラルーシ|Belarus|BY AZE|アゼルバイジャン|Azerbaijan|AZ
GEO|ジョージア|Georgia|GE ARM|アルメニア|Armenia|AM ISR|イスラエル|Israel|IL CYP|キプロス|Cyprus|CY
LAT|ラトビア|Latvia|LV LTU|リトアニア|Lithuania|LT EST|エストニア|Estonia|EE EGY|エジプト|Egypt|EG
MAR|モロッコ|Morocco|MA TUN|チュニジア|Tunisia|TN ALG|アルジェリア|Algeria|DZ NGR|ナイジェリア|Nigeria|NG
NIG|ニジェール|Niger|NE CIV|コートジボワール|Cote d'Ivoire,Ivory Coast|CI SEN|セネガル|Senegal|SN
RSA|南アフリカ|South Africa|ZA KEN|ケニア|Kenya|KE GAB|ガボン|Gabon|GA
`;

const ISO3 = `
DEU:GER NLD:NED CHE:SUI PRT:POR DNK:DEN HRV:CRO SVN:SLO GRC:GRE BGR:BUL IRN:IRI SAU:KSA ARE:UAE PHL:PHI
VNM:VIE MYS:MAS IDN:INA TWN:TPE MNG:MGL ZAF:RSA NGA:NGR NER:NIG LVA:LAT CHL:CHI PRI:PUR NPL:NEP LKA:SRI
BGD:BAN KWT:KUW OMN:OMA
`;

const normNat =(s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s　・.'’()-]/g, '');

const NAT_LOOKUP: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const item of NATIONS.trim().split(/\s(?=[A-Z]{3}\|)/)) {
    const [code, ja, en, iso] = item.trim().split('|');
    for (const name of [...ja.split(','), ...en.split(','), iso]) m.set(normNat(name), code);
  }
  // ISO three-letter codes that differ from the sports codes.
  for (const pair of ISO3.trim().split(/\s+/)) { const [iso, code] = pair.split(':'); m.set(normNat(iso), code); }
  return m;
})();

/** The Japanese name for a code, when known (for the list on screen). */
export const NAT_NAMES_JA: Record<string, string> = Object.fromEntries(
  NATIONS.trim().split(/\s(?=[A-Z]{3}\|)/).map(item => { const [code, ja] = item.trim().split('|'); return [code, ja.split(',')[0]]; }),
);

/**
 * A nationality as written in a sheet, as a code: "JPN", "jpn", "JP", "日本", "Japan" all give "JPN".
 * '' for an empty cell; null when it cannot be read.
 */
export function readNat(raw: string): string | null {
  const s = raw.normalize('NFKC').trim();
  if (!s) return '';
  const hit = NAT_LOOKUP.get(normNat(s));
  if (hit) return hit;
  if (/^[A-Za-z]{3}$/.test(s)) return s.toUpperCase();
  return null;
}
