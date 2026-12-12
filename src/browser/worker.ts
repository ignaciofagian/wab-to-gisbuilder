/// <reference lib="webworker" />
import { convertInBrowser } from './convert.ts';
import type { BrowserConvertRequest, BrowserJsonpResult, WorkerMessage } from './protocol.ts';

/**
 * Entry point of `dist/worker/converter-worker.js`: the converter as a
 * module Web Worker, so pages convert apps without a server and without
 * blocking their interface. See `protocol.ts` for the messages.
 */
declare const self: DedicatedWorkerGlobalScope;

const JSONP_TIMEOUT_MS = 30_000;
const waiting = new Map<string, (result: BrowserJsonpResult) => void>();
let sequence = 0;

const post = (message: WorkerMessage): void => self.postMessage(message);

/** Asks the page to load a JSONP resource (the page runs it in a sandboxed frame). */
function loadJsonp(url: string): Promise<unknown> {
  const requestId = `jsonp-${++sequence}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(requestId);
      reject(new Error('JSONP request timed out.'));
    }, JSONP_TIMEOUT_MS);
    waiting.set(requestId, (result) => {
      clearTimeout(timer);
      if (result.ok) resolve(result.json);
      else reject(new Error(result.message));
    });
    post({ type: 'jsonp', requestId, url });
  });
}

self.addEventListener('message', (event: MessageEvent<BrowserConvertRequest | BrowserJsonpResult>) => {
  const message = event.data;
  if (message?.type === 'jsonp-result') {
    waiting.get(message.requestId)?.(message);
    waiting.delete(message.requestId);
    return;
  }
  if (message?.type !== 'convert') return;
  void convertInBrowser(message, message.jsonp ? loadJsonp : undefined).then(post);
});
