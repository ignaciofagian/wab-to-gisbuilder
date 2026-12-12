/// <reference lib="webworker" />
import { convertInBrowser } from './convert.ts';
import type { BrowserConvertRequest } from './protocol.ts';

/**
 * Entry point of `dist/worker/converter-worker.js`: the converter as a
 * module Web Worker, so pages convert apps without a server and without
 * blocking their interface. See `protocol.ts` for the messages.
 */
declare const self: DedicatedWorkerGlobalScope;

self.addEventListener('message', (event: MessageEvent<BrowserConvertRequest>) => {
  const request = event.data;
  if (request?.type !== 'convert') return;
  void convertInBrowser(request).then((response) => self.postMessage(response));
});
