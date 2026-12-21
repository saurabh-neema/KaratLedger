import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { KarigarApp } from './karigar/KarigarApp';
import './index.css';

createRoot(document.getElementById('karigar-root')!).render(
  <StrictMode>
    <KarigarApp />
  </StrictMode>,
);
