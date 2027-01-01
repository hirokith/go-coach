import React from 'react';
import ReactDOM from 'react-dom/client';
import './i18n';
import App from './App';
import './styles.css';
import { reportDiagnostic, startDiagnostics } from './platform/diagnostics';

startDiagnostics();

ReactDOM.createRoot(document.getElementById('root')!, {
  onUncaughtError(error) {
    reportDiagnostic('react', error);
    console.error(error);
  },
}).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
