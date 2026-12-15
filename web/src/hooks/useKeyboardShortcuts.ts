import { useEffect } from 'react';

export function useKeyboardShortcuts(handlers: {
  onSearch: () => void;
  onNewChat: () => void;
  onEscape: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        handlers.onSearch();
        return;
      }
      if (mod && ev.shiftKey && ev.key.toLowerCase() === 'o') {
        ev.preventDefault();
        handlers.onNewChat();
        return;
      }
      if (ev.key === 'Escape') {
        handlers.onEscape();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlers]);
}
