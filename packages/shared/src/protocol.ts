// What the chair's pages and the server say to each other.
//   GET  /api/state                -> StateReply
//   POST /api/act    ActRequest    -> StateReply | ErrorReply (409 when someone else changed it first)
//   GET  /api/files                -> FilesReply
//   POST /api/files/new  { keepSettings, keepRoster }
//   POST /api/files/open { file }
//   GET  /api/files/roster?file=   -> RosterReply (another tournament's referees, read only)
//   POST /api/import/read?name=<file name>  (the file's bytes)  -> SheetsReply
//   GET  /api/import/learned       -> LearnedReply      POST the same to add to it
//   GET  /api/live                 -> LiveReply (the bouts read, and the referees placed in them)
//   WS   /ws  server -> page: { t: 'changed', rev } after every change, { t: 'live', v } when the plan moved
//   GET  /api/devices              -> DevicesReply (this PC only)
//   POST /api/devices/change       -> DevicesReply (this PC only)
//   GET  /api/devices/qr?text=     -> an SVG QR code
// From the venue's network:
//   GET  /api/public/board?v=      -> BoardReply (the monitor and the phones; no key)
//   POST /api/chief/pair           -> StateReply (first browser binds this invitation)
//   GET  /api/chief/state          -> StateReply (all /api/chief requests use a Bearer credential)
//   GET  /api/chief/live           -> LiveReply
//   POST /api/chief/act ActRequest -> StateReply | ErrorReply (only the assigned court)
//   WS   /ws                       chief and credential via WebSocket subprotocols
import type { Action, Refusal, State } from './state.ts';
import type { Field } from './import.ts';
import type { Day } from './settings.ts';
import type { Referee } from './referees.ts';
import type { Feed } from './feed.ts';
import type { DayPlan } from './engine.ts';

export interface StateReply {
  chief?: ChiefSession;
  app: string;          // version
  file: string;         // the record's file name
  rev: number;          // how many actions the state holds
  skipped: number;      // actions in the record that no longer apply (shown as a warning)
  state: State;
}

export interface ActRequest {
  /** The rev the page's state was at. If the server has moved on, the action is refused as stale. */
  base: number;
  action: Action;
}

export type ErrorCode = 'stale' | 'invalid' | 'unknown' | 'notFound' | 'badRequest' | 'disk' | 'sheet' | 'forbidden' | 'chiefOff' | 'otherCourt';

export type SheetErrorCode = 'xls' | 'unknown' | 'damaged' | 'empty' | 'tooBig';
export interface ErrorReply { error: ErrorCode; refusal?: Refusal; reply?: StateReply; sheet?: SheetErrorCode }

export interface SheetsReply { sheets: { name: string; rows: string[][] }[]; encoding?: string }
/** Headings matched to fields in earlier imports, kept across tournaments. */
export interface LearnedReply { learned: Record<string, Field> }

/** Another tournament's roster and days, to take referees from. */
export interface RosterReply { referees: Referee[]; days: Day[] }

export interface FileInfo { file: string; name: string; startedAt: string; current: boolean; referees: number }
export interface FilesReply { files: FileInfo[] }

export type Push = { t: 'changed'; rev: number; file: string } | { t: 'live'; v: number } | { t: 'devices' };

/** The day: the bouts as last read, and the plan made from them (null before the first read). */
export interface LiveReply { v: number; rev: number; feed: Feed; plan: DayPlan | null; busy?: Record<string, string[]> }

export const CHIEF_RIGHTS = ['slot', 'confirmed', 'sheetNext'] as const;
export type ChiefRight = typeof CHIEF_RIGHTS[number];
export interface ChiefSession { court: number; device: string; rights: ChiefRight[] }
export interface ChiefDevice extends ChiefSession { invite: string; paired: boolean }
export type DeviceChange = { file: string } & (
  | { op: 'reset' }
  | { op: 'add' | 'replace' | 'remove'; device: string }
  | { op: 'rights'; device: string; rights: ChiefRight[] }
);

/** What the chair needs to show QR codes for the devices. */
export interface DevicesReply { file: string; devices: ChiefDevice[]; port: number; addresses: { address: string; label: string; primary: boolean }[] }
