import { useBitsStore } from '@/bits/stores/bits-store';
import { useBlockConfigs } from './use-block-configs';

export function useSheetHandler() {
  const intResolution = useBitsStore(state => state.intResolution);
  const blockConfigs = useBlockConfigs(intResolution);

  return {
    intResolution,
    blockConfigs,
  };
}
