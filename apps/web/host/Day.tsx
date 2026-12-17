import { useMemo, useState } from 'react';
import {
  clock, confirmInfo, slotOptions, standbySlot,
  type Action, type BoutView, type Competitor, type DayBout, type Issue, type IssueCode, type LiveReply, type Referee, type Slot, type StateReply,
} from '@referee-flow/shared';
import { failText, useLive, type Act } from '../src/api.ts';
import type { Key, Lang, T } from '../src/i18n.ts';
import { LinkDialog } from './LinkDialog.tsx';

export const ISSUE_KEY: Record<IssueCode, Key> = {
  empty: 'isEmpty', natAthlete: 'isNatAthlete', natPanel: 'isNatPanel', club: 'isClub', region: 'isRegion', time: 'isTime',
  away: 'isAway', break: 'isBreak', out: 'isOut', cannot: 'isCannot', team: 'isTeam', swap: 'isSwap', inPanel: 'isInPanel',
};

/** "12 山田 太郎" with the nationality, for the chair (who always sees names). */
export function RefLabel({ r, en }: { r: Referee | undefined; en: boolean }) {
  if (!r) return <span className="muted">—</span>;
  return <><b className="num">{r.no}</b> {(en ? r.nameEn || r.name : r.name || r.nameEn)}{r.nat && <span className="nat">{r.nat}</span>}</>;
}

/** A side of a bout: the competitor, or everyone who may still come (their nationalities). */
function SideText({ t, side, comps }: { t: T; side: DayBout['sides'][number]; comps: Record<string, Competitor> }) {
  if (side.entry) {
    const c = comps[side.entry];
    return <>{c?.name || '?'}{c?.nats.map(n => <span key={n} className="nat">{n}</span>)}</>;
  }
  const nats = [...new Set(side.possible.flatMap(id => comps[id]?.nats ?? []))];
  return <span className="muted">{t('sideTbd', { n: side.possible.length })}{nats.slice(0, 8).map(n => <span key={n} className="nat dim">{n}</span>)}{nats.length > 8 && '…'}</span>;
}

/**
 * The day: each court's bouts to come, with the referees placed in them. On a court chief's device
 * (`only`), the one court alone.
 */
