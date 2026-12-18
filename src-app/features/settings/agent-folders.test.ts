import { settingsStorage } from '@utils/store/host-storage';
import {
  addAgentFolder,
  AGENT_FOLDERS_KEY,
  removeAgentFolder,
  setAgentFolderAccess,
} from './agent-folders';

const stored = () => JSON.parse(settingsStorage.getItem(AGENT_FOLDERS_KEY) ?? 'null') as unknown;

describe('the folders agents can use', () => {
  beforeEach(() => settingsStorage.removeItem(AGENT_FOLDERS_KEY));

  it('keeps each as the command-line program reads it: its path and what agents may do', () => {
    addAgentFolder('D:\\Work', true);
    addAgentFolder('D:\\Out', true);
    setAgentFolderAccess('D:\\Out', 'readWrite');
    expect(stored()).toEqual([
      { path: 'D:\\Work', access: 'read' },
      { path: 'D:\\Out', access: 'readWrite' },
    ]);
  });

  it('lists a folder once, its name compared as the system compares it', () => {
    addAgentFolder('D:\\Work', true);
    addAgentFolder('d:\\work', true);
    expect(stored()).toEqual([{ path: 'D:\\Work', access: 'read' }]);
    addAgentFolder('/home/a', false);
    addAgentFolder('/home/A', false);
    expect(stored()).toHaveLength(3);
  });

  it('removes one', () => {
    addAgentFolder('/a', false);
    addAgentFolder('/b', false);
    removeAgentFolder('/a');
    expect(stored()).toEqual([{ path: '/b', access: 'read' }]);
  });

  it('takes a list another window wrote, and passes over what isn’t one', () => {
    settingsStorage.setItem(AGENT_FOLDERS_KEY, '[{"path":"/c","access":"readWrite"},{"x":1},7]');
    addAgentFolder('/d', false);
    expect(stored()).toEqual([
      { path: '/c', access: 'readWrite' },
      { path: '/d', access: 'read' },
    ]);
  });
});
