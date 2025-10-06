import YAML from 'yaml';
import fs from 'fs';
import path from 'path';

const appCfgData = fs.readFileSync(path.resolve(__dirname, '../../app.yaml'), 'utf8');
export const appCfg = YAML.parse(appCfgData);
