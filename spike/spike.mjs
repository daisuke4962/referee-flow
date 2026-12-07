// Referee Flow spike (stage 1). Plain Node, no dependencies.
//
// Simulates a kyorugi tournament day bout by bout and assigns referees the way the requirements doc
// says: each court's next 5 bouts are filled ahead, a bout is confirmed when it is 3 ahead, and the
// rest stay tentative and may change. Reports how well the conditions hold, how even the load is, how
// often a confirmed panel has to change, how long bouts wait for a referee, and how long a re-plan takes.
//
//   node spike.mjs                       every scenario x seeds 1-5 x method x unknown -> results.md
//   node spike.mjs intl 3 L soft         one run, printed in detail
//
// Methods: G = greedy only; L = greedy, then local search (replace / swap) on the tentative bouts.
// Unknown sides ("winner of 3-8"): hard = avoid every competitor who may come; soft = weigh by chance.
import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';

// ---------------------------------------------------------------------------------------------------
// World

const WORLD = {
  Asia: ['JPN', 'KOR', 'CHN', 'TPE', 'THA', 'VIE', 'PHI', 'IRI', 'JOR', 'UZB', 'KAZ', 'MGL', 'IND', 'MAS', 'INA', 'HKG', 'SGP', 'NEP'],
  Europe: ['ESP', 'FRA', 'GBR', 'GER', 'ITA', 'TUR', 'CRO', 'SRB', 'GRE', 'NED', 'BEL', 'POL', 'POR', 'SWE', 'AZE'],
  PanAm: ['USA', 'MEX', 'BRA', 'ARG', 'CAN', 'DOM', 'COL', 'CHI', 'PER', 'CRC'],
  Africa: ['EGY', 'MAR', 'TUN', 'NGR', 'CIV', 'SEN', 'RSA', 'KEN'],
  Oceania: ['AUS', 'NZL', 'FIJ', 'SAM'],
};
const CONT = new Map();
for (const [k, xs] of Object.entries(WORLD)) for (const c of xs) CONT.set(c, k);

const OFFICIAL = { natAth: 'must', contAth: 'soft', natPanel: 'must', contPanel: 'soft', clubAth: 'off' };
const OPEN = { natAth: 'off', contAth: 'off', natPanel: 'off', contPanel: 'off', clubAth: 'off' };
const KY = { CR: 1, J: 3, TA: 1, RJ: 1 };

const BASE_INTL = { courts: 6, refs: 100, athletes: 320, world: 'all', host: 'JPN', hostShare: 0.12, refHost: 8, cap: 4, mode: 'bout', roles: KY, conds: OFFICIAL, breaks: true };
const BASE_OPEN = { courts: 4, refs: 30, athletes: 260, world: 'JP', host: 'JPN', hostShare: 1, refHost: 30, cap: 99, mode: 'court', roles: KY, conds: OPEN, breaks: false, clubs: 30 };
const SCEN = {
  intl: { ...BASE_INTL, note: '国際オープン、公式の条件、100人・6面、試合ごと' },
  tight: { ...BASE_INTL, refs: 56, note: '同じで審判56人（6面×6役＝36人が同時に要る）' },
  asia: { ...BASE_INTL, world: 'Asia', host: 'KOR', refs: 80, cap: 6, note: 'アジア選手権（全員アジア）、80人' },
  'intl-court': { ...BASE_INTL, mode: 'court', breaks: false, note: '国際オープンをコート固定で' },
  open: { ...BASE_OPEN, note: '国内オープン、条件なし、30人・4面、コート固定' },
  'open-club': { ...BASE_OPEN, conds: { ...OPEN, clubAth: 'soft' }, note: '同じで「所属が同じでない」をなるべく' },
  'open-bout': { ...BASE_OPEN, mode: 'bout', conds: { ...OPEN, clubAth: 'soft' }, note: '同じ条件で試合ごと（どのコートにも入る）' },
};

