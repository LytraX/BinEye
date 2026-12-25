import i18n from 'i18next';

/** The first letter in capitals (a sentence that starts with a type's words) */
export function sentence(s: string): string {
  return s.charAt(0).toLocaleUpperCase(i18n.language) + s.slice(1);
}
