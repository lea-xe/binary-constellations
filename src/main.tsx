import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App.tsx';
import SkyView from './SkyView.tsx';
import { isSkyView } from './lib/link.ts';

const sky = isSkyView();
if (sky) document.title = 'Binary Constellations — Sky';

createRoot(document.getElementById('root')!).render(<StrictMode>{sky ? <SkyView /> : <App />}</StrictMode>);
