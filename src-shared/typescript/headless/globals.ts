/** What our code takes from a browser and the program's engine lacks; imported before any of it */
import { HostTextDecoder, HostTextEncoder } from './text-codec';

Object.assign(globalThis, { TextDecoder: HostTextDecoder, TextEncoder: HostTextEncoder });
