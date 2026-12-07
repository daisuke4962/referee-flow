import { useEffect, useRef, useState, type ReactElement } from 'react';
import { clock, myBouts, type Board, type BoardBout, type BoardReply, type BoardSlot } from '@referee-flow/shared';
import { LANG_NAMES, useLang, type Lang, type T } from '../src/i18n.ts';

// The referee room's monitor and the referees' phones: read-only, open on the venue's network without a
// key. Both ask for the board every few seconds; the server answers "same" when nothing moved.
const POLL_MS = 3000;

/** The board, kept current; `fresh` is false while the server cannot be reached. */
function useBoard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [fresh, setFresh] = useState(true);
  const v = useRef('');
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const run = async () => {
      try {
        const res = await fetch(`/api/public/board?v=${encodeURIComponent(v.current)}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const r = await res.json() as BoardReply;
        if (!stopped && !('same' in r)) { v.current = r.v; setBoard(r); }
        if (!stopped) setFresh(true);
      } catch {
        if (!stopped) setFresh(false);
      }
      if (!stopped) timer = window.setTimeout(run, POLL_MS);
    };
    void run();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, []);
  return { board, fresh };
}

/** Keeps a phone's or a monitor's screen on, where the browser allows it (after a tap). */
function keepAwake() {
  const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<unknown> } };
  nav.wakeLock?.request('screen').catch(() => {});
}

export function ViewApp() {
  const { t, lang, setLang } = useLang();
  const q = new URLSearchParams(location.search);
  const { board, fresh } = useBoard();
  const monitor = q.get('screen') === 'monitor';
  useEffect(() => { document.title = monitor ? t('vMonitorTitle') : t('vPhoneTitle'); }, [monitor, t]);
  const stale = !fresh || (board !== null && !board.ok);
  const langSel = (
    <select className="lang" value={lang} onChange={e => setLang(e.target.value as Lang)} aria-label={t('language')}>
      {(Object.keys(LANG_NAMES) as Lang[]).map(l => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
    </select>
  );
  if (monitor) {
    const only = (q.get('c') ?? '').split(',').map(x => Number(x) - 1).filter(x => Number.isInteger(x) && x >= 0);
    return <Monitor t={t} en={lang === 'en'} board={board} stale={stale} only={only} langSel={langSel} />;
  }
  return <Phone t={t} en={lang === 'en'} board={board} stale={stale} langSel={langSel} />;
}

const refName = (s: BoardSlot, en: boolean) => (en ? s.nameEn || s.name : s.name || s.nameEn);
const roundText = (b: BoardBout) => (b.round && b.round !== 'P' ? b.round : '');

// ---------- the monitor ----------

function Monitor({ t, en, board, stale, only, langSel }: { t: T; en: boolean; board: Board | null; stale: boolean; only: number[]; langSel: ReactElement }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const i = window.setInterval(() => setNow(new Date()), 10000); return () => window.clearInterval(i); }, []);
  const courts = (board?.courts ?? []).map((list, c) => ({ c, list })).filter(x => !only.length || only.includes(x.c));
  return (
    <div className="mon" onClick={keepAwake}>
      <header className="mon-top">
        <b>{board?.name || t('appTitle')}</b>
        <span className="mon-sub">{t('vMonitorSub')}</span>
        <span className="spacer" />
        {stale && <span className="mon-stale">{t('vStale')}</span>}
        <span className="mon-clock">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        {langSel}
      </header>
      {!board ? <p className="mon-empty">{t('loading')}</p>
        : courts.length === 0 ? <p className="mon-empty">{t('vNoBouts')}</p> : (
          <div className="mon-courts" style={{ gridTemplateColumns: `repeat(${courts.length}, minmax(0, 1fr))` }}>
            {courts.map(({ c, list }) => (
              <section key={c} className="mon-court">
                <h2>{t('courtN', { n: c + 1 })}</h2>
                {list.length === 0 && <p className="mon-empty small">{t('courtEmpty')}</p>}
                {list.map(b => <MonitorBout key={b.id} t={t} en={en} b={b} names={board.showNames} />)}
              </section>
            ))}
          </div>
        )}
    </div>
  );
}

function MonitorBout({ t, en, b, names }: { t: T; en: boolean; b: BoardBout; names: boolean }) {
  const changed = b.slots.some(s => s.changed);
  return (
    <div className={`mon-bout ${b.status}${b.index === 0 ? ' now' : ''}${changed ? ' changed' : ''}`}>
      <div className="mon-head">
        <b className="mon-label">{b.label}</b>
        <span className="mon-cat">{b.catName} {roundText(b)}</span>
        <span className="spacer" />
        {b.index === 0 && <span className="mon-tag now">{t('vNow')}</span>}
        {changed && <span className="mon-tag chg">{t('vChanged')}</span>}
        {b.status === 'proposed' && <span className="mon-tag plan">{t('vPlanned')}</span>}
        <span className="mon-time">{clock(b.start)}</span>
      </div>
      <div className="mon-slots">
        {b.slots.map(s => (
          <div key={s.slot} className={`mon-slot${s.changed ? ' changed' : ''}${s.standby ? ' standby' : ''}`}>
            <span className="mon-role">{s.slot}</span>
            <b className="mon-no">{s.no ?? '—'}</b>
            {names && s.no !== null && <span className="mon-name">{refName(s, en)}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- a referee's phone ----------

const NO_KEY = 'referee-flow-my-no';

/** A short double beep, made here (no sound file). Needs a tap on the page first, as browsers ask. */
let audio: AudioContext | null = null;
function unlockSound() {
  try { audio ??= new AudioContext(); void audio.resume(); } catch { audio = null; }
}
function beep() {
  if (!audio) return;
  const at = audio.currentTime;
  for (const d of [0, 0.25]) {
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, at + d);
    g.gain.exponentialRampToValueAtTime(0.3, at + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + d + 0.18);
    o.connect(g).connect(audio.destination);
    o.start(at + d);
    o.stop(at + d + 0.2);
  }
}
const buzz = (p: number[]) => { try { navigator.vibrate?.(p); } catch { /* not on this phone */ } };

function Phone({ t, en, board, stale, langSel }: { t: T; en: boolean; board: Board | null; stale: boolean; langSel: ReactElement }) {
  const [no, setNo] = useState<number | null>(() => { const n = Number(localStorage.getItem(NO_KEY)); return n > 0 ? n : null; });
  const [typed, setTyped] = useState('');
  const [alert, setAlert] = useState(false);
  const [alerts, setAlerts] = useState(() => localStorage.getItem(`${NO_KEY}-alerts`) !== 'off');
  const seen = useRef<{ keys: Set<string>; changed: Set<string> } | null>(null);
  const mine = board && no !== null ? myBouts(board, no) : [];

  // A confirmed place of mine that changed or went (while its bout is still on the board) is told with
  // sound and vibration; a new confirmed bout with a short vibration.
  useEffect(() => {
    if (!board || no === null) { seen.current = null; return; }
    const conf = myBouts(board, no).filter(x => x.bout.status === 'confirmed');
    const keys = new Set(conf.map(x => `${x.bout.id}|${x.slot.slot}`));
    const changed = new Set(conf.filter(x => x.slot.changed).map(x => `${x.bout.id}|${x.slot.slot}`));
    const prev = seen.current;
    seen.current = { keys, changed };
    if (!prev || !alerts) return;
    const onBoard = new Set(board.courts.flat().map(b => b.id));
    const gone = [...prev.keys].some(k => !keys.has(k) && onBoard.has(k.split('|').slice(0, -1).join('|')));
    const moved = [...changed].some(k => !prev.changed.has(k));
    const added = [...keys].some(k => !prev.keys.has(k));
    if (gone || moved) { setAlert(true); beep(); buzz([300, 150, 300]); }
    else if (added) buzz([150]);
  }, [board, no, alerts]);

  const save = () => {
    const n = Number(typed.normalize('NFKC').trim());
    if (!Number.isInteger(n) || n < 1) return;
    unlockSound();
    keepAwake();
    localStorage.setItem(NO_KEY, String(n));
    setNo(n);
    setAlert(false);
  };
  const toggleAlerts = () => {
    const v = !alerts;
    if (v) unlockSound();
    localStorage.setItem(`${NO_KEY}-alerts`, v ? 'on' : 'off');
    setAlerts(v);
  };

  const me = mine.find(x => x.slot.name || x.slot.nameEn)?.slot;
  return (
    <div className="ph" onClick={() => { unlockSound(); keepAwake(); }}>
      <header className="ph-top">
        <b className="ph-tname">{board?.name || t('appTitle')}</b>
        <span className="spacer" />
        {langSel}
      </header>
      {stale && <div className="ph-stale">{t('vStale')}</div>}
      {no === null ? (
        <form className="ph-ask" onSubmit={e => { e.preventDefault(); save(); }}>
          <label htmlFor="myno">{t('vYourNo')}</label>
          <input id="myno" className="ph-input" inputMode="numeric" autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} autoFocus />
          <button className="btn primary ph-go" disabled={!(Number(typed.normalize('NFKC').trim()) > 0)}>{t('vShow')}</button>
          <p className="muted small">{t('vNoHelp')}</p>
        </form>
      ) : (
        <main className="ph-main">
          <div className="ph-me">
            <span>{t('vNoIs')}</span> <b className="ph-myno">{no}</b>
            {me && <span className="ph-myname">{en ? me.nameEn || me.name : me.name || me.nameEn}</span>}
            <span className="spacer" />
            <button className="btn sm" onClick={() => { setTyped(String(no)); setNo(null); }}>{t('vChangeNo')}</button>
          </div>
          {alert && (
            <div className="ph-alert" role="alert">
              <b>{t('vChangedAlert')}</b>
              <button className="btn sm" onClick={() => setAlert(false)}>{t('vSeen')}</button>
            </div>
          )}
          {!board ? <p className="muted">{t('loading')}</p>
            : mine.length === 0 ? <p className="ph-none">{t('vNothing')}</p>
            : mine.map((x, i) => <PhoneBout key={`${x.bout.id}|${x.slot.slot}`} t={t} first={i === 0} court={x.court} b={x.bout} s={x.slot} />)}
          <label className="check ph-alerts"><input type="checkbox" checked={alerts} onChange={toggleAlerts} /> {t('vAlerts')}</label>
          <p className="muted small">{t('vKeepOpen')}</p>
        </main>
      )}
    </div>
  );
}

function PhoneBout({ t, first, court, b, s }: { t: T; first: boolean; court: number; b: BoardBout; s: BoardSlot }) {
  const when = b.index === 0 ? t('vOnNow') : b.index === 1 ? t('vNextUp') : t('vBoutsBefore', { n: b.index });
  return (
    <div className={`ph-bout ${b.status}${first ? ' first' : ''}${s.changed ? ' changed' : ''}`}>
      <div className="ph-line1">
        <span className="ph-court">{t('courtN', { n: court + 1 })}</span>
        <b className="ph-label">{b.label}</b>
        <span className="spacer" />
        <span className="ph-role">{s.standby ? t('vStandby', { s: s.slot }) : s.slot}</span>
      </div>
      <div className="ph-line2">
        <span className="ph-when">{when}</span>
        <span className="muted">{clock(b.start)} · {b.catName} {roundText(b)}</span>
      </div>
      <div className="ph-line3 small">
        {b.status === 'confirmed' ? <span className="ph-conf">{t('stConfirmed')}</span> : <span className="ph-plan">{t('vPlanMay')}</span>}
        {s.changed && <span className="ph-chg">{t('vChanged')}</span>}
      </div>
      {b.swaps.some(w => w.in === s.no || w.out === s.no) && (
        <ul className="small ph-swaps">
          {b.swaps.filter(w => w.in === s.no).map((w, k) => <li key={`i${k}`}>{t('vSwapIn', { p: w.performer || '?', out: w.out ?? '—' })}</li>)}
          {b.swaps.filter(w => w.out === s.no).map((w, k) => <li key={`o${k}`}>{t('vSwapOut', { p: w.performer || '?', in: w.in ?? '—' })}</li>)}
        </ul>
      )}
    </div>
  );
}