export function DayPage({ t, lang, reply, act, liveV, only }: { t: T; lang: Lang; reply: StateReply; act: Act; liveV: number; only?: number }) {
  const live = useLive(liveV, reply.rev, reply.file);
  const s = reply.state;
  const en = lang === 'en';
  const refs = useMemo(() => new Map(s.referees.map(r => [r.id, r])), [s.referees]);
  const [pick, setPick] = useState<{ bout: string; slot: Slot } | null>(null);
  const [linking, setLinking] = useState(false);
  const [err, setErr] = useState('');

  if (!live) return <p className="muted">{t('loading')}</p>;
  const { feed, plan } = live;
  const can = (right: 'slot' | 'confirmed' | 'sheetNext') => !reply.chief || reply.chief.rights.includes(right);
  const courts = plan?.courts ?? [];
  const shownCourt = (c: number) => only === undefined || c === only;
  const alerts = courts.filter((_, c) => shownCourt(c)).flat().filter(v => v.status === 'confirmed').flatMap(v => v.issues.filter(i => !i.soft).map(i => ({ v, i })));

  // The chair confirms a proposal by hand: above all while Court Flow cannot be reached, when the app
  // confirms nothing by itself.
  const confirmBout = async (v: BoutView) => {
    const hard = v.issues.filter(i => !i.soft);
    const why = hard.length ? t('confirmIssues', { n: hard.length }) : '';
    if (!confirm(t('confirmAsk', { b: v.bout.label }) + (why ? `
${why}` : ''))) return;
    setErr('');
    const d = new Date();
    try { await act({ t: 'confirmed', bout: v.bout.id, info: confirmInfo(v, { day: feed.day, now: d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() }) }); }
    catch (e) { setErr(failText(e, t)); }
  };

  const next = async (b: DayBout) => {
    if (!confirm(t('sheetNextConfirm', { b: b.label }))) return;
    setErr('');
    try { await act({ t: 'sheetNext', bout: b.id, at: live.feed.now }); } catch (e) { setErr(failText(e, t)); }
  };

  return (
    <div className="day">
      <div className="toolbar">
        <h2>{t('navDay')}</h2>
        <FeedStatus t={t} live={live} />
        <span className="spacer" />
        {only === undefined && <button className="btn sm" onClick={() => setLinking(true)}>{t('linkButton')}</button>}
      </div>
      {feed.practice && <div className="msg info">{t('cfPractice')}</div>}
      {feed.source === 'courtflow' && !feed.ok && feed.items.length > 0 && <div className="msg err">{t('staleHelp')}</div>}
      {err && <div className="msg err">{err}</div>}
      {s.referees.length === 0 && <div className="msg info">{t('dayNoReferees')}</div>}
      {only === undefined && s.settings.mode === 'court' && s.teams.length === 0 && s.referees.length > 0 && <div className="msg info">{t('dayNoTeams')}</div>}
      {alerts.length > 0 && (
        <div className="msg err alerts">
          <b>{t('alertsTitle', { n: alerts.length })}</b>
          <ul>
            {alerts.map(({ v, i }, k) => (
              <li key={k}><button className="linkish" disabled={!can('slot')} onClick={() => i.slot && setPick({ bout: v.bout.id, slot: i.slot })}>
                {v.bout.label} {i.slot} {refs.get(v.panel[i.slot ?? ''] ?? '')?.no ?? ''} — {t(ISSUE_KEY[i.code])}
              </button></li>
            ))}
          </ul>
        </div>
      )}
      {courts.length === 0 && feed.ok && <p className="muted">{t('dayNoBouts')}</p>}
      <div className="courts">
        {courts.map((list, c) => shownCourt(c) && (
          <section key={c} className="court">
            <h3>{t('courtN', { n: c + 1 })}</h3>
            {list.length === 0 && <p className="muted small">{t('courtEmpty')}</p>}
            {list.map(v => (
              <BoutCard key={v.bout.id} t={t} en={en} v={v} refs={refs} comps={feed.competitors} stale={!feed.ok}
                onSlot={can('slot') ? slot => setPick({ bout: v.bout.id, slot }) : undefined}
                onNext={can('sheetNext') && feed.source === 'sheet' && v.index === 0 ? () => next(v.bout) : undefined}
                onConfirm={can('confirmed') && v.status === 'proposed' ? () => confirmBout(v) : undefined} />
            ))}
          </section>
        ))}
      </div>
      {can('slot') && pick && plan && <SlotDialog t={t} en={en} reply={reply} live={live} bout={pick.bout} slot={pick.slot} act={act} onClose={() => setPick(null)} />}
      {linking && <LinkDialog t={t} reply={reply} act={act} onClose={() => setLinking(false)} />}
    </div>
  );
}

