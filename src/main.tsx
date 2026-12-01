import './polyfills/iteratorPolyfill';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __MERAJ_MARK_MOUNTED__?: () => void;
    __MERAJ_REPORT_BOOT_ERROR__?: (title: string, detail: string) => void;
  }
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  window.__MERAJ_REPORT_BOOT_ERROR__?.(
    'خطا در یافتن عنصر ریشه صفحه',
    'عنصر با شناسه #root در سند HTML یافت نشد.',
  );
} else {
  try {
    createRoot(rootElement).render(<App />);
    window.__MERAJ_MARK_MOUNTED__?.();
  } catch (error) {
    const detail =
      error instanceof Error
        ? error.stack || error.message
        : String(error || 'Unknown mount error');
    window.__MERAJ_REPORT_BOOT_ERROR__?.(
      'خطا در اجرای اولیه رابط کاربری سامانه',
      detail,
    );
  }
}
