/**
 * Jest's features/tools/settings-sections.ts (jest.config.ts): the app globs the tools' section
 * registrations with Vite, which Jest can't; here they are imported by name.
 */
import '@features/tools/words/settings/register';
import '@features/tools/bitsmixer/settings/register';
