import React from 'react';
import ReactDOM from 'react-dom/client';
import { PublicSolvexLanding } from './components/PublicSolvexLanding';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);
const pathname = window.location.pathname;

// The public SOLVEX site must not initialize the authenticated application.
// App imports server-oriented storage and verification modules; keep that
// application in a separate lazy chunk so the public route stays browser-safe.
const isPublicLanding = pathname === '/' || pathname === '/solvex' || pathname === '/solvex/';

if (isPublicLanding) {
  root.render(
    <React.StrictMode>
      <PublicSolvexLanding />
    </React.StrictMode>
  );
} else {
  import('./App')
    .then(({ default: App }) => {
      root.render(
        <React.StrictMode>
          <App />
        </React.StrictMode>
      );
    })
    .catch((error) => {
      console.error('SOLVEX application failed to initialize:', error);
      const container = document.getElementById('root');
      if (container) {
        container.textContent = 'SOLVEX workspace could not initialize. Please retry or contact support.';
      }
    });
}
