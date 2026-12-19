import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { toolOfPath } from '@shared/domain/tools';
import { showsTool } from '@features/agents/open-documents';
import { isVSCode } from '@utils/system';
import { writeLastTool } from './last-tool';

/**
 * Keeps the tool each route shows as the last one, and as this window's for the agents. Not in VS Code: an editor there is one
 * document of one tool, and its launches never read it
 */
export function useRememberLastTool(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (isVSCode) return;
    const tool = toolOfPath(pathname);
    if (tool) writeLastTool(tool);
    // Settings and Help open over the tool, which is there again after them
    if (tool || pathname === '/') showsTool(tool);
  }, [pathname]);
}
