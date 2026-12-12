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
}

export interface BrowserConvertIssue {
  level: 'info' | 'warning' | 'unsupported';
  scope: string;
  subject: string;
  message: string;
}

export type BrowserConvertResponse =
  | { type: 'result'; id: string; config: unknown; report: { issues: BrowserConvertIssue[] } }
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
