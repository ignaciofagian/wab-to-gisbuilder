import type { WebMap } from '../arcgis/types.ts';
import type { ResolvedInput } from '../input/resolve-input.ts';

/** Replaces `input/local-input.ts` in the browser build: browsers have no file system to read. */
const NO_FILES = 'Local files and folders can only be converted with the command line.';

export function readLocalWebMap(): Promise<WebMap> {
  return Promise.reject(new Error(NO_FILES));
}

export function fromLocal(): Promise<ResolvedInput> {
  return Promise.reject(new Error(NO_FILES));
}
