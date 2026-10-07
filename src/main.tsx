import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { PlaytestGate } from './components/PlaytestGate';
import './styles/tokens.css';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PlaytestGate><App /></PlaytestGate>
  </React.StrictMode>,
);
