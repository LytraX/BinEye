import ui from './ui';
import messages from './messages';
import tools from './tools';
import titles from './titles';
import controls from './controls';
import startScreen from './start-screen';
import cli from './cli';

export const en = {
  language: 'English',
  ui,
  controls,
  tools,
  titles,
  messages,
  startScreen,
  cli,
} as const;
