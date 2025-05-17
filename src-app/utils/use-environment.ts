import { useMemo } from 'react';

export function useEnvironment() {
  const env = useMemo(() => {
    return {
      mode: import.meta.env.MODE,
      isDev: import.meta.env.DEV,
      isProd: import.meta.env.PROD,
      baseUrl: import.meta.env.DEV ? 'http://localhost:5173' : '',
      apiUrl: import.meta.env.VITE_API_URL || '/api',
      // Add any other environment-specific values here
    };
  }, []);

  return env;
}
