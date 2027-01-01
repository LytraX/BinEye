/** Sets i18next up with the texts, without React: for the command-line program, and the shared code's tests */
import i18n from 'i18next';
import { i18nOptions } from './options';

// The program has no timer, so nothing may wait for one
void i18n.init({ ...i18nOptions, initAsync: false });
