#!/usr/bin/env node
import { LAYOUT_THEME_IDS, type LayoutThemeId } from '@ignaciofagian/gisbuilder-config';
import { Command, InvalidArgumentError, Option } from 'commander';
import { defaultTokenHosts, HttpArcGisClient } from '../arcgis/client.ts';
import { BASEMAP_PRESETS } from '../convert/basemaps.ts';
import { DEFAULT_PORTAL_URL, describeInput, resolveInput } from '../input/resolve-input.ts';
import { migrate, MigrationValidationError } from '../migrate.ts';
import { writeMigration } from '../output/write.ts';
import { createImportServer } from '../server/import-server.ts';

interface CliOptions {
  out?: string;
  portal: string;
  token?: string;
  webmap?: string;
  basemaps?: string[];
  layoutTheme?: LayoutThemeId;
  viewerDist?: string;
  json?: boolean;
}

function slugify(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'app'
  );
}

function parseBasemaps(value: string): string[] {
  const ids = value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const unknown = ids.filter((id) => !(id in BASEMAP_PRESETS));
  if (unknown.length > 0) {
    throw new InvalidArgumentError(
      `Unknown basemap(s): ${unknown.join(', ')}. Available: ${Object.keys(BASEMAP_PRESETS).join(', ')}`,
    );
  }
  return ids;
}

async function run(input: string, options: CliOptions): Promise<void> {
  const token = options.token ?? process.env.ARCGIS_TOKEN;
  const descriptor = describeInput(input, options.portal);
  const portalForToken = descriptor.kind === 'item' ? descriptor.portalUrl : options.portal;
  const client = new HttpArcGisClient({
    ...(token ? { token, tokenHosts: defaultTokenHosts(portalForToken) } : {}),
  });

  const resolved = await resolveInput(input, {
    client,
    portalUrl: options.portal,
    ...(options.webmap ? { webMap: options.webmap } : {}),
  });
  const result = await migrate(resolved, {
    client,
    ...(options.basemaps ? { basemaps: options.basemaps } : {}),
    ...(options.layoutTheme ? { layoutTheme: options.layoutTheme } : {}),
    authenticated: Boolean(token),
  });
  const outDir = options.out ?? `./out/${slugify(result.config.app.title)}`;
  const files = await writeMigration(result, {
    outDir,
    ...(options.viewerDist ? { viewerDist: options.viewerDist } : {}),
  });

  const { report, config } = result;
  if (options.json) {
    process.stdout.write(
      `${JSON.stringify({ files, layers: config.layers.length, widgets: config.widgets.length, issues: report.issues }, null, 2)}\n`,
    );
    return;
  }
  const lines = [
    `Migrated "${config.app.title}" (layout: ${config.layout.theme})`,
    `  Layers:  ${config.layers.length}`,
    `  Widgets: ${config.widgets.length}`,
    `  Not migrated: ${report.count('unsupported')} · With differences: ${report.count('warning')} · Notes: ${report.count('info')}`,
    '',
    `  ${files.appConfig}`,
    `  ${files.reportMarkdown}`,
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

const program = new Command()
  .name('wab2gisbuilder')
  .description('Migrate an ArcGIS Web AppBuilder app (or a web map) to a GisBuilder app configuration.')
  .argument('<input>', 'app URL, item URL or id, config.json URL, or local config.json / app folder')
  .option('-o, --out <dir>', 'output folder (default: ./out/<app-slug>)')
  .option('--portal <url>', 'portal for bare item ids', DEFAULT_PORTAL_URL)
  .option(
    '--token <token>',
    'ArcGIS token for secured content (or set ARCGIS_TOKEN); only sent to the portal hosts',
  )
  .option(
    '--webmap <pathOrId>',
    'use this web map (local JSON file or item id) instead of the one in the app',
  )
  .option(
    '--basemaps <ids>',
    `comma-separated gallery basemaps (${Object.keys(BASEMAP_PRESETS).join(', ')})`,
    parseBasemaps,
  )
  .addOption(
    new Option('--layout-theme <id>', 'force a layout theme instead of mapping the WAB theme').choices(
      LAYOUT_THEME_IDS,
    ),
  )
  .option('--viewer-dist <dir>', 'copy a built viewer into the output folder to get a deployable site')
  .option('--json', 'print a machine-readable summary')
  .action(run);

interface ServeOptions {
  host: string;
  port: number;
  portal: string;
  corsOrigin?: string;
  allowHost?: string[];
  allowPrivateNetwork?: boolean;
  maxConcurrency: number;
  timeout: number;
}

function parsePositiveInteger(value: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0)
    throw new InvalidArgumentError('Expected a positive integer.');
  return number;
}

function collectHosts(value: string, previous: string[] = []): string[] {
  return [
    ...previous,
    ...value
      .split(',')
      .map((host) => host.trim())
      .filter(Boolean),
  ];
}

program
  .command('serve')
  .description('Run the import service used by the GisBuilder builder (GISBUILDER_WAB_IMPORT_URL).')
  .option('--host <host>', 'interface to listen on', '127.0.0.1')
  .option('--port <port>', 'port to listen on', parsePositiveInteger, 5190)
  .option('--portal <url>', 'portal for bare item ids', DEFAULT_PORTAL_URL)
  .option('--cors-origin <origin>', 'browser origin allowed to call the service, e.g. http://localhost:5180')
  .option(
    '--allow-host <hosts>',
    'only fetch from these hosts (repeatable, *.domain wildcards)',
    collectHosts,
  )
  .option('--allow-private-network', 'allow private and loopback addresses (trusted internal networks only)')
  .option('--max-concurrency <n>', 'conversions running at the same time', parsePositiveInteger, 2)
  .option('--timeout <seconds>', 'time limit for one conversion', parsePositiveInteger, 120)
  .action((options: ServeOptions) => {
    const server = createImportServer({
      portalUrl: options.portal,
      maxConcurrency: options.maxConcurrency,
      requestTimeoutMs: options.timeout * 1000,
      ...(options.corsOrigin ? { corsOrigin: options.corsOrigin } : {}),
      ...(options.allowHost ? { allowedHosts: options.allowHost } : {}),
      ...(options.allowPrivateNetwork ? { allowPrivateNetwork: true } : {}),
      log: (line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`),
    });
    server.listen(options.port, options.host, () => {
      process.stdout.write(
        `wab2gisbuilder import service on http://${options.host}:${options.port}/import\n`,
      );
      if (!['127.0.0.1', 'localhost', '::1'].includes(options.host)) {
        process.stdout.write(
          'Warning: the service is reachable from other machines. It has no authentication; put it behind one.\n',
        );
      }
    });
  });

program.parseAsync().catch((error: unknown) => {
  if (error instanceof MigrationValidationError) {
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write(`Migration failed: ${error instanceof Error ? error.message : String(error)}\n`);
  }
  process.exitCode = 1;
});
