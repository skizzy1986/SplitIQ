import React from 'react';
import ReactDOM from 'react-dom/client';
import * as Sentry from '@sentry/react';
import RouteRoot from './RouteRoot.jsx';
import { initSentry } from './utils/sentry.js';
import ErrorFallback from './components/ErrorFallback.jsx';
import { DARK, LIGHT, DEFAULT_THEME } from './constants/themeValues.js';
import { cssVars } from './utils/themeCss.js';
import './fonts.css';

initSentry();

const themeStyle = document.createElement('style');
themeStyle.id = 'theme-vars';
// values, never THEME — THEME holds var() pointers and would self-reference.
// DEFAULT_THEME (dark) at :root. LIGHT stays under [data-theme='light'] so
// /squat can still opt into it; DARK is repeated under [data-theme='dark'].
themeStyle.textContent = [
  cssVars(DEFAULT_THEME),
  cssVars(LIGHT, "[data-theme='light']"),
  cssVars(DARK, "[data-theme='dark']"),
].join('\n');
document.head.appendChild(themeStyle);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary
      fallback={({ resetError }) => <ErrorFallback resetError={resetError} />}
    >
      <RouteRoot />
    </Sentry.ErrorBoundary>
  </React.StrictMode>
);
