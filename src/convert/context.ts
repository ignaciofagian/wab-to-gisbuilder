import { ArcGisRequestError, type ArcGisClient } from '../arcgis/client.ts';
import type { IssueScope, MigrationReport } from '../report/report.ts';
import { Projector } from './geometry.ts';
import { ImageCollector } from './images.ts';

/** Shared state for one migration run. */
export class MigrationContext {
  readonly client: ArcGisClient;
  readonly report: MigrationReport;
  readonly images = new ImageCollector();
  readonly projector: Projector;
  /** Service URLs that answered "token required" (secured content). */
  readonly securedServices = new Set<string>();
  private readonly usedIds = new Set<string>();

  constructor(client: ArcGisClient, report: MigrationReport) {
    this.client = client;
    this.report = report;
    this.projector = new Projector(client);
  }

  /**
   * Reports a failed metadata request. Secured services are recorded so the
   * app gets sign-in support; other failures are reported as-is.
   */
  reportRequestError(
    scope: IssueScope,
    subject: string,
    url: string,
    error: unknown,
    consequence: string,
  ): void {
    if (isAuthError(error)) {
      this.securedServices.add(url);
      this.report.warn(
        scope,
        subject,
        `The service is secured; viewers will be asked to sign in. ${consequence} Re-run with --token to read its metadata.`,
      );
      return;
    }
    this.report.warn(
      scope,
      subject,
      `Service metadata could not be read (${error instanceof Error ? error.message : String(error)}). ${consequence}`,
    );
  }

  /** Returns a unique, config-safe id derived from a human readable name. */
  uniqueId(name: string, fallback = 'item'): string {
    const base =
      name
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || fallback;
    let id = base;
    for (let suffix = 2; this.usedIds.has(id); suffix += 1) id = `${base}-${suffix}`;
    this.usedIds.add(id);
    return id;
  }
}

/** ArcGIS "token required" (499), "invalid token" (498) and HTTP 401/403. */
export function isAuthError(error: unknown): boolean {
  return (
    error instanceof ArcGisRequestError &&
    error.code !== undefined &&
    [401, 403, 498, 499].includes(error.code)
  );
}
