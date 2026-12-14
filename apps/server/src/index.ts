// The chair's PC runs this server. It holds the tournament, writes every change to the record on disk
// before confirming it (store.ts), and serves the pages. (The same shape as Court Flow's server.)
//
// Stability comes before speed: one change at a time, checked before it is written, written before it
// is applied; a page whose view is out of date is told so instead of overwriting someone else's change.
import express, { type Request, type Response } from 'express';
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import QRCode from 'qrcode';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apply, buildBoard, check, confirmInfo, FIELDS, initialState, replay,
  type Action, type ActRequest, type Board, type BoardReply, type ChiefSession, type DeviceChange, type DevicesReply, type ErrorCode, type ErrorReply, type Field, type FilesReply, type LearnedReply, type Push,
  type LiveReply, type RosterReply, type SheetsReply, type State, type StateReply,
} from '@referee-flow/shared';
import { Store, readOther } from './store.ts';
import { readSheets, SheetReadError } from './sheet.ts';
import { detectPrimaryIPv4, isLoopback, lanCandidates } from './net.ts';
import { chiefLive, chiefRefusal, chiefState } from './chief.ts';
import { ChiefAccess } from './chiefAccess.ts';
import { Live } from './live.ts';

const PORT = Number(process.env.RF_PORT || process.env.PORT || 8792);
let boundPort = PORT;
// Bundled into the desktop app there is no import.meta; everything it needs comes from the environment.
const HERE = import.meta.url ? dirname(fileURLToPath(import.meta.url)) : process.cwd();
const ROOT = join(HERE, '..', '..', '..');
const WEB_DIST = process.env.RF_WEB_DIST || join(ROOT, 'apps', 'web', 'dist');
const DATA_DIR = process.env.RF_DATA_DIR || join(ROOT, 'data');
const APP_VERSION = process.env.RF_APP_VERSION || readVersion() || 'dev';
function readVersion(): string | null {
  try { return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version ?? null; } catch { return null; }
}

// A long day must not end on one unexpected error: log it and carry on. Every change is already on
// disk, so the worst case is one refused request.
process.on('uncaughtException', e => console.error('uncaught:', e));
process.on('unhandledRejection', e => console.error('unhandled rejection:', e));

const store = new Store(DATA_DIR);
let state: State = initialState();
let rev = 0;
let skipped = 0;

function load() {
  const r = store.read();
  const out = replay(r.actions);
  state = out.state;
  rev = r.actions.length;
  skipped = out.skipped + r.damaged;
  if (r.newer) console.warn(`record: ${store.name} was written by a newer version of the app`);
  if (skipped) console.warn(`record: ${skipped} line(s) of ${store.name} could not be applied`);
  console.log(`record: ${store.name}, ${rev} action(s)`);
}
load();

const reply = (): StateReply => ({ app: APP_VERSION, file: store.name, rev, skipped, state });

// ---------- pages that are open ----------

const sockets = new Set<WebSocket>();
const chiefSockets = new Map<WebSocket, string>();
let current: ChiefAccess | undefined;
function access() {
  if (current?.file !== store.name) current = new ChiefAccess(DATA_DIR, store.name);
  return current;
}
function courtCount() {
  return state.settings.mode === 'court' ? Math.max(1, live.feed.courts, ...state.teams.map(p => p.courts.length)) : 0;
}
function pruneChiefs() {
  const count = courtCount();
  for (const [ws, id] of chiefSockets) {
    if (current?.file === store.name && current.active(id, count)) continue;
    chiefSockets.delete(ws);
    sockets.delete(ws);
    ws.close(4003);
  }
}
function devicesChanged() {
  pruneChiefs();
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'devices' } satisfies Push));
}
function broadcast() {
  pruneChiefs();
  const msg = JSON.stringify({ t: 'changed', rev, file: store.name } satisfies Push);
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
}

// ---------- http ----------

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10mb' }));

// ---------- devices on the venue's network ----------

// The chair's pages answer only on this PC. From the venue's network: the monitor and the phones'
// page and what it reads (no key: it only shows), and the court chiefs' page and its API (with the key
// from the QR code). There is no tunnel: nothing here is reachable from outside the venue.
const CHIEF_PATHS = /^\/(chief(\/|$)|api\/chief\/)/;
const PUBLIC_PATHS = /^\/(view(\/|$)|assets\/|api\/public\/|favicon)/;
app.use((req, res, next) => {
  if (/^\/api\/(chief|devices)(\/|$)/.test(req.path)) res.setHeader('Cache-Control', 'no-store');
  const local = isLoopback(req.socket.remoteAddress);
  if (!local && req.path === '/') return res.redirect('/view/');
  if (req.headers.authorization && !CHIEF_PATHS.test(req.path) && !PUBLIC_PATHS.test(req.path)) return fail(res, 403, 'forbidden');
  if (local || PUBLIC_PATHS.test(req.path) || CHIEF_PATHS.test(req.path)) return next();
  res.status(404).end();
});

