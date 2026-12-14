// The chair's pages' link to the server: the tournament as it stands, and one way to change it.
// Every change names the rev it was made from; if someone else changed the tournament first, the
// server refuses it as stale and sends the current state, which the page then shows.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Action, DeviceChange, DevicesReply, ErrorReply, FilesReply, LearnedReply, LiveReply, Push, Refusal, RosterReply, SheetsReply, StateReply } from '@referee-flow/shared';

export class ApiError extends Error {
  constructor(readonly reply: ErrorReply, readonly status: number) { super(reply.error); }
  get refusal(): Refusal | undefined { return this.reply.refusal; }
}

/** What to tell the user when a change was refused or could not be saved. */
export function failText(e: unknown, t: (k: 'stale' | 'diskFailed' | 'noTaken' | 'saveFailed' | 'panelBlocked') => string): string {
  if (e instanceof ApiError) {
    if (e.reply.error === 'stale') return t('stale');
    if (e.reply.error === 'disk') return t('diskFailed');
    if (e.refusal?.detail?.some(d => d === 'panel:empty' || d === 'panel:time')) return t('panelBlocked');
    if (e.refusal?.detail?.some(d => d.startsWith('no:taken'))) return t('noTaken');
  }
  return t('saveFailed');
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: globalThis.Response;
  try {
    const headers = new Headers();
    if (chief && path.startsWith('/api/chief/')) headers.set('Authorization', 'Bearer ' + chief);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    res = await fetch(path, { headers, method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body) });
  } catch {
    throw new ApiError({ error: 'disk' }, 0);
  }
  const data = await res.json().catch(() => ({ error: 'badRequest' }));
  if (!res.ok) throw new ApiError(data as ErrorReply, res.status);
  return data as T;
}

// null is the chair. An invalid invitation must never fall back to the chair's API.
let chief: string | null = null;
export function setChief(credential: string) { chief = credential; }

export const api = {
  state: () => call<StateReply>(chief !== null ? '/api/chief/state' : '/api/state'),
  act: (base: number, action: Action) => call<StateReply>(chief !== null ? '/api/chief/act' : '/api/act', { base, action }),
  devices: () => call<DevicesReply>('/api/devices'),
  changeDevice: (change: DeviceChange) => call<DevicesReply>('/api/devices/change', change),
  files: () => call<FilesReply>('/api/files'),
  newFile: (keepSettings: boolean, keepRoster: boolean) => call<StateReply>('/api/files/new', { keepSettings, keepRoster }),
  openFile: (file: string) => call<StateReply>('/api/files/open', { file }),
  live: () => call<LiveReply>(chief !== null ? '/api/chief/live' : '/api/live'),
  rosterOf: (file: string) => call<RosterReply>(`/api/files/roster?file=${encodeURIComponent(file)}`),
  learned: () => call<LearnedReply>('/api/import/learned'),
  learn: (learned: LearnedReply['learned']) => call<LearnedReply>('/api/import/learned', { learned }),
  /** Sends a file's bytes; the server reads Excel or CSV into rows. */
  async readSheet(file: File): Promise<SheetsReply> {
    let res: globalThis.Response;
    try {
      res = await fetch(`/api/import/read?name=${encodeURIComponent(file.name)}`, {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file,
      });
    } catch {
      throw new ApiError({ error: 'disk' }, 0);
    }
    const data = await res.json().catch(() => ({ error: 'sheet', sheet: 'damaged' }));
    if (!res.ok) throw new ApiError(data as ErrorReply, res.status);
    return data as SheetsReply;
  },
};

/** Ids for new referees: unique within the tournament, made on this page. */
const idPrefix = Math.random().toString(36).slice(2, 7);
let idCount = 0;
export const newId = () => `${idPrefix}${(idCount++).toString(36)}`;

export type Connection = 'connecting' | 'online' | 'offline' | 'refused' | 'chiefOff';

/**
 * The tournament, kept current: fetched at start, fetched again whenever the server says it changed
 * (another window, a restart). `act` sends actions one after another.
 */
export function useTournament() {
  const [reply, setReply] = useState<StateReply | null>(null);
  const [conn, setConn] = useState<Connection>('connecting');
  /** Bumped by the server whenever the day's plan moved: pages showing it fetch it again. */
  const [liveV, setLiveV] = useState(0);
  const [deviceV, setDeviceV] = useState(0);
  const latest = useRef<StateReply | null>(null);
  const set = useCallback((r: StateReply) => { latest.current = r; setReply(r); }, []);

  const refresh = useCallback(async () => {
    try { set(await api.state()); } catch (e) {
      setConn(e instanceof ApiError && e.status === 403 ? 'refused' : 'offline');
    }
  }, [set]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let stopped = false;
    const open = async () => {
      if (chief !== null) {
        if (!chief) { setConn('refused'); return; }
        try {
          const r = await call<StateReply>('/api/chief/pair', {});
          if (stopped) return;
          set(r);
        } catch (e) {
          if (stopped) return;
          if (e instanceof ApiError && e.status === 403) {
            setConn(e.reply.error === 'chiefOff' ? 'chiefOff' : 'refused');
            return;
          }
          setConn('offline');
          timer = window.setTimeout(open, 2000);
          return;
        }
      }
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/ws`, chief ? ['chief', chief] : []);
      ws.onopen = () => { setConn('online'); refresh(); setLiveV(v => v + 1); setDeviceV(v => v + 1); };
      ws.onmessage = ev => {
        try {
          const m = JSON.parse(ev.data) as Push;
          const cur = latest.current;
          if (m.t === 'changed' && (!cur || cur.rev !== m.rev || cur.file !== m.file)) refresh();
          if (m.t === 'live') setLiveV(v => v + 1);
          if (m.t === 'devices') {
            if (chief) { void refresh(); setLiveV(v => v + 1); }
            else setDeviceV(v => v + 1);
          }
        } catch { /* ignore */ }
      };
      ws.onclose = event => {
        if (stopped) return;
        if (event.code === 4003) { setReply(null); latest.current = null; setConn('refused'); return; }
        setConn('offline');
        timer = window.setTimeout(open, 2000);
      };
    };
    if (chief === null) void refresh();
    void open();
    return () => { stopped = true; window.clearTimeout(timer); ws?.close(); };
  }, [refresh, set]);

  /** Sends the actions in order. Stops at the first refusal and throws it; the state shown is always the server's. */
  const act = useCallback(async (...actions: Action[]) => {
    for (const action of actions) {
      const base = latest.current?.rev ?? 0;
      try {
        set(await api.act(base, action));
      } catch (e) {
        if (e instanceof ApiError && e.reply.reply) set(e.reply.reply);
        throw e;
      }
    }
  }, [set]);

  return { reply, conn, act, set, refresh, liveV, deviceV };
}

/** The day's bouts and plan, fetched again when the server says it moved or the record changed. */
export function useLive(liveV: number, rev: number, file: string) {
  const [live, setLive] = useState<LiveReply | null>(null);
  useEffect(() => {
    let stopped = false;
    api.live().then(r => { if (!stopped) setLive(r); }, () => {});
    return () => { stopped = true; };
  }, [liveV, rev, file]);
  return live;
}

export type Act = (...a: Action[]) => Promise<void>;
