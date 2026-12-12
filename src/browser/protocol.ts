import type { LayoutThemeId } from '@ignaciofagian/gisbuilder-config';

/**
 * Messages between a page and the converter running in a Web Worker
 * (`dist/worker/converter-worker.js`). Every request carries an `id` that the
 * answer repeats, so one worker can serve several conversions.
 */
export interface BrowserConvertRequest {
  type: 'convert';
  id: string;
  /** Item id, item page link, Web AppBuilder app link or config.json link. */
  input: string;
  /** Portal for bare item ids. Defaults to ArcGIS Online. */
  portalUrl?: string;
  /** ArcGIS token for secured content. It is only sent to the portal and its servers. */
  token?: string;
  basemaps?: readonly string[];
  layoutTheme?: LayoutThemeId;
  /**
   * The page answers `jsonp` messages, so public resources of servers that
   * block cross-origin requests can still be read (never with a token).
   */
  jsonp?: boolean;
}

/**
 * Sent by the worker when a public `f=json` request was blocked by CORS. The
 * page loads `url` with a `callback` parameter in a sandboxed frame and answers
 * with a `jsonp-result` carrying the same `requestId`.
 */
export interface BrowserJsonpRequest {
  type: 'jsonp';
  requestId: string;
  url: string;
}

export type BrowserJsonpResult =
  | { type: 'jsonp-result'; requestId: string; ok: true; json: unknown }
  | { type: 'jsonp-result'; requestId: string; ok: false; message: string };

export interface BrowserConvertIssue {
  level: 'info' | 'warning' | 'unsupported';
  scope: string;
  subject: string;
  message: string;
}

export type BrowserConvertResponse =
  | {
      type: 'result';
      id: string;
      config: unknown;
      report: { issues: BrowserConvertIssue[] };
      /** Hosts whose resources were read with JSONP because they block cross-origin requests. */
      jsonpHosts: string[];
    }
  | {
      type: 'error';
      id: string;
      message: string;
      /**
       * The browser could not reach a server (network failure or a response
       * blocked by CORS). A server-side converter can usually still read it.
       */
      network: boolean;
    };

export type WorkerMessage = BrowserConvertResponse | BrowserJsonpRequest;
