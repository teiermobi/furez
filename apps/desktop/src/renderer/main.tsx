import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import './styles.css';
import { App } from './App';
import { savedAccent, wearAccent } from './lib/accent';
import { speak } from './lib/language';

// Before the first picture, so the app never shows another colour or language than the chosen one.
wearAccent(savedAccent());
speak(window.frs.language === 'de' ? 'de' : 'en');

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false }, mutations: { retry: false } },
});

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MotionConfig reducedMotion="user">
          <App />
        </MotionConfig>
      </QueryClientProvider>
    </StrictMode>,
  );
}
