import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHIEF_RIGHTS, type ChiefDevice, type ChiefRight, type ChiefSession, type DeviceChange } from '@referee-flow/shared';

interface Slot { invite: string; court: number; rights: ChiefRight[]; digest: string | null }
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const issue = (court: number, rights: ChiefRight[] = [...CHIEF_RIGHTS]): Slot =>
  ({ invite: randomBytes(24).toString('base64url'), court, rights, digest: null });
const session = (x: Slot): ChiefSession => ({ device: hash(x.invite).slice(0, 16), court: x.court, rights: [...x.rights] });
const validRights = (v: unknown): v is ChiefRight[] => Array.isArray(v) && v.length <= CHIEF_RIGHTS.length &&
  new Set(v).size === v.length && v.every(r => CHIEF_RIGHTS.includes(r));

/** One file per tournament, separate from its action log, roster imports and the legacy shared key. */
export class ChiefAccess {
  readonly file: string;
  private path: string;
  private slots: Slot[];

  constructor(dir: string, file: string) {
    this.file = file;
    this.path = join(dir, file + '.chief.json');
    this.slots = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : [];
    if (!Array.isArray(this.slots) || this.slots.some(x => !x || !Number.isInteger(x.court) || x.court < 0 ||
      x.court >= 50 || typeof x.invite !== 'string' || !/^[\w-]{32}$/.test(x.invite) || !validRights(x.rights) ||
      !(x.digest === null || (typeof x.digest === 'string' && /^[a-f0-9]{64}$/.test(x.digest)))) ||
      new Set(this.slots.map(x => x.invite)).size !== this.slots.length) throw new Error('Invalid chief device record');
  }

  private save(next: Slot[]) {
    writeFileSync(this.path + '.tmp', JSON.stringify(next), { mode: 0o600 });
    renameSync(this.path + '.tmp', this.path);
    this.slots = next;
  }

  // Only currently active courts can authenticate. Keep other invitations during a
  // restart or a temporary loss of the Court Flow feed. Reset rotates all of them.
  devices(count: number): ChiefDevice[] {
    const next = [...this.slots];
    for (let c = 0; c < count; c++) if (!next.some(x => x.court === c)) next.push(issue(c));
    if (next.length !== this.slots.length) this.save(next);
    return next.filter(x => x.court < count).sort((a, b) => a.court - b.court)
      .map(x => ({ ...session(x), invite: x.invite, paired: x.digest !== null }));
  }

  change(change: DeviceChange, count: number): boolean {
    if (!change || change.file !== this.file) return false;
    if (change.op === 'reset') {
      this.save(this.slots.map(x => issue(x.court, x.rights)));
      return true;
    }
    const slot = this.slots.find(x => x.court < count && session(x).device === change.device);
    if (!slot) return false;
    const same = this.slots.filter(x => x.court === slot.court);
    if (change.op === 'add') this.save([...this.slots, issue(slot.court, slot.rights)]);
    else if (change.op === 'replace') this.save(this.slots.map(x => x === slot ? issue(x.court, x.rights) : x));
    else if (change.op === 'remove' && same.length > 1) this.save(this.slots.filter(x => x !== slot));
    else if (change.op === 'rights' && validRights(change.rights)) {
      this.save(this.slots.map(x => x === slot ? { ...x, rights: [...change.rights] } : x));
    } else return false;
    return true;
  }

  authenticate(token: string | undefined, count: number, pair = false): ChiefSession | undefined {
    if (!token || !/^[\w-]{32}\.[a-f0-9]{64}$/.test(token)) return;
    const slot = this.slots.find(x => x.court < count && x.invite === token.slice(0, 32));
    if (!slot) return;
    const digest = hash(token);
    if (slot.digest === digest) return session(slot);
    if (!pair || slot.digest !== null) return;
    this.save(this.slots.map(x => x === slot ? { ...x, digest } : x));
    return session(slot);
  }

  active(device: string, count: number) {
    return this.slots.some(x => x.digest && x.court < count && session(x).device === device);
  }
}