const fail = (res: Response, status: number, error: ErrorCode, extra: Omit<ErrorReply, 'error'> = {}) =>
  res.status(status).json({ error, ...extra } satisfies ErrorReply);

app.get('/api/health', (_req, res) => { res.json({ ok: true, app: APP_VERSION }); });
app.get('/api/state', (_req, res) => { res.json(reply()); });

/** Checks, writes and applies one action: null when it went in, else why not. */
function write(action: Action): { status: number; error: ErrorCode; refusal?: ReturnType<typeof check> } | null {
  const refusal = check(state, action);
  if (refusal) return { status: 400, error: refusal.code, refusal };
  try {
    store.append(rev + 1, action);
  } catch (e) {
    console.error('record: write failed', e);
    return { status: 500, error: 'disk' };
  }
  state = apply(state, action);
  rev++;
  return null;
}

/** As write, for a page's request: false (with the refusal sent) if it did not go in. */
function commit(res: Response, action: Action, who?: ChiefSession): boolean {
  const reason = live.manualRefusal(action);
  if (reason === 'stale') { fail(res, 409, 'stale', { reply: who ? chiefReply(who) : reply() }); return false; }
  if (reason) { fail(res, 400, 'invalid', { refusal: { code: 'invalid', detail: [`panel:${reason}`] } }); return false; }
  const w = write(action);
  if (w) { fail(res, w.status, w.error, w.refusal ? { refusal: w.refusal } : {}); return false; }
  return true;
}

// ---------- the day ----------

// The app's own decisions (confirming a bout, marking it ended) go into the record like the chair's.
const live = new Live(() => state, a => {
  const w = write(a);
  if (w) console.warn('live: not recorded', a.t, w.error, w.refusal?.detail ?? '');
  else broadcast();
  return !w;
}, () => {
  pruneChiefs();
  const msg = JSON.stringify({ t: 'live', v: live.version } satisfies Push);
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
});
const liveReply = (): LiveReply => ({ v: live.version, rev, feed: live.feed, plan: live.plan });
app.get('/api/live', (_req, res) => { res.json(liveReply()); });

// The monitor and the phones: many of them ask every few seconds, so the board is made once per change,
// and a page that already has it is told so in a few bytes.
let board: Board | null = null;
app.get('/api/public/board', (req, res) => {
  const v = `${store.name}:${rev}:${live.version}`;
  res.set('cache-control', 'no-store');
  if (req.query.v === v) return res.json({ same: true } satisfies BoardReply);
  if (board?.v !== v) board = buildBoard(state, live.plan, live.feed.competitors, live.feed.ok, v);
  res.json(board satisfies BoardReply);
});

// ---------- court chiefs (court-fixed mode) ----------

const chiefReply = (who: ChiefSession) => chiefState(reply(), who, live.plan);
function identify(req: Request, res: Response, pair = false): ChiefSession | undefined {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  try {
    const count = courtCount();
    if (!count) { fail(res, 403, 'chiefOff'); return; }
    const keys = access();
    const existing = keys.authenticate(token, count);
    if (existing) return existing;
    const bound = pair && keys.authenticate(token, count, true);
    if (bound) { devicesChanged(); return bound; }
    fail(res, 403, 'forbidden');
  } catch { fail(res, 500, 'disk'); }
}

app.post('/api/chief/pair', (req, res) => {
  const who = identify(req, res, true);
  if (who) res.json(chiefReply(who));
});
app.get('/api/chief/state', (req, res) => {
  const who = identify(req, res);
  if (who) res.json(chiefReply(who));
});
app.get('/api/chief/live', (req, res) => {
  const who = identify(req, res);
  if (who) res.json(chiefLive(state, liveReply(), who));
});
app.post('/api/chief/act', (req: Request, res: Response) => {
  const who = identify(req, res);
  if (!who) return;
  const body = req.body as Partial<ActRequest>;
  if (!body || typeof body.base !== 'number' || !body.action || typeof body.action !== 'object') return fail(res, 400, 'badRequest');
  if (body.base !== rev) return fail(res, 409, 'stale', { reply: chiefReply(who) });
  const a = body.action;
  const no = chiefRefusal(state, live.plan, who.court, a, who.rights);
  if (no) return fail(res, 403, no, { reply: chiefReply(who) });
  // Only record fields this role controls. Derive confirmation metadata from the server's current plan.
  let action: Action;
  if (a.t === 'confirmed') {
    const v = live.plan!.courts[who.court].find(x => x.bout.id === a.bout)!;
    action = { t: 'confirmed', bout: a.bout, info: { ...confirmInfo(v, live.feed), panel: a.info.panel } };
  } else if (a.t === 'slot') {
    action = { t: 'slot', bout: a.bout, slot: a.slot, ref: a.ref, unpin: a.unpin, swapWith: a.swapWith };
  } else if (a.t === 'sheetNext') {
    action = { t: 'sheetNext', bout: a.bout, at: live.feed.now };
  } else return fail(res, 403, 'forbidden');
  if (!commit(res, action, who)) return;
  if (action.t === 'sheetNext') void live.tick(); else live.refresh();
  res.json(chiefReply(who));
  broadcast();
});

