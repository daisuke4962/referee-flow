import { createRoot } from 'react-dom/client';
import { setChief } from '../src/api.ts';
import { ChiefApp } from './ChiefApp.tsx';
import '../src/styles.css';

// Only the invitation is printed. Persist the browser secret before the first
// request so a reload after a lost pairing response is safe.
function credential() {
  const invite = location.hash.slice(1);
  if (!/^[\w-]{32}$/.test(invite)) return '';
  try {
    const key = 'referee-flow-chief-' + invite;
    let secret = localStorage.getItem(key);
    if (!secret) {
      secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(key, secret);
    }
    return /^[a-f0-9]{64}$/.test(secret) ? invite + '.' + secret : '';
  } catch { return ''; }
}
setChief(credential());
window.addEventListener('hashchange', () => location.reload());
createRoot(document.getElementById('root')!).render(<ChiefApp />);