// Planning numbers.
const D = 8; // minutes a bout takes in the plan, change-over included
const MOVE = 2; // minutes to get from one court to another
const WINDOW = 5; // bouts filled ahead on each court
const CONFIRM = 3; // bouts confirmed ahead
const LS_ITER = 400;
// Costs.
const W0 = { fair: 1, role: 0.5, move: 0.5, tight: 2, TIGHT: 4, unk: 6, nat: 8, cont: 3, cpanel: 2, club: 4 };

// ---------------------------------------------------------------------------------------------------
// Random

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffle = (r, xs) => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const weighted = (r, xs, ws) => {
  let t = r() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < xs.length; i++) if ((t -= ws[i]) < 0) return xs[i];
  return xs[xs.length - 1];
};
const lognormal = (r, s) => {
  const z = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  return Math.exp(s * z - (s * s) / 2);
};

// ---------------------------------------------------------------------------------------------------
// Tournament

function makeTournament(sc, seed) {
  const r = rng(seed * 7919 + 17);
  const pool = sc.world === 'all' ? [...CONT.keys()] : sc.world === 'JP' ? ['JPN'] : WORLD[sc.world];
  const others = shuffle(r, pool.filter(c => c !== sc.host));
  const ow = others.map((_, i) => 1 / (i + 2));
  const nat = () => (!others.length || r() < sc.hostShare ? sc.host : weighted(r, others, ow));
  const clubs = Array.from({ length: sc.clubs ?? 0 }, (_, i) => `C${i + 1}`);
  const cw = clubs.map((_, i) => 1 / (i + 1));
  const club = () => (clubs.length ? weighted(r, clubs, cw) : '');

  const A = [];
  const cats = [];
  let n = 0;
  while (n < sc.athletes) {
    let size = Math.min(sc.athletes - n, 2 + Math.floor(r() * r() * 22));
    if (size < 2) { const last = cats[cats.length - 1]; const a = { id: A.length, nat: nat(), club: club() }; A.push(a); last.ents.push(a.id); n++; continue; }
    const cat = { id: cats.length, ents: [], rounds: [] };
    for (let i = 0; i < size; i++) { const c = nat(); const a = { id: A.length, nat: c, cont: CONT.get(c), club: club() }; A.push(a); cat.ents.push(a.id); }
    cats.push(cat);
    n += size;
  }
  for (const a of A) a.cont = CONT.get(a.nat);

  const B = [];
  for (const cat of cats) bracket(cat, r, B);

  // Each category runs whole on one court (as Court Flow does); courts balanced by bout count.
  const load = new Array(sc.courts).fill(0);
  const per = Array.from({ length: sc.courts }, () => []);
  for (const cat of [...cats].sort((a, b) => b.n - a.n)) {
    let c = 0;
    for (let i = 1; i < sc.courts; i++) if (load[i] < load[c]) c = i;
    load[c] += cat.n;
    per[c].push(cat);
  }
  // Two categories in progress on a court at once, a round at a time, so the window holds bouts
  // whose sides are not known yet, as on the day.
  const courts = per.map((cs, c) => {
    const queue = shuffle(r, cs);
    const active = [];
    const seq = [];
    while (queue.length || active.length) {
      while (active.length < 2 && queue.length) active.push({ cat: queue.shift(), round: 0 });
      for (const x of [...active]) {
        for (const id of x.cat.rounds[x.round]) { B[id].court = c; seq.push(id); }
        if (++x.round >= x.cat.rounds.length) active.splice(active.indexOf(x), 1);
      }
    }
    return seq;
  });

  // Referees.
  const refs = [];
  const count = new Map();
  const addRef = c => { refs.push({ id: refs.length, nat: c, cont: CONT.get(c), club: '' }); count.set(c, (count.get(c) ?? 0) + 1); };
  for (let i = 0; i < Math.min(sc.refHost, sc.refs); i++) addRef(sc.host);
  let guard = 0;
  while (refs.length < sc.refs && guard++ < 100000) {
    const c = r() < 0.5 && others.length ? weighted(r, others, ow) : pool[Math.floor(r() * pool.length)];
    if ((count.get(c) ?? 0) >= sc.cap) continue;
    addRef(c);
  }
  // Open tournaments: referees are often instructors at a club with competitors.
  for (const f of refs) if (clubs.length && r() < 0.6) f.club = club();
  // A 40-minute break each, staggered between 11:00 and 14:00.
  for (const f of refs) f.brk = sc.breaks ? (s => [s, s + 40])(660 + r() * 140) : null;

  // Court-fixed: share referees out so each court has as many, and nationalities and continents spread.
  if (sc.mode === 'court') {
    const teams = Array.from({ length: sc.courts }, () => []);
    const order = [...refs].sort((a, b) => (count.get(b.nat) ?? 0) - (count.get(a.nat) ?? 0) || a.id - b.id);
    for (const f of order) {
      let best = 0, bk = null;
      for (let c = 0; c < sc.courts; c++) {
        const t = teams[c];
        const k = [t.length, t.filter(x => x.nat === f.nat).length, t.filter(x => x.cont === f.cont).length, f.club ? t.filter(x => x.club === f.club).length : 0];
        if (!bk || lexLess(k, bk)) { best = c; bk = k; }
      }
      teams[best].push(f);
      f.court = best;
    }
  }
  return { A, B, cats, courts, refs };
}

