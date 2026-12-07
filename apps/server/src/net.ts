// Which address staff devices should use to reach this PC on the venue's router.
// Taken from Scoring Test (by way of Poomsae Scoring), where it has been tried on real routers and phone hotspots.
import { networkInterfaces } from 'node:os';
import { createSocket } from 'node:dgram';

/**
 * The address this PC would use to reach the internet: on a PC with several adapters (Wi-Fi,
 * Ethernet, VPN, virtual switches) it is the one on the real network. Nothing is sent: a UDP
 * "connect" only asks the system which route it would take. Null when there is no route at all,
 * as on a router with no internet, which is normal in a venue.
 */
export function detectPrimaryIPv4(): Promise<string | null> {
  return new Promise(resolve => {
    let done = false;
    const s = createSocket('udp4');
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      try { s.close(); } catch { /* already closed */ }
      resolve(v);
    };
    s.on('error', () => finish(null));
    setTimeout(() => finish(null), 500);
    try {
      s.connect(53, '8.8.8.8', () => {
        try { finish(s.address().address); } catch { finish(null); }
      });
    } catch { finish(null); }
  });
}

/** Reachable IPv4 addresses, the routable one first. Link-local (169.254.x) is never reachable. */
export function lanCandidates(primary: string | null): { address: string; label: string; primary: boolean }[] {
  const out: { address: string; label: string; primary: boolean }[] = [];
  for (const [label, addrs] of Object.entries(networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      out.push({ address: a.address, label, primary: a.address === primary });
    }
  }
  out.sort((x, y) => Number(y.primary) - Number(x.primary));
  return out;
}

/** The organiser's pages answer only on this PC itself. */
export function isLoopback(address: string | undefined): boolean {
  return !!address && (address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1');
}
