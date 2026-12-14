import { useEffect, useState } from 'react';
import { useTournament } from '../src/api.ts';
import { LANG_NAMES, useLang, type Key, type Lang } from '../src/i18n.ts';
import { SettingsPage } from './Settings.tsx';
import { RosterPage } from './Roster.tsx';
import { Records } from './Records.tsx';
import { DayPage } from './Day.tsx';
import { PresencePage } from './Presence.tsx';
import { TeamsPage } from './Teams.tsx';
import { LogPage } from './Log.tsx';
import { DevicesPage } from './Devices.tsx';

type Page = 'day' | 'log' | 'presence' | 'teams' | 'devices' | 'settings' | 'roster';
const PAGES: { id: Page; label: Key }[] = [
  { id: 'day', label: 'navDay' },
  { id: 'log', label: 'navLog' },
  { id: 'presence', label: 'navPresence' },
  { id: 'teams', label: 'navTeams' },
  { id: 'devices', label: 'navDevices' },
  { id: 'settings', label: 'navSettings' },
  { id: 'roster', label: 'navRoster' },
];

export function App() {
  const { t, lang, setLang } = useLang();
  const tour = useTournament();
  const [page, setPage] = useState<Page>(() => PAGES.find(p => location.hash === `#${p.id}`)?.id ?? 'day');
  const [records, setRecords] = useState(false);
  // A page with unsaved edits says so here, so the app can warn before they are lost.
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const r = tour.reply;
  const go = (p: Page) => {
    if (p !== page && dirty && !confirm(t('unsaved'))) return;
    setDirty(false);
    setPage(p);
    history.replaceState(null, '', `#${p}`);
  };

  return (
    <div className="host">
      <header className="topbar">
        <b className="brand">{t('appTitle')}</b>
        <span className="tname">{r ? (r.state.settings.name || t('untitled')) : ''}</span>
        <span className="spacer" />
        <button className="btn sm" onClick={() => setRecords(true)}>{t('records')}</button>
        <select className="lang" value={lang} onChange={e => setLang(e.target.value as Lang)} aria-label={t('language')}>
          {(Object.keys(LANG_NAMES) as Lang[]).map(l => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
        </select>
        {r && <span className="muted small">{t('version', { v: r.app })}</span>}
      </header>
      {tour.conn === 'offline' && <div className="banner err">{t('offline')}</div>}
      {r && r.skipped > 0 && <div className="banner warn">{t('skippedWarn', { n: r.skipped })}</div>}
      <div className="layout">
        <nav className="side">
          <div className="sideinner">
            {PAGES.filter(p => p.id !== 'teams' || r?.state.settings.mode === 'court').map(p => (
              <button key={p.id} className={`navbtn${page === p.id ? ' on' : ''}`} onClick={() => go(p.id)}>
                {t(p.label)}
                {p.id === 'roster' && r && r.state.referees.length > 0 && <span className="navcount">{r.state.referees.length}</span>}
              </button>
            ))}
          </div>
        </nav>
        <main className="content">
          {!r ? null
            : page === 'day' ? <DayPage key={r.file} t={t} lang={lang} reply={r} act={tour.act} liveV={tour.liveV} />
            : page === 'log' ? <LogPage key={r.file} t={t} lang={lang} reply={r} act={tour.act} liveV={tour.liveV} />
            : page === 'presence' ? <PresencePage key={r.file} t={t} lang={lang} reply={r} act={tour.act} liveV={tour.liveV} />
            : page === 'teams' && r.state.settings.mode === 'court' ? <TeamsPage key={r.file} t={t} lang={lang} reply={r} act={tour.act} liveV={tour.liveV} onDirty={setDirty} />
            : page === 'devices' ? <DevicesPage key={r.file} t={t} reply={r} liveV={tour.liveV} deviceV={tour.deviceV} />
            : page === 'roster' ? <RosterPage key={r.file} t={t} lang={lang} reply={r} act={tour.act} />
            : <SettingsPage key={r.file} t={t} reply={r} act={tour.act} onDirty={setDirty} />}
        </main>
      </div>
      {records && (
        <Records
          t={t}
          onClose={() => setRecords(false)}
          onSwitched={rep => {
            if (dirty && !confirm(t('unsaved'))) return false;
            setDirty(false);
            tour.set(rep);
            setRecords(false);
            return true;
          }}
        />
      )}
    </div>
  );
}