function FeedStatus({ t, live }: { t: T; live: LiveReply }) {
  const f = live.feed;
  const at = f.at ? new Date(f.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  if (f.source === 'sheet') return <span className="feed ok">{!f.ok ? t('feedNoSheet') : f.file ? t('feedSheet', { file: f.file }) : t('feedSheetChief')}</span>;
  if (!f.at) return <span className="feed">{t('feedConnecting')}</span>;
  if (!f.ok) {
    const why: Record<string, Key> = { unreachable: 'feedUnreachable', badReply: 'feedBadReply', oldCourtFlow: 'feedOld' };
    return <span className="feed bad">{t(why[f.error ?? ''] ?? 'feedUnreachable')}{f.items.length > 0 && ` ${t('feedStale')}`}</span>;
  }
  if (f.error === 'noDay') return <span className="feed bad">{t('feedNoDay')}</span>;
  return <span className="feed ok">{t('feedOk', { n: f.day?.n ?? 1, at })}</span>;
}

function BoutCard({ t, en, v, refs, comps, stale, onSlot, onNext, onConfirm }: {
  t: T; en: boolean; v: BoutView; refs: Map<string, Referee>; comps: Record<string, Competitor>; stale: boolean;
  onSlot?: (slot: Slot) => void; onNext?: () => void; onConfirm?: () => void;
}) {
  const b = v.bout;
  const blocked = v.issues.some(i => i.code === 'empty' || i.code === 'time');
  const issueOf = (slot: Slot): Issue | undefined => v.issues.find(i => i.slot === slot && !i.soft) ?? v.issues.find(i => i.slot === slot);
  const name = (id: string) => refs.get(id)?.no ?? '?';
  return (
    <div className={`bout ${v.status}${v.index === 0 ? ' now' : ''}${stale ? ' stale' : ''}`}>
      <div className="bouthead">
        <b className="blabel">{b.label}</b>
        <span className="grow small">{b.catName} <span className="muted">{b.round !== 'P' ? b.round : ''}</span></span>
        <span className="num small muted">{clock(b.start)}</span>
        <span className={`tag ${v.status === 'confirmed' ? 'st-locked' : 'idle'}`}>{t(v.status === 'confirmed' ? 'stConfirmed' : 'stProposed')}</span>
      </div>
      {b.sides.length > 0 && (
        <div className="sides small">
          <div><span className="sidemark blue" />{b.sides[0] && <SideText t={t} side={b.sides[0]} comps={comps} />}</div>
          <div><span className="sidemark red" />{b.sides[1] && <SideText t={t} side={b.sides[1]} comps={comps} />}</div>
        </div>
      )}
      {b.performers && <div className="small muted">{t('performersN', { n: b.performers.length })}</div>}
      <div className="slots">
        {Object.entries(v.panel).map(([slot, id]) => {
          const is = issueOf(slot);
          const cls = ['slot', is && !is.soft ? 'bad' : is ? 'soft' : '', v.changed.includes(slot) ? 'changed' : '', standbySlot(slot) ? 'standby' : ''].filter(Boolean).join(' ');
          const row = v.inRow[slot] ?? 0;
          return (
            <button key={slot} className={cls} disabled={!onSlot} onClick={() => onSlot?.(slot)} title={is ? t(ISSUE_KEY[is.code]) : ''}>
              <span className="sname">{slot}</span>
              <span className="grow sref">{id ? <RefLabel r={refs.get(id)} en={en} /> : <span className="err-text">{t('slotEmpty')}</span>}</span>
              {row >= 2 && <span className="inrow">{t('inRow', { n: row })}</span>}
              {v.pinned.includes(slot) && <span title={t('pinned')}>📌</span>}
              {is && <span className="why">{t(ISSUE_KEY[is.code])}</span>}
            </button>
          );
        })}
      </div>
      {v.swaps.length > 0 && (
        <ul className="swaps small">
          {v.swaps.map((x, k) => <li key={k}>{comps[x.entry]?.name ?? '?'}: {name(x.out)} → {x.in ? name(x.in) : <span className="err-text">{t('noStandby')}</span>}</li>)}
        </ul>
      )}
      {(onNext || onConfirm) && (
        <div className="row end">
          {onConfirm && blocked && <span className="err-text small">{t('panelBlocked')}</span>}
          {onConfirm && <button className={`btn sm${stale ? ' primary' : ''}`} disabled={blocked} onClick={onConfirm}>{t('confirmButton')}</button>}
          {onNext && <button className="btn sm" onClick={onNext}>{t('sheetNext')}</button>}
        </div>
      )}
    </div>
  );
}

/** Choosing who goes in a slot: everyone, with what speaks against each. */
function SlotDialog({ t, en, reply, live, bout, slot, act, onClose }: {
  t: T; en: boolean; reply: StateReply; live: LiveReply; bout: string; slot: Slot; act: Act; onClose: () => void;
}) {
  const s = reply.state;
  const v = live.plan?.courts.flat().find(x => x.bout.id === bout);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const options = useMemo(() => (live.plan ? slotOptions(s, live.feed, live.plan, bout, slot, live.busy?.[bout]) : []), [s, live, bout, slot]);
  if (!v) return null;
  const current = v.panel[slot] ?? null;
  const confirmed = v.status === 'confirmed';
  const k = q.normalize('NFKC').trim().toLowerCase();
  const shown = options.filter(o => !k || String(o.ref.no) === k || [o.ref.name, o.ref.nameEn, o.ref.nat].some(x => x.normalize('NFKC').toLowerCase().includes(k)));

  const put = async (ref: string | null, unpin = false) => {
    setBusy(true); setErr('');
    try { await act({ t: 'slot', bout, slot, ref, ...(unpin ? { unpin } : {}) }); onClose(); } catch (e) { setErr(failText(e, t)); } finally { setBusy(false); }
  };
  const choose = (o: (typeof options)[number]) => {
    if (o.issues.some(i => i.code === 'time')) { setErr(t('isTime')); return; }
    const hard = o.issues.filter(i => !i.soft);
    if (hard.length && !confirm(t('putAnyway', { why: hard.map(i => t(ISSUE_KEY[i.code])).join('、') }))) return;
    if (confirmed && !confirm(t('changeConfirmed'))) return;
    // Someone already in this bout's panel: the two places are swapped.
    const other = Object.keys(v.panel).find(x => x !== slot && v.panel[x] === o.ref.id);
    if (!other) { void put(o.ref.id); return; }
    if (confirmed && !current) { setErr(t('panelBlocked')); return; }
    const acts: Action[] = confirmed
      ? [{ t: 'slot', bout, slot, ref: o.ref.id, swapWith: other }]
      : [...(v.pinned.includes(other) ? [{ t: 'slot', bout, slot: other, ref: null, unpin: true } as Action] : []), { t: 'slot', bout, slot, ref: o.ref.id }];
    setBusy(true); setErr('');
    act(...acts).then(onClose, e => setErr(failText(e, t))).finally(() => setBusy(false));
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal wide" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('slotTitle', { b: v.bout.label, slot })}>
        <h2>{t('slotTitle', { b: v.bout.label, slot })} <span className="muted small">{v.bout.catName} {v.bout.round} {clock(v.bout.start)}</span></h2>
        <p className="help">{t(confirmed ? 'slotHelpConfirmed' : 'slotHelpProposed')}</p>
        <div className="row">
          <input className="field" autoFocus placeholder={t('search')} value={q} onChange={e => setQ(e.target.value)} />
          <span className="spacer" />
          {!confirmed && v.pinned.includes(slot) && <button className="btn sm" disabled={busy} onClick={() => put(null, true)}>{t('unpin')}</button>}
          {current && (!confirmed || standbySlot(slot)) && <button className="btn sm" disabled={busy} onClick={() => { if (!confirmed || confirm(t('changeConfirmed'))) void put(null); }}>{t('leaveEmpty')}</button>}
        </div>
        {err && <div className="msg err">{err}</div>}
        <div className="tablewrap tall">
          <table className="table">
            <thead><tr><th className="num">{t('colNo')}</th><th>{t('colName')}</th><th>{t('colNat')}</th><th className="num">{t('todayBouts')}</th><th>{t('notes')}</th></tr></thead>
            <tbody>
              {shown.map(o => {
                const hard = o.issues.some(i => !i.soft);
                return (
                  <tr key={o.ref.id} className={`click${hard ? ' dim' : ''}${o.ref.id === current ? ' on' : ''}`} onClick={() => !busy && choose(o)}>
                    <td className="num refno">{o.ref.no}</td>
                    <td className="nw">{en ? o.ref.nameEn || o.ref.name : o.ref.name || o.ref.nameEn}{o.ref.id === current && <span className="tag">{t('nowInSlot')}</span>}</td>
                    <td>{o.ref.nat}</td>
                    <td className="num">{o.load}</td>
                    <td className="small">
                      {o.issues.map((i, n) => <span key={n} className={`tag ${i.soft ? 'warnish' : 'badtag'}`}>{t(ISSUE_KEY[i.code])}</span>)}
                      {o.busy.length > 0 && <span className="muted"> {o.busy.join(', ')}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="row end"><button className="btn" onClick={onClose}>{t('close')}</button></div>
      </div>
    </div>
  );
}
