import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installConsoleLoggerInterceptor } from '../../src/services/logger';
import './styles.css';

installConsoleLoggerInterceptor();

const root = document.getElementById('root');

if (!root) {
  throw new Error('PingouNota could not find the side-panel root element.');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
