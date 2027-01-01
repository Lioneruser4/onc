import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { applyScreenRotation } from './game/screen';
import './index.css';

function showFatal(msg: string) {
  const el = document.getElementById('root');
  if (!el) return;
  el.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.style.cssText =
    'min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#1b2430;color:#fff;padding:24px;font-family:system-ui,sans-serif;text-align:center';
  const box = document.createElement('div');
  box.style.cssText =
    'max-width:420px;background:rgba(15,23,42,.92);border:1px solid rgba(255,255,255,.18);border-radius:14px;padding:20px';
  const title = document.createElement('h1');
  title.textContent = 'CraftWorld';
  title.style.cssText = 'color:#facc15;font-size:18px;margin:0 0 8px';
  const text = document.createElement('p');
  text.textContent = msg;
  text.style.cssText = 'font-size:13px;opacity:.85;margin:0 0 14px;word-break:break-word';
  const btn = document.createElement('button');
  btn.textContent = 'Yenidən yüklə';
  btn.style.cssText =
    'background:#facc15;color:#111;border:0;border-radius:8px;padding:8px 16px;font-weight:700;cursor:pointer';
  btn.onclick = () => window.location.reload();
  box.append(title, text, btn);
  wrap.appendChild(box);
  el.appendChild(wrap);
}

try {
  applyScreenRotation();
  const rootEl = document.getElementById('root');
  if (!rootEl) throw new Error('Root element missing');
  createRoot(rootEl).render(<App />);
} catch (err) {
  showFatal(err instanceof Error ? err.message : String(err));
}
