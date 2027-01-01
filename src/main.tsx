import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {applyScreenRotation} from './game/screen';
import './index.css';

applyScreenRotation();
createRoot(document.getElementById('root')!).render(<App />);
