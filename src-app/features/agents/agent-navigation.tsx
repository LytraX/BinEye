/** Takes the window to a page for an agent's server, whose questions come outside of React */
import { useEffect } from 'react';
import { useNavigate, type NavigateFunction } from 'react-router';

let navigate: NavigateFunction | null = null;

/** Null where the app shows no pages, as in the tests of the stores alone */
export const pageNavigation = (): NavigateFunction | null => navigate;

export function AgentNavigation() {
  const own = useNavigate();
  useEffect(() => {
    navigate = own;
  });
  return null;
}