async function sendDevices(res: Response) {
  const addresses = lanCandidates(await detectPrimaryIPv4());
  try {
    const count = courtCount();
    res.json({ file: store.name, devices: count ? access().devices(count) : [], port: boundPort, addresses } satisfies DevicesReply);
  } catch { fail(res, 500, 'disk'); }
}
app.get('/api/devices', (_req, res) => { void sendDevices(res); });
app.post('/api/devices/change', (req, res) => {
  try {
    const count = courtCount();
    if (!count || !access().change(req.body as DeviceChange, count)) return fail(res, 400, 'badRequest');
    devicesChanged();
    void sendDevices(res);
  } catch { fail(res, 500, 'disk'); }
});
app.get('/api/devices/qr', async (req, res) => {
  const text = String(req.query.text ?? '');
  if (!text || text.length > 500) return fail(res, 400, 'badRequest');
  try {
    res.type('image/svg+xml').send(await QRCode.toString(text, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }));
  } catch {
    fail(res, 400, 'badRequest');
  }
});

app.post('/api/act', (req: Request, res: Response) => {
  const body = req.body as Partial<ActRequest>;
  if (!body || typeof body.base !== 'number' || !body.action || typeof body.action !== 'object') return fail(res, 400, 'badRequest');
  if (body.base !== rev) return fail(res, 409, 'stale', { reply: reply() });
  if (!commit(res, body.action)) return;
  // A change of link reads the bouts again; any other change is planned from the bouts already read.
  if (body.action.t === 'link' || body.action.t === 'sheetBouts') live.reset();
  else if (body.action.t === 'sheetNext') void live.tick();
  else live.refresh();
  res.json(reply());
  broadcast();
});

// ---------- records ----------

/** A record's tournament name and roster size, replayed (records are small). */
function summary(name: string): { name: string; referees: number } {
  if (name === store.name) return { name: state.settings.name, referees: state.referees.length };
  const actions = readOther(DATA_DIR, name);
  if (!actions) return { name: '', referees: 0 };
  const s = replay(actions).state;
  return { name: s.settings.name, referees: s.referees.length };
}

app.get('/api/files', (_req, res) => {
  res.json({ files: store.list(summary) } satisfies FilesReply);
});

/**
 * A new tournament. With keepSettings, the settings and the number of days carry over (not the name or
 * dates); with keepRoster, the referees do, with the days they come cleared.
 */
app.post('/api/files/new', (req, res) => {
  const keepSettings = !!req.body?.keepSettings;
  const keepRoster = !!req.body?.keepRoster;
  const prev = state;
  try {
    store.startNew();
    state = initialState();
    rev = 0;
    skipped = 0;
    const carried: Action[] = [];
    if (keepSettings) {
      carried.push({ t: 'settings', settings: { ...prev.settings, name: '', venue: '' } });
      carried.push({ t: 'link', link: prev.link });
      carried.push({ t: 'days', days: prev.days.map(d => ({ ...d, date: '' })) });
    }
    if (keepRoster && prev.referees.length) {
      carried.push({ t: 'refereesAdded', source: 'carried', referees: prev.referees.map(r => ({ ...r, days: null, away: [] })) });
    }
    for (const a of carried) {
      if (check(state, a)) continue;
      store.append(rev + 1, a);
      state = apply(state, a);
      rev++;
    }
  } catch (e) {
    console.error('record: could not start a new one', e);
    return fail(res, 500, 'disk');
  }
  live.reset();
  res.json(reply());
  broadcast();
});

app.post('/api/files/open', (req, res) => {
  const name = String(req.body?.file ?? '');
  if (!store.open(name)) return fail(res, 404, 'notFound');
  load();
  live.reset();
  res.json(reply());
  broadcast();
});

/** Another tournament's roster, to take referees from. The record is replayed, not opened. */
app.get('/api/files/roster', (req, res) => {
  const name = String(req.query.file ?? '');
  const actions = readOther(DATA_DIR, name);
  if (!actions) return fail(res, 404, 'notFound');
  const { state: st } = replay(actions);
  res.json({ referees: st.referees, days: st.days } satisfies RosterReply);
});

