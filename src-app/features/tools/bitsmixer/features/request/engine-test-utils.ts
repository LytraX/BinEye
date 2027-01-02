/** The page's engine as one that only has values, and every edit already */
import { engineWith, type ValueOf } from '@shared/tools/bitsmixer/client/engine-test-utils';
import { runtime } from '@/bitsmixer/engine/runtime';

export function engineHas(valueOf?: ValueOf): void {
  jest.spyOn(runtime, 'whenSynced').mockResolvedValue();
  jest.spyOn(runtime, 'engineClient').mockResolvedValue(engineWith(valueOf));
}
