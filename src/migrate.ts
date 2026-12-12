import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_LAYOUT_THEME_ID,
  parseAppConfig,
  type AppConfig,
  type AppConfigInput,
  type LayoutThemeId,
} from '@ignaciofagian/gisbuilder-config';
import type { ArcGisClient } from './arcgis/client.ts';
import { convertAuth, stripTokens } from './convert/auth.ts';
import { convertAppInfo, convertInitialView, convertLayoutTheme, convertThemeColors } from './convert/app.ts';
import { convertBasemaps, DEFAULT_GALLERY_PRESETS } from './convert/basemaps.ts';
import { MigrationContext } from './convert/context.ts';
import { convertOperationalLayers } from './convert/layers/index.ts';
import { convertWidgets, defaultWidgets, widgetName } from './convert/widgets/index.ts';
import { DEFAULT_PORTAL_URL, type ResolvedInput } from './input/resolve-input.ts';
import { MigrationReport } from './report/report.ts';

export const GENERATOR = '@ignaciofagian/wab-to-gisbuilder';

export interface MigrateOptions {
  client: ArcGisClient;
  /** Basemap presets offered in the gallery (defaults to a standard set when the app has a gallery). */
  basemaps?: readonly string[];
  /** Forces a layout theme instead of mapping the WAB theme. */
  layoutTheme?: LayoutThemeId;
  /**
   * The source was read with a token (secured content): the app gets sign-in
   * support even though every request succeeded.
   */
  authenticated?: boolean;
  /** Fixed timestamp, for reproducible output in tests. */
  now?: Date;
}

export interface MigrationResult {
  config: AppConfig;
  report: MigrationReport;
}

export class MigrationValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`The generated configuration is invalid:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'MigrationValidationError';
    this.issues = issues;
  }
}

/** Converts a resolved Web AppBuilder app (or bare web map) into a viewer configuration. */
export async function migrate(input: ResolvedInput, options: MigrateOptions): Promise<MigrationResult> {
  const report = new MigrationReport();
  const context = new MigrationContext(options.client, report);
  const { wabConfig, webMap } = input;

  if (wabConfig?.map?.['3D'])
    report.unsupported('map', 'Scene', 'The app uses a 3D scene; only 2D web maps are supported.');

  const app = convertAppInfo(wabConfig, input.webMapItem, input.location, context);
  const hasGallery =
    !wabConfig ||
    [...(wabConfig.widgetOnScreen?.widgets ?? []), ...(wabConfig.widgetPool?.widgets ?? [])].some(
      (widget) => widgetName(widget) === 'BasemapGallery',
    );
  const basemapResult = await convertBasemaps(
    webMap,
    options.basemaps ?? (hasGallery ? DEFAULT_GALLERY_PRESETS : []),
    context,
  );
  const operational = await convertOperationalLayers(
    webMap.operationalLayers ?? [],
    context,
    input.portalUrl,
  );
  const layers = [...basemapResult.baseLayers, ...operational.layers, ...basemapResult.referenceLayers];

  const widgetResult = wabConfig
    ? await convertWidgets(wabConfig, webMap, layers, operational.layerIdMap, input.location, context)
    : { widgets: defaultWidgets(), basemaps: [] };

  const auth = convertAuth(
    wabConfig,
    input.portalUrl,
    [input.webMapItem],
    context,
    options.authenticated === true,
  );
  const widgets = [...widgetResult.widgets];
  if (
    auth &&
    (context.securedServices.size > 0 || options.authenticated) &&
    !widgets.some((widget) => widget.type === 'account')
  ) {
    // WAB themes showed a sign-in link in the header; the account control plays that role.
    widgets.push({
      id: context.uniqueId('account'),
      type: 'account',
      placement: { type: 'map-control', position: 'top-right', order: 99 },
    });
  }

  const generatedAt = (options.now ?? new Date()).toISOString();
  const webMapItem = input.webMapItem;
  const webMapReference =
    webMapItem?.id && /^[0-9a-f]{32}$/i.test(webMapItem.id)
      ? {
          itemId: webMapItem.id,
          portalUrl: input.portalUrl ?? DEFAULT_PORTAL_URL,
          ...(webMapItem.title ? { title: webMapItem.title } : {}),
          importedAt: generatedAt,
        }
      : undefined;

  const draft: AppConfigInput = stripTokens({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    app,
    theme: convertThemeColors(wabConfig),
    layout: {
      theme:
        options.layoutTheme ?? (wabConfig ? convertLayoutTheme(wabConfig, context) : DEFAULT_LAYOUT_THEME_ID),
    },
    map: {
      ...(webMapReference ? { webMap: webMapReference } : {}),
      initialView: await convertInitialView(wabConfig, webMap, context),
      basemaps: [...basemapResult.basemaps, ...widgetResult.basemaps],
      activeBasemapId: basemapResult.activeBasemapId,
      images: context.images.list(),
    },
    layerGroups: operational.groups,
    layers,
    widgets,
    ...(auth ? { auth } : {}),
    metadata: {
      generator: GENERATOR,
      generatedAt,
      source: input.source,
    },
  });

  const parsed = parseAppConfig(draft);
  if (!parsed.success) throw new MigrationValidationError(parsed.issues);
  return { config: parsed.data, report };
}
