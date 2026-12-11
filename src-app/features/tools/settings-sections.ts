/**
 * Every tool's settings section: each tool registers its own from `<tool>/settings/register.ts`
 * (features/settings/registry.ts), picked up here by a glob, so a later tool adds its section
 * without a list to edit. The registrations are small: a tool's page loads with its own code.
 * Jest maps this module to scripts/jest/settings-sections.ts (no `import.meta.glob` there).
 */
import.meta.glob('./*/settings/register.ts', { eager: true });
