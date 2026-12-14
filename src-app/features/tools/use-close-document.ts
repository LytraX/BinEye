/**
 * A tool's Close: the document is left for the start screen. The start screen shows first and the
 * document goes behind it, so the tool is never seen without one. Rendered in the tool, whose
 * effects stop as another page takes its place (ui/app-layout.tsx): that's the sign it's hidden.
 */
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';

export interface CloseDocument {
  /** Resolves once a save under way has ended: what it wrote isn't asked about */
  settled: () => Promise<void>;
  /** The tool's own question about unsaved changes; true to go on */
  confirm: () => Promise<boolean>;
  /** The document goes; nobody sees the tool now */
  close: () => void | Promise<void>;
}

export function useCloseDocument({ settled, confirm, close }: CloseDocument): () => Promise<void> {
  const navigate = useNavigate();
  const shown = useRef(false);
  const whenHidden = useRef<(() => void) | null>(null);
  const running = useRef(false);

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      whenHidden.current?.();
      whenHidden.current = null;
    };
  }, []);

  return async () => {
    if (running.current) return;
    running.current = true;
    try {
      await settled();
      // Another page was opened meanwhile: a question there would be out of place
      if (!shown.current || !(await confirm())) return;
      const hidden = shown.current
        ? new Promise<void>(resolve => (whenHidden.current = resolve))
        : null;
      void navigate('/');
      await hidden;
      await close();
    } finally {
      running.current = false;
    }
  };
}
