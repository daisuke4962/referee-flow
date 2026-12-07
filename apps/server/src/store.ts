// The record on disk: one JSON Lines file per tournament, only ever appended to. The first line says
// what the file is; every other line is one action. Replaying the actions gives the tournament.
// (Taken from Court Flow.)
//
// Each line is written and flushed to the disk (fsync) before the change is confirmed to the page, so
// a power cut loses at most the action that was being written, and a line cut short is skipped on
// replay instead of stopping it.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { basename, join } from 'node:path';
import { SCHEMA, type Action, type FileInfo } from '@referee-flow/shared';

interface Header { t: 'record'; app: 'referee-flow'; schema: number; startedAt: string }
interface Line { at: string; rev: number; a: Action }

const NAME = /^tournament-(\d{8})-(\d{6})\.jsonl$/;

export class Store {
  readonly dir: string;
  file: string;
  /** The record ends in a line cut short (a crash mid-write): the next write starts on a new line. */
  private cutShort = false;
  /** Which record was open, so a restart opens it again. */
  private mark: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'tournaments');
    mkdirSync(this.dir, { recursive: true });
    this.mark = join(dataDir, 'current.txt');
    let open = '';
    try { open = readFileSync(this.mark, 'utf8').trim(); } catch { /* none yet */ }
    this.file = NAME.test(open) && existsSync(join(this.dir, open)) ? join(this.dir, open) : this.latest() ?? this.fresh();
    this.remember();
  }

  private remember() {
    try { writeFileSync(this.mark, basename(this.file)); } catch (e) { console.error('record: could not note the open one', e); }
  }

  get name() { return basename(this.file); }

  private names(): string[] {
    return readdirSync(this.dir).filter(f => NAME.test(f)).sort();
  }

  /** The newest tournament file. Names carry the time they were started, so they sort by it. */
  private latest(): string | null {
    const files = this.names();
    return files.length ? join(this.dir, files[files.length - 1]) : null;
  }

  /** A new, empty record (just its header), under a name not yet taken. */
  private fresh(): string {
    const p = (n: number) => String(n).padStart(2, '0');
    for (let t = Date.now(); ; t += 1000) {
      const d = new Date(t);
      const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
      const file = join(this.dir, `tournament-${stamp}.jsonl`);
      if (existsSync(file)) continue;
      const header: Header = { t: 'record', app: 'referee-flow', schema: SCHEMA, startedAt: d.toISOString() };
      this.write(file, JSON.stringify(header));
      return file;
    }
  }

  /** The actions written so far, in order. A damaged line is skipped and counted. */
  read(): { actions: Action[]; damaged: number; newer: boolean } {
    const actions: Action[] = [];
    let damaged = 0;
    let newer = false;
    if (!existsSync(this.file)) return { actions, damaged, newer };
    const text = readFileSync(this.file, 'utf8');
    this.cutShort = text.length > 0 && !text.endsWith('\n');
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      let v: unknown;
      try { v = JSON.parse(raw); } catch { damaged++; continue; }
      const o = v as Partial<Header & Line>;
      if (o.t === 'record') { if ((o.schema ?? 0) > SCHEMA) newer = true; continue; }
      if (o.a && typeof o.a === 'object') actions.push(o.a as Action);
      else damaged++;
    }
    return { actions, damaged, newer };
  }

  append(rev: number, a: Action) {
    const line: Line = { at: new Date().toISOString(), rev, a };
    this.write(this.file, JSON.stringify(line));
  }

  private write(file: string, text: string) {
    const fd = openSync(file, 'a');
    try {
      // Never glue a new line onto one a crash cut short: both would be lost.
      writeSync(fd, (file === this.file && this.cutShort ? '\n' : '') + text + '\n');
      fsyncSync(fd);
      if (file === this.file) this.cutShort = false;
    } finally {
      closeSync(fd);
    }
  }

  /** Starts a new file; the old one stays as it is. */
  startNew() { this.file = this.fresh(); this.cutShort = false; this.remember(); }

  /** Opens an existing record by its file name. False if there is no such record. */
  open(name: string): boolean {
    if (!NAME.test(name) || !this.names().includes(name)) return false;
    this.file = join(this.dir, name);
    this.cutShort = false;   // read() finds out again
    this.remember();
    return true;
  }

  /** Every record, newest first, with the tournament name and roster size each one ended with. */
  list(summary: (name: string) => { name: string; referees: number }): FileInfo[] {
    return this.names().reverse().map(f => {
      const m = NAME.exec(f)!;
      const d = m[1], t = m[2];
      return {
        file: f,
        ...summary(f),
        startedAt: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)} ${t.slice(0, 2)}:${t.slice(2, 4)}`,
        current: join(this.dir, f) === this.file,
      };
    });
  }
}

/** The actions of a record, read only (never created or written). Null if there is no such record. */
export function readOther(dataDir: string, name: string): Action[] | null {
  const file = join(dataDir, 'tournaments', name);
  if (!NAME.test(name) || !existsSync(file)) return null;
  const actions: Action[] = [];
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    try {
      const o = JSON.parse(raw) as Partial<Line>;
      if (o.a && typeof o.a === 'object') actions.push(o.a as Action);
    } catch { /* damaged line */ }
  }
  return actions;
}
