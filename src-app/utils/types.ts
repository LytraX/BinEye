export type DataAttributes = Partial<Record<`data-${string}`, string | number | boolean>>;

// The host's error codes are in @shared/host/bindings (HostErrorCode)
export { OsPlatforms, PlatformArchitectures } from '@shared/host/bindings';
export type { OsPlatform, PlatformArchitecture } from '@shared/host/bindings';
