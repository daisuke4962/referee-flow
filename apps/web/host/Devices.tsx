import { useEffect, useState } from 'react';
import { CHIEF_RIGHTS, type DeviceChange, type DevicesReply, type StateReply } from '@referee-flow/shared';
import { api, useLive } from '../src/api.ts';
import type { T } from '../src/i18n.ts';

/**
 * The QR codes for the screens on the venue's network: the referees' phones and the referee room's
 * monitor (no key: they only show), and in court-fixed mode each court chief's device (with the key).
 */
export function DevicesPage({ t, reply, liveV, deviceV }: { t: T; reply: StateReply; liveV: number; deviceV: number }) {
  const s = reply.state;
  const live = useLive(liveV, reply.rev, reply.file);
  const [d, setD] = useState<DevicesReply | null>(null);
  const [addr, setAddr] = useState('');
  const [err, setErr] = useState('');

  const [busy, setBusy] = useState(false);
  const teamCourts = Math.max(0, ...s.teams.map(p => p.courts.length));
  useEffect(() => {
    if (busy) return;
    let stopped = false;
    api.devices().then(r => {
      if (stopped || r.file !== reply.file) return;
      setD(r);
      setAddr(a => (a && r.addresses.some(x => x.address === a) ? a : r.addresses[0]?.address ?? ''));
    }, () => { if (!stopped) setErr(t('diskFailed')); });
    return () => { stopped = true; };
  }, [reply.file, s.settings.mode, teamCourts, live?.feed.courts, deviceV, t, busy]);

  if (!d) return <p className="muted">{err || t('loading')}</p>;
  const base = addr ? `http://${addr}:${d.port}` : '';
  const local = `http://localhost:${d.port}`;
  const change = async (request: DeviceChange) => {
    if (request.op === 'reset' && !confirm(t('devNewKeyAsk'))) return;
    if ((request.op === 'replace' || request.op === 'remove') && !confirm(t('devRevokeAsk'))) return;
    setBusy(true); setErr('');
    if (request.op === 'rights') {
      setD({ ...d, devices: d.devices.map(x => x.device === request.device ? { ...x, rights: request.rights } : x) });
    }
    try {
      const r = await api.changeDevice(request);
      if (r.file === reply.file) setD(r);
    } catch { setD(d); setErr(t('saveFailed')); }
    finally { setBusy(false); }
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
            <button className="btn sm" disabled={busy} onClick={() => change({ file: d.file, op: 'reset' })}>{t('devNewKey')}</button>
          </div>
          <p className="small">{t('devChiefsHelp')}</p>
          <div className="devs">
            {d.devices.map(x => {
              const target = { file: d.file, device: x.device };
              const group = d.devices.filter(y => y.court === x.court);
              return (
                <section key={x.device} className="dev chiefqr">
                  <div className="row">
                    <b>{t('courtN', { n: x.court + 1 })} · {t('devDeviceId')} {group.indexOf(x) + 1}</b>
                    <span className={`tag ${x.paired ? 'st-locked' : 'idle'}`}>{t(x.paired ? 'devPaired' : 'devUnpaired')}</span>
                  </div>
                  <span className="small muted">ID {x.device.slice(0, 6)}</span>
                  {base && <Qr url={`${base}/chief/#${x.invite}`} small />}
                  <fieldset disabled={busy} className="dev-rights">
                    <legend>{t('devRights')}</legend>
                    {CHIEF_RIGHTS.map(k => <label key={k}>
                      <input type="checkbox" checked={x.rights.includes(k)} onChange={e => change({
                        ...target, op: 'rights', rights: e.target.checked ? [...x.rights, k] : x.rights.filter(r => r !== k),
                      })} /> {t(k)}
                    </label>)}
                    {!x.rights.length && <span className="small muted">{t('devReadOnly')}</span>}
                  </fieldset>
                  <div className="row">
                    <button className="btn sm" disabled={busy} onClick={() => change({ ...target, op: 'replace' })}>{t('devReplace')}</button>
                    {group.length > 1 && <button className="btn sm" disabled={busy} onClick={() => change({ ...target, op: 'remove' })}>{t('remove')}</button>}
                    {group.at(-1) === x && <button className="btn sm" disabled={busy} onClick={() => change({ ...target, op: 'add' })}>{t('devAdd')}</button>}
                  </div>
                </section>
              );
            })}
          </div>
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
