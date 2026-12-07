import { createRoot } from 'react-dom/client';
import { ViewApp } from './ViewApp.tsx';
import '../src/styles.css';
import './view.css';

// /view/ is a referee's phone; /view/?screen=monitor is the referee room's monitor (&c=1,2 for some courts only).
createRoot(document.getElementById('root')!).render(<ViewApp />);
