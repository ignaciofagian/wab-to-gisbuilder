#!/usr/bin/env node
import { LAYOUT_THEME_IDS, type LayoutThemeId } from '@ignaciofagian/gisbuilder-config';
import { Command, InvalidArgumentError, Option } from 'commander';
import { defaultTokenHosts, HttpArcGisClient } from '../arcgis/client.ts';
import { BASEMAP_PRESETS } from '../convert/basemaps.ts';
import { DEFAULT_PORTAL_URL, describeInput, resolveInput } from '../input/resolve-input.ts';
import { migrate, MigrationValidationError } from '../migrate.ts';
import { writeMigration } from '../output/write.ts';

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

program.parseAsync().catch((error: unknown) => {
  if (error instanceof MigrationValidationError) {
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write(`Migration failed: ${error instanceof Error ? error.message : String(error)}\n`);
  }
  process.exitCode = 1;
});
