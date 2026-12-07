import { useEffect, useState } from 'react';
import { teamsAt } from '@referee-flow/shared';
import { api, ApiError, useTournament } from '../src/api.ts';
import { LANG_NAMES, useLang, type Lang } from '../src/i18n.ts';
import { DayPage } from '../host/Day.tsx';

/** A court chief's device (court-fixed mode): the chair's day page for one court. */
export function ChiefApp({ court }: { court: number }) {
  const { t, lang, setLang } = useLang();
  const tour = useTournament();
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    api.state().catch(e => { if (e instanceof ApiError && e.status === 403) setRefused(true); });
  }, [tour.conn]);

  const r = tour.reply;
  const s = r?.state;
  const now = new Date();
  const team = s ? teamsAt(s.teams, now.getHours() * 3600 + now.getMinutes() * 60)?.courts[court] ?? [] : [];
  const refs = new Map((s?.referees ?? []).map(x => [x.id, x]));
  const en = lang === 'en';

  return (
    <div className="host chief">
      <header className="topbar">
        <b className="brand">{t('chiefTitle', { n: court + 1 })}</b>
        <span className="tname">{s ? (s.settings.name || t('untitled')) : ''}</span>
        <span className="spacer" />
        <select className="lang" value={lang} onChange={e => setLang(e.target.value as Lang)} aria-label={t('language')}>
          {(Object.keys(LANG_NAMES) as Lang[]).map(l => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
        </select>
      </header>
      {refused ? <div className="banner err">{t('chiefRefused')}</div>
        : tour.conn === 'offline' && <div className="banner err">{t('offline')}</div>}
      {r && s && !refused && (
        <main className="content">
          {s.settings.mode !== 'court' ? <div className="msg info">{t('chiefNotCourt')}</div> : <>
            <p className="help">{t('chiefHelp')}</p>
            {team.length > 0 && (
              <p className="small teamline">
                <b>{t('chiefTeam')}</b> {team.map(id => refs.get(id)).filter(Boolean).map(x => (
                  <span key={x!.id} className="teammate"><b className="num">{x!.no}</b> {en ? x!.nameEn || x!.name : x!.name || x!.nameEn}</span>
                ))}
              </p>
            )}
            <DayPage key={r.file} t={t} lang={lang} reply={r} act={tour.act} liveV={tour.liveV} only={court} />
          </>}
        </main>
      )}
    </div>
  );
}
