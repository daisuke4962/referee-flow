import { useEffect, useState } from 'react';
import type { DevicesReply, StateReply } from '@referee-flow/shared';
import { api, useLive } from '../src/api.ts';
import type { T } from '../src/i18n.ts';

/**
 * The QR codes for the screens on the venue's network: the referees' phones and the referee room's
 * monitor (no key: they only show), and in court-fixed mode each court chief's device (with the key).
 */
export function DevicesPage({ t, reply, liveV }: { t: T; reply: StateReply; liveV: number }) {
  const s = reply.state;
  const live = useLive(liveV, reply.rev, reply.file);
  const [d, setD] = useState<DevicesReply | null>(null);
  const [addr, setAddr] = useState('');
  const [err, setErr] = useState('');

  const load = () => api.devices().then(r => { setD(r); setAddr(a => (a && r.addresses.some(x => x.address === a) ? a : r.addresses[0]?.address ?? '')); }, () => setErr(t('diskFailed')));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) return <p className="muted">{err || t('loading')}</p>;
  const base = addr ? `http://${addr}:${d.port}` : '';
  const local = `http://localhost:${d.port}`;
  const courts = Math.max(live?.feed.courts ?? 0, s.teams[0]?.courts.length ?? 0, 1);
  const newKey = async () => {
    if (!confirm(t('devNewKeyAsk'))) return;
    try { const r = await api.newKey(); setD(r); } catch { setErr(t('diskFailed')); }
  };

  return (
    <div>
      <div className="toolbar"><h2>{t('navDevices')}</h2></div>
      <p className="help">{t('devHelp')}</p>
      {err && <div className="msg err">{err}</div>}
      {d.addresses.length === 0 ? <div className="msg err">{t('devNoNetwork')}</div> : (
        <label className="lbl inline"><span>{t('devAddress')}</span>
          <select className="field" value={addr} onChange={e => setAddr(e.target.value)} style={{ width: 'auto' }}>
            {d.addresses.map(a => <option key={a.address} value={a.address}>{a.address}（{a.label}）{a.primary ? ` ${t('devPrimary')}` : ''}</option>)}
          </select>
        </label>
      )}
      {d.addresses.length > 1 && <p className="muted small">{t('devManyAddresses')}</p>}
      <div className="devs">
        <section className="card dev">
          <h3>{t('devPhones')}</h3>
          <p className="small">{t('devPhonesHelp')}</p>
          {base && <Qr url={`${base}/view/`} />}
          <p className="small muted">{s.settings.showNames ? t('devNamesShown') : t('devNumbersOnly')}</p>
        </section>
        <section className="card dev">
          <h3>{t('devMonitor')}</h3>
          <p className="small">{t('devMonitorHelp')}</p>
          <div className="row">
            <a className="btn sm" href={`${local}/view/?screen=monitor`} target="_blank" rel="noreferrer">{t('devOpenHere')}</a>
          </div>
          {base && <Qr url={`${base}/view/?screen=monitor`} />}
          <p className="small muted">{t('devMonitorCourts')}</p>
        </section>
      </div>
      {s.settings.mode === 'court' && (
        <section className="card dev wide">
          <div className="toolbar">
            <h3>{t('devChiefs')}</h3>
            <span className="spacer" />
            <button className="btn sm" onClick={newKey}>{t('devNewKey')}</button>
          </div>
          <p className="small">{t('devChiefsHelp')}</p>
          {base && (
            <div className="devs">
              {Array.from({ length: courts }, (_, c) => (
                <div key={c} className="dev chiefqr">
                  <b>{t('courtN', { n: c + 1 })}</b>
                  <Qr url={`${base}/chief/?k=${encodeURIComponent(d.key)}&c=${c + 1}`} small />
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function Qr({ url, small }: { url: string; small?: boolean }) {
  return (
    <div className={`qr${small ? ' small' : ''}`}>
      <img src={`/api/devices/qr?text=${encodeURIComponent(url)}`} alt={url} />
      <code className="small">{url}</code>
    </div>
  );
}
