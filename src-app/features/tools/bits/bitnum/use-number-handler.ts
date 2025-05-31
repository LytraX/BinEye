import { useEffect, useRef, useState } from 'react';

export function useNumberHandler({ focused }: { focused: boolean }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isEditing = useState(false);

  useEffect(() => {
    if (focused && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [focused]);

  return { inputRef };
}
