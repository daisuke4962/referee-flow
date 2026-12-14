// The chair's pages' link to the server: the tournament as it stands, and one way to change it.
// Every change names the rev it was made from; if someone else changed the tournament first, the
// server refuses it as stale and sends the current state, which the page then shows.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Action, DevicesReply, ErrorReply, FilesReply, LearnedReply, LiveReply, Push, Refusal, RosterReply, SheetsReply, StateReply } from '@referee-flow/shared';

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
    res = await fetch(path, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError({ error: 'disk' }, 0);
  }
  const data = await res.json().catch(() => ({ error: 'badRequest' }));
  if (!res.ok) throw new ApiError(data as ErrorReply, res.status);
  return data as T;
}

/**
 * A court chief's device uses the chair's pages for one court, through its own doors: the key from the
 * QR code goes with every request, and the server lets it change only that court.
 */
let chief: { k: string; court: number } | null = null;
export function setChief(k: string, court: number) { chief = { k, court }; }
const chiefQ = () => (chief ? `?k=${encodeURIComponent(chief.k)}` : '');

export const api = {
  state: () => call<StateReply>(chief ? `/api/chief/state${chiefQ()}` : '/api/state'),
  act: (base: number, action: Action) => call<StateReply>(chief ? '/api/chief/act' : '/api/act', chief ? { base, action, ...chief } : { base, action }),
  devices: () => call<DevicesReply>('/api/devices'),
  newKey: () => call<DevicesReply>('/api/devices/newKey', {}),
  files: () => call<FilesReply>('/api/files'),
  newFile: (keepSettings: boolean, keepRoster: boolean) => call<StateReply>('/api/files/new', { keepSettings, keepRoster }),
  openFile: (file: string) => call<StateReply>('/api/files/open', { file }),
  live: () => call<LiveReply>(chief ? `/api/chief/live${chiefQ()}` : '/api/live'),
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

export type Connection = 'connecting' | 'online' | 'offline';

/**
 * The tournament, kept current: fetched at start, fetched again whenever the server says it changed
 * (another window, a restart). `act` sends actions one after another.
 */
export function useTournament() {
  const [reply, setReply] = useState<StateReply | null>(null);
  const [conn, setConn] = useState<Connection>('connecting');
  /** Bumped by the server whenever the day's plan moved: pages showing it fetch it again. */
  const [liveV, setLiveV] = useState(0);
  const latest = useRef<StateReply | null>(null);
  const set = useCallback((r: StateReply) => { latest.current = r; setReply(r); }, []);

  const refresh = useCallback(async () => {
    try { set(await api.state()); setConn('online'); } catch { setConn('offline'); }
  }, [set]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let stopped = false;
    const open = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/ws${chiefQ()}`);
      ws.onopen = () => { setConn('online'); refresh(); };
      ws.onmessage = ev => {
        try {
          const m = JSON.parse(ev.data) as Push;
          const cur = latest.current;
          if (m.t === 'changed' && (!cur || cur.rev !== m.rev || cur.file !== m.file)) refresh();
          if (m.t === 'live') setLiveV(m.v);
        } catch { /* ignore */ }
      };
      ws.onclose = () => {
        setConn('offline');
        if (!stopped) timer = window.setTimeout(open, 2000);
      };
    };
    refresh();
    open();
    return () => { stopped = true; window.clearTimeout(timer); ws?.close(); };
  }, [refresh]);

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

  return { reply, conn, act, set, refresh, liveV };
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