function lexLess(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** Standard seeding: the rank that sits in each place, so byes (ranks past the entry count) meet the top seeds. */
function seedOrder(P) {
  let o = [0];
  while (o.length < P) { const m = o.length * 2; o = o.flatMap(x => [x, m - 1 - x]); }
  return o;
}

function bracket(cat, r, B) {
  const n = cat.ents.length;
  let P = 1;
  while (P < n) P *= 2;
  const ents = shuffle(r, cat.ents);
  let feeds = seedOrder(P).map(rank => (rank < n ? { k: 'entry', a: ents[rank] } : null));
  cat.n = 0;
  while (feeds.length > 1) {
    const next = [], round = [];
    for (let i = 0; i < feeds.length; i += 2) {
      const f0 = feeds[i], f1 = feeds[i + 1];
      if (f0 && f1) {
        const b = { id: B.length, cat: cat.id, feeds: [f0, f1], court: -1, slots: [], confirmed: false, start: null, end: null, winner: null };
        B.push(b); round.push(b.id); next.push({ k: 'win', b: b.id }); cat.n++;
      } else next.push(f0 || f1);
    }
    if (round.length) cat.rounds.push(round);
    feeds = next;
  }
}

// ---------------------------------------------------------------------------------------------------
// One run

/**
 * v: { method: 'G' | 'L', unk: 'hard' | 'soft', keep: bool, tight: minutes }.
 * keep: a confirmed referee stays even when the times say they will be late (the bout waits);
 * otherwise the chair swaps them. tight: wanted slack before a bout on another court.
 */
function run(scName, seed, v, verbose = false) {
  const { method, unk, keep } = v;
  const W = { ...W0, TIGHT: v.tight ?? W0.TIGHT, move: v.move ?? W0.move };
  const sc = SCEN[scName];
  const T = makeTournament(sc, seed);
  const { A, B, refs } = T;
  const conds = sc.conds;
  const roles = Object.entries(sc.roles).flatMap(([k, n]) => Array.from({ length: n }, (_, i) => (n > 1 ? `${k}${i + 1}` : k)));
  const roleKey = role => role.replace(/\d+$/, '');
  for (const b of B) b.slots = roles.map(role => ({ role, ref: null }));
  const r = rng(seed * 31 + 5);
  for (const b of B) { b.dur = D * lognormal(r, 0.25); b.coin = r(); }
  const lr = rng(seed * 101 + 7); // local search

  const R = refs.length;
  const served = new Float64Array(R);
  const roleServed = refs.map(() => ({}));
  const freeAt = new Float64Array(R).fill(-Infinity);
  const lastCourt = new Int32Array(R).fill(-1);
  const courts = T.courts.map(seq => ({ seq, next: 0, readyAt: 540, running: null }));
  const st = { bouts: B.length, short: 0, mustViol: 0, contAth: 0, contPanel: 0, club: 0, chgNat: 0, chgTime: 0, waits: 0, waitMin: 0, unkAtConfirm: 0, confirmed: 0, ms: [], end: 540 };
  let now = 540;

  // Who may be on each side, and the chance, as known now.
  const memo = new Map();
  const known = b => b.end !== null && b.end <= now;
  const dist = f => {
    if (f.k === 'entry') return new Map([[f.a, 1]]);
    const b = B[f.b];
    if (known(b)) return new Map([[b.winner, 1]]);
    let m = memo.get(f.b);
    if (m) return m;
    m = new Map();
    for (const g of b.feeds) for (const [a, p] of dist(g)) m.set(a, (m.get(a) ?? 0) + p / 2);
    memo.set(f.b, m);
    return m;
  };
  const sides = b => b.feeds.map(dist);

  // Commitments of each referee in the current plan: running bouts and the bouts in the windows.
  let com = refs.map(() => []);
  let load = new Float64Array(R);
  const addCom = (rid, b) => { com[rid].push(b); load[rid]++; };
  const delCom = (rid, b) => { const l = com[rid]; l.splice(l.indexOf(b), 1); load[rid]--; };
  const runEnd = b => Math.max(now + 1, b.start + D);
  const span = b => (b.start !== null ? [b.start, runEnd(b)] : [b.estS, b.estE]);

  // Continent counts among those who score (CR and J): six people cannot cover five continents.
  const scoring = slot => /^(CR|J)/.test(slot.role);

  // anyTime: ignore times altogether. tol: a referee who will be at most this many minutes late still counts.
  function feasible(rid, b, slot, anyTime = false, tol = 0) {
    const f = refs[rid];
    if (sc.mode === 'court' && f.court !== b.court) return false;
    if (!anyTime && f.brk && b.estS < f.brk[1] && f.brk[0] < b.estE) return false;
    for (const x of com[rid]) {
      if (x === b) return false;
      if (anyTime) continue;
      const [s, e] = span(x);
      const gap = x.court === b.court ? 0 : MOVE;
      if (!(e + gap <= b.estS || b.estE + gap <= s)) {
        if (s < b.estS && e + gap - b.estS <= tol) continue;
        return false;
      }
    }
    if (conds.natAth === 'must') {
      for (const d of sides(b)) if (d.size === 1 || unk === 'hard') for (const a of d.keys()) if (A[a].nat === f.nat) return false;
    }
    if (conds.natPanel === 'must') for (const o of b.slots) if (o !== slot && o.ref !== null && refs[o.ref].nat === f.nat) return false;
    return true;
  }

  function cost(rid, b, slot) {
    const f = refs[rid];
    let c = W.fair * load[rid] + W.role * (roleServed[rid][roleKey(slot.role)] ?? 0);
    for (const d of sides(b)) {
      let pn = 0, pc = 0, pk = 0;
      for (const [a, p] of d) { const x = A[a]; if (x.nat === f.nat) pn += p; if (x.cont === f.cont) pc += p; if (f.club && x.club === f.club) pk += p; }
      if (conds.natAth === 'must' && d.size > 1 && unk === 'soft') c += W.unk * pn;
      if (conds.natAth === 'soft') c += W.nat * pn;
      if (conds.contAth === 'soft' && scoring(slot)) c += W.cont * pc;
      if (conds.clubAth === 'soft') c += W.club * pk;
    }
    for (const o of b.slots) {
      if (o === slot || o.ref === null) continue;
      const g = refs[o.ref];
      if (conds.contPanel === 'soft' && scoring(slot) && scoring(o) && g.cont === f.cont) c += W.cpanel;
      if (conds.natPanel === 'soft' && g.nat === f.nat) c += W.nat;
    }
    let prev = null, pe = -Infinity;
    for (const x of com[rid]) { if (x === b) continue; const [, e] = span(x); if (e <= b.estS && e > pe) { prev = x; pe = e; } }
    if (prev && prev.court !== b.court) {
      c += W.move;
      const slack = b.estS - (pe + MOVE);
      if (slack < W.TIGHT) c += (W.tight * (W.TIGHT - slack)) / W.TIGHT;
    }
    return c;
  }

  function assign(b, slot, rid) { slot.ref = rid; addCom(rid, b); }
  function unassign(b, slot) { delCom(slot.ref, b); slot.ref = null; }

  function fillBout(b) {
    for (;;) {
      let best = null;
      for (const slot of b.slots) {
        if (slot.ref !== null) continue;
        const cands = [];
        for (let rid = 0; rid < R; rid++) if (feasible(rid, b, slot)) cands.push(rid);
        if (cands.length && (!best || cands.length < best.cands.length)) best = { slot, cands };
      }
      if (!best) return;
      let pick = -1, pc = Infinity;
      for (const rid of best.cands) { const c = cost(rid, b, best.slot); if (c < pc) { pc = c; pick = rid; } }
      assign(b, best.slot, pick);
    }
  }

  function refresh() {
    const t0 = performance.now();
    memo.clear();
    const win = [];
    for (const ct of courts) {
      const est = ct.running && ct.running.end > now ? runEnd(ct.running) : Math.max(now, ct.readyAt);
      for (let k = 0; k < WINDOW && ct.next + k < ct.seq.length; k++) {
        const b = B[ct.seq[ct.next + k]];
        b.estS = est + k * D; b.estE = b.estS + D; b.k = k;
        win.push(b);
        if (k < CONFIRM && !b.confirmed) {
          b.confirmed = true; st.confirmed++;
          if (sides(b).some(d => d.size > 1)) st.unkAtConfirm++;
        }
      }
    }
    // The plan as it stands: running bouts and what the windows hold.
    com = refs.map(() => []);
    load = Float64Array.from(served);
    for (const ct of courts) if (ct.running && ct.running.end > now) for (const s of ct.running.slots) com[s.ref].push(ct.running);
    for (const b of win) for (const s of b.slots) if (s.ref !== null) addCom(s.ref, b);
    // What no longer holds: a side now known, or times that have moved.
    for (const b of win) for (const s of b.slots) {
      if (s.ref === null) continue;
      const rid = s.ref;
      unassign(b, s);
      if (feasible(rid, b, s, keep && b.confirmed, b.confirmed ? v.tol ?? 0 : 0)) { assign(b, s, rid); continue; }
      if (b.confirmed) {
        const natClash = conds.natAth === 'must' && sides(b).some(d => [...d.keys()].some(a => A[a].nat === refs[rid].nat));
        if (natClash) st.chgNat++; else st.chgTime++;
      }
    }
    win.sort((a, b) => a.estS - b.estS);
    for (const b of win) fillBout(b);
    if (method === 'L') localSearch(win.filter(b => b.k >= CONFIRM));
    st.ms.push(performance.now() - t0);
  }

  function localSearch(bs) {
    const slots = bs.flatMap(b => b.slots.filter(s => s.ref !== null).map(s => ({ b, s })));
    if (!slots.length) return;
    for (let it = 0; it < LS_ITER; it++) {
      const x = slots[Math.floor(lr() * slots.length)];
      const cur = x.s.ref;
      if (lr() < 0.5) {
        const cand = Math.floor(lr() * R);
        if (cand === cur) continue;
        unassign(x.b, x.s);
        const before = cost(cur, x.b, x.s);
        if (feasible(cand, x.b, x.s) && cost(cand, x.b, x.s) < before - 1e-9) assign(x.b, x.s, cand);
        else assign(x.b, x.s, cur);
      } else {
        const y = slots[Math.floor(lr() * slots.length)];
        const other = y.s.ref;
        if (y.b === x.b || other === cur) continue;
        unassign(x.b, x.s); unassign(y.b, y.s);
        const before = cost(cur, x.b, x.s) + cost(other, y.b, y.s);
        let ok = false;
        if (feasible(other, x.b, x.s)) {
          assign(x.b, x.s, other);
          if (feasible(cur, y.b, y.s)) {
            const after = cost(other, x.b, x.s) + cost(cur, y.b, y.s);
            if (after < before - 1e-9) { assign(y.b, y.s, cur); ok = true; }
          }
          if (!ok) unassign(x.b, x.s);
        }
        if (!ok) { assign(x.b, x.s, cur); assign(y.b, y.s, other); }
      }
    }
  }

  function startBout(c) {
    const ct = courts[c];
    const b = B[ct.seq[ct.next]];
    refresh();
    // Still empty: the chair puts in whoever is free soonest, conditions or not.
    for (const s of b.slots) {
      if (s.ref !== null) continue;
      st.short++;
      if (verbose) {
        const onBreak = refs.filter(f => f.brk && b.estS < f.brk[1] && f.brk[0] < b.estE).length;
        const busy = refs.filter(f => com[f.id].some(x => x !== b)).length;
        console.log(`empty at ${hm(now)} court ${c} ${s.role}: on break ${onBreak}, with other bouts ${busy}, in this panel ${b.slots.filter(o => o.ref !== null).length}`);
      }
      let pick = -1, pt = Infinity;
      for (let rid = 0; rid < R; rid++) {
        if (b.slots.some(o => o.ref === rid)) continue;
        const t = freeAt[rid] + (lastCourt[rid] >= 0 && lastCourt[rid] !== c ? MOVE : 0);
        if (t < pt) { pt = t; pick = rid; }
      }
      assign(b, s, pick);
    }
    let ready = ct.readyAt;
    for (const s of b.slots) ready = Math.max(ready, freeAt[s.ref] + (lastCourt[s.ref] >= 0 && lastCourt[s.ref] !== c ? MOVE : 0));
    if (ready > ct.readyAt + 1e-9) { st.waits++; st.waitMin += ready - ct.readyAt; }
    const ath = b.feeds.map(f => (f.k === 'entry' ? f.a : B[f.b].winner));
    b.start = ready;
    b.end = ready + b.dur;
    b.winner = b.coin < 0.5 ? ath[0] : ath[1];
    // What actually held, with the competitors known.
    let must = false, cont = false, cpanel = false, club = false;
    const panel = b.slots.map(s => refs[s.ref]);
    const sc4 = b.slots.map(scoring);
    panel.forEach((f, i) => {
      for (const a of ath) {
        if (A[a].nat === f.nat && conds.natAth === 'must') must = true;
        if (A[a].cont === f.cont && sc4[i]) cont = true;
        if (f.club && A[a].club === f.club) club = true;
      }
    });
    for (let i = 0; i < panel.length; i++) for (let j = i + 1; j < panel.length; j++) {
      if (panel[i].nat === panel[j].nat && conds.natPanel === 'must') must = true;
      if (panel[i].cont === panel[j].cont && sc4[i] && sc4[j]) cpanel = true;
    }
    if (must) st.mustViol++;
    if (cont && conds.contAth !== 'off') st.contAth++;
    if (cpanel && conds.contPanel !== 'off') st.contPanel++;
    if (club && conds.clubAth !== 'off') st.club++;
    for (const s of b.slots) {
      served[s.ref]++;
      const k = roleKey(s.role);
      roleServed[s.ref][k] = (roleServed[s.ref][k] ?? 0) + 1;
      freeAt[s.ref] = b.end;
      lastCourt[s.ref] = c;
    }
    ct.running = b;
    ct.next++;
    ct.readyAt = b.end;
    st.end = Math.max(st.end, b.end);
  }

  for (;;) {
    let c = -1;
    for (let i = 0; i < courts.length; i++) if (courts[i].next < courts[i].seq.length && (c < 0 || courts[i].readyAt < courts[c].readyAt)) c = i;
    if (c < 0) break;
    now = Math.max(now, courts[c].readyAt);
    startBout(c);
  }

  // Load: everyone, or per court team when courts are fixed.
  const spreadOf = xs => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return { sd: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length), range: Math.max(...xs) - Math.min(...xs), mean: m }; };
  const groups = sc.mode === 'court' ? T.courts.map((_, c) => refs.filter(f => f.court === c).map(f => f.id)) : [refs.map(f => f.id)];
  let sd = 0, range = 0, crRange = 0, mean = 0;
  for (const g of groups) {
    const s = spreadOf(g.map(i => served[i]));
    sd += s.sd / groups.length; range = Math.max(range, s.range); mean += s.mean / groups.length;
    crRange = Math.max(crRange, spreadOf(g.map(i => roleServed[i].CR ?? 0)).range);
  }
  const ms = st.ms;
  const out = {
    ...st, ms: undefined, sd, range, crRange, mean,
    msAvg: ms.reduce((a, b) => a + b, 0) / ms.length, msMax: Math.max(...ms),
    refs: R, courts: sc.courts,
  };
  if (verbose) {
    console.log(`${scName} seed ${seed} ${JSON.stringify(v)}: ${sc.note}`);
    console.log(out);
    const by = new Map();
    for (const f of refs) by.set(f.nat, (by.get(f.nat) ?? 0) + 1);
    console.log('referees by country', Object.fromEntries([...by].sort((a, b) => b[1] - a[1])));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Main

const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const args = process.argv.slice(2);
// The variants compared. Unknown sides only matter where nationality is a must.
const VARIANTS = [
  { label: 'G', method: 'G', unk: 'soft', keep: false },
  { label: 'L', method: 'L', unk: 'soft', keep: false },
  { label: 'L hard', method: 'L', unk: 'hard', keep: false, natOnly: true },
  { label: 'L slack8', method: 'L', unk: 'soft', keep: false, tight: 8 },
  { label: 'L slack12', method: 'L', unk: 'soft', keep: false, tight: 12 },
  { label: 'L s8 tol3', method: 'L', unk: 'soft', keep: false, tight: 8, tol: 3 },
  { label: 'L s12 tol3', method: 'L', unk: 'soft', keep: false, tight: 12, tol: 3 },
  { label: 'L s12 stay', method: 'L', unk: 'soft', keep: false, tight: 12, move: 3 },
  { label: 'L keep', method: 'L', unk: 'soft', keep: true },
];
if (args[0] === 'sweep') {
  // How many referees 6 courts need: intl with the referee count varied.
  const v = VARIANTS.find(x => x.label === (args[1] ?? 'L s8 tol3'));
  const out = [`# Referees needed for 6 courts (${v.label}), seeds 1-5`, '', '| Referees | Empty at start | Must broken | Confirmed changed | Bouts waiting | Minutes waited | Bouts per referee |', '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const n of [56, 60, 64, 68, 72, 80, 90]) {
    SCEN.sweep = { ...SCEN.intl, refs: n };
    const rs = [1, 2, 3, 4, 5].map(s => run('sweep', s, v));
    const avg = k => rs.reduce((a, x) => a + x[k], 0) / rs.length;
    const line = `| ${n} | ${avg('short').toFixed(1)} | ${avg('mustViol').toFixed(1)} | ${(avg('chgNat') + avg('chgTime')).toFixed(1)} | ${avg('waits').toFixed(1)} | ${avg('waitMin').toFixed(0)} | ${avg('mean').toFixed(1)} |`;
    console.log(line);
    out.push(line);
  }
  writeFileSync(new URL('./sweep.md', import.meta.url), out.join('\n') + '\n');
} else if (args.length) {
  const v = VARIANTS.find(x => x.label.replace(' ', '-') === (args[2] ?? 'L')) ?? VARIANTS[1];
  run(args[0], Number(args[1] ?? 1), v, true);
} else {
  const SEEDS = [1, 2, 3, 4, 5];
  const rows = [];
  for (const name of Object.keys(SCEN)) {
    for (const v of VARIANTS) {
      if (v.natOnly && SCEN[name].conds.natAth !== 'must') continue;
      const rs = SEEDS.map(s => run(name, s, v));
      const avg = k => rs.reduce((a, x) => a + x[k], 0) / rs.length;
      const method = v.label, unk = SCEN[name].conds.natAth === 'must' ? v.unk : '-';
      const row = {
        name, method, unk, bouts: avg('bouts'), end: avg('end'), short: avg('short'), must: avg('mustViol'),
        contAth: (100 * avg('contAth')) / avg('bouts'), contPanel: (100 * avg('contPanel')) / avg('bouts'), club: (100 * avg('club')) / avg('bouts'),
        unkConf: (100 * avg('unkAtConfirm')) / avg('confirmed'), chgNat: avg('chgNat'), chgTime: avg('chgTime'), waits: avg('waits'), waitMin: avg('waitMin'),
        mean: avg('mean'), sd: avg('sd'), range: avg('range'), crRange: avg('crRange'), msAvg: avg('msAvg'), msMax: Math.max(...rs.map(x => x.msMax)),
      };
      rows.push(row);
      console.log(`${name.padEnd(10)} ${method.padEnd(8)} ${unk.padEnd(4)} cont ${row.contAth.toFixed(0)}%/${row.contPanel.toFixed(0)}% club ${row.club.toFixed(0)}% short ${row.short.toFixed(1)} must ${row.must.toFixed(1)} chg ${row.chgNat.toFixed(1)}/${row.chgTime.toFixed(1)} waits ${row.waits.toFixed(1)} (${row.waitMin.toFixed(0)} min) sd ${row.sd.toFixed(2)} ms ${row.msAvg.toFixed(1)}/${row.msMax.toFixed(0)}`);
    }
  }
  const f1 = x => x.toFixed(1), f0 = x => x.toFixed(0);
  const lines = [
    '# Referee Flow spike: results',
    '',
    `Seeds 1-5, averaged. Plan: a bout takes ${D} min, moving court ${MOVE} min, ${WINDOW} bouts filled ahead, ${CONFIRM} confirmed. Local search ${LS_ITER} moves per re-plan.`,
    '',
    'Methods: G greedy; L greedy + local search; hard = avoid everyone who may come to an unknown side; slack8 = want 8 min (not 4) before a bout on another court; keep = a confirmed referee is never swapped for timing (the bout waits). Continent columns count CR and J only.',
    '',
    '| Scenario | What | Method | Unknown sides | Bouts | Day ends | Empty at start | Must broken | Continent: CR/J vs competitor % | Continent: CR/J share % | Club % | Confirmed with a side unknown % | Confirmed changed: side known | Confirmed changed: time | Bouts waiting for a referee | Minutes waited | Bouts per referee | Load SD | Load range | CR range | ms per re-plan | ms max |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(x => `| ${x.name} | ${SCEN[x.name].note} | ${x.method} | ${x.unk} | ${f0(x.bouts)} | ${hm(x.end)} | ${f1(x.short)} | ${f1(x.must)} | ${f1(x.contAth)} | ${f1(x.contPanel)} | ${f1(x.club)} | ${f0(x.unkConf)} | ${f1(x.chgNat)} | ${f1(x.chgTime)} | ${f1(x.waits)} | ${f0(x.waitMin)} | ${f1(x.mean)} | ${f1(x.sd)} | ${f1(x.range)} | ${f1(x.crRange)} | ${f1(x.msAvg)} | ${f0(x.msMax)} |`),
    '',
  ];
  writeFileSync(new URL('./results.md', import.meta.url), lines.join('\n'));
  console.log('wrote results.md');
}
