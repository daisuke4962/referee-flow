import { createRoot } from 'react-dom/client';
import { setChief } from '../src/api.ts';
import { ChiefApp } from './ChiefApp.tsx';
import '../src/styles.css';

// The key and the court come in the QR code's address: /chief/?k=<key>&c=<court number from 1>.
const q = new URLSearchParams(location.search);
const court = Math.max(1, Math.floor(Number(q.get('c')) || 1)) - 1;
setChief(q.get('k') ?? '', court);
createRoot(document.getElementById('root')!).render(<ChiefApp court={court} />);