// ---------- roster sheets ----------

const MAX_SHEET_BYTES = 30 * 1024 * 1024;
app.post('/api/import/read', express.raw({ type: () => true, limit: MAX_SHEET_BYTES }), (req, res) => {
  const name = String(req.query.name ?? '');
  if (!Buffer.isBuffer(req.body) || !req.body.length) return fail(res, 400, 'sheet', { sheet: 'empty' });
  try {
    res.json(readSheets(req.body, name) satisfies SheetsReply);
  } catch (e) {
    if (e instanceof SheetReadError) return fail(res, 400, 'sheet', { sheet: e.code });
    console.error('import: could not read', name, e);
    return fail(res, 400, 'sheet', { sheet: 'damaged' });
  }
});

// Which heading meant which field, kept beside the records so the next tournament's sheet maps itself.
const LEARNED = join(DATA_DIR, 'import-mapping.json');
function readLearned(): Record<string, Field> {
  try {
    const o = JSON.parse(readFileSync(LEARNED, 'utf8'));
    return Object.fromEntries(Object.entries(o).filter(([, f]) => (FIELDS as readonly string[]).includes(f as string))) as Record<string, Field>;
  } catch { return {}; }
}
app.get('/api/import/learned', (_req, res) => { res.json({ learned: readLearned() } satisfies LearnedReply); });
app.post('/api/import/learned', (req, res) => {
  const add = (req.body as Partial<LearnedReply>)?.learned;
  if (!add || typeof add !== 'object') return fail(res, 400, 'badRequest');
  const learned = { ...readLearned() };
  for (const [k, f] of Object.entries(add)) if (typeof k === 'string' && k.length <= 60 && (FIELDS as readonly string[]).includes(f)) learned[k] = f;
  try {
    // Written beside, then renamed over: a crash never leaves half a file.
    writeFileSync(LEARNED + '.tmp', JSON.stringify(learned, null, 1));
    renameSync(LEARNED + '.tmp', LEARNED);
  } catch (e) {
    console.error('import: could not save the mapping', e);
    return fail(res, 500, 'disk');
  }
  res.json({ learned } satisfies LearnedReply);
});

// Too big for the limit: say so in the same shape as the other refusals.
app.use((err: { type?: string } | undefined, _req: Request, res: Response, next: (e?: unknown) => void) => {
  if (err?.type === 'entity.too.large') return fail(res, 413, 'sheet', { sheet: 'tooBig' });
  if (err) return fail(res, 400, 'badRequest');
  next();
});

app.use('/api', (_req, res) => fail(res, 404, 'notFound'));

if (existsSync(WEB_DIST)) {
  app.use(express.static(WEB_DIST));
  app.get('/', (_req, res) => res.redirect('/host/'));
} else {
  app.get('/', (_req, res) => res.type('text').send('The pages are not built yet. Run "npm run build", or use "npm run dev".'));
}

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  const protocols = req.headers['sec-websocket-protocol']?.split(',').map(p => p.trim());
  if (protocols || !isLoopback(req.socket.remoteAddress) || req.url !== '/ws') {
    try {
      const who = protocols?.length === 2 && protocols[0] === 'chief' && req.url === '/ws'
        ? access().authenticate(protocols[1], courtCount()) : undefined;
      if (!who) { ws.close(4003); return; }
      chiefSockets.set(ws, who.device);
    } catch { ws.close(1011); return; }
  }
  sockets.add(ws);
  const drop = () => { sockets.delete(ws); chiefSockets.delete(ws); };
  ws.on('close', drop);
  ws.on('error', drop);
});

function onServerError(err: NodeJS.ErrnoException) {
  if (err.code === 'EADDRINUSE') console.error(`Port ${PORT} is already in use. Another Referee Flow is probably still running.`);
  else console.error(err);
  // The desktop shell shows it in a window; from the source tree it ends here.
  const fatal = (globalThis as { __rfFatal?: (e: Error) => void }).__rfFatal;
  if (fatal) fatal(err); else process.exit(1);
}
server.on('error', onServerError);
wss.on('error', onServerError);

// On every network of this PC: the monitor, the phones and the court chiefs' devices reach it over the
// venue's router. (Windows asks once whether to let it through the firewall.)
server.listen(PORT, PORT === 0 ? '127.0.0.1' : '0.0.0.0', () => {
  const address = server.address();
  if (address && typeof address !== 'string') boundPort = address.port;
  console.log(`Referee Flow ${APP_VERSION} on http://localhost:${boundPort}/  data: ${DATA_DIR}`);
  live.start();
});
