import type {
  BasemapInput,
  LayerInput,
  MapCorner,
  WidgetInstanceInput,
} from '@ignaciofagian/gisbuilder-config';
import type { WabConfig, WabPosition, WabWidget, WebMap } from '../../arcgis/types.ts';
import type { AppLocation } from '../../input/app-location.ts';
import { DEFAULT_PORTAL_URL } from '../../input/resolve-input.ts';
import type { MigrationContext } from '../context.ts';
import { THEME_WIDGETS, widgetConverters } from './converters.ts';
import type { WidgetConverterContext } from './types.ts';

export { widgetConverters, THEME_WIDGETS } from './converters.ts';
export type { WidgetConverter, WidgetConverterContext } from './types.ts';

/** WAB widget name, from `name` or from the module uri (`widgets/Legend/Widget`). */
export function widgetName(widget: WabWidget): string | undefined {
  return widget.name ?? widget.uri?.match(/widgets\/([^/]+)\/Widget/)?.[1];
}

/** Maps a WAB on-screen position (offsets from the map edges) onto a map corner. */
export function positionToCorner(position: WabPosition | undefined): MapCorner {
  const vertical = position?.top === undefined && position?.bottom !== undefined ? 'bottom' : 'top';
  const horizontal = position?.left === undefined && position?.right !== undefined ? 'right' : 'left';
  return `${vertical}-${horizontal}`;
}

/**
 * Sort key of an on-screen widget inside its corner: from the map edge
 * inwards, so the corner stacks them as WAB placed them (top corners top to
 * bottom, bottom corners bottom to top), then from the side edge inwards.
 */
function screenRank(position: WabPosition | undefined): [number, number] {
  const corner = positionToCorner(position);
  const vertical = corner.startsWith('top') ? (position?.top ?? 0) : -(position?.bottom ?? 0);
  const horizontal = corner.endsWith('left') ? (position?.left ?? 0) : (position?.right ?? 0);
  return [vertical, horizontal];
}

function byScreenPosition(a: WabWidget, b: WabWidget): number {
  const [av, ah] = screenRank(a.position);
  const [bv, bh] = screenRank(b.position);
  return av - bv || ah - bh;
}

function flatten(section: WabConfig['widgetOnScreen'], context: MigrationContext): WabWidget[] {
  const groups = section?.groups ?? [];
  if (groups.some((group) => (group.widgets?.length ?? 0) > 0)) {
    context.report.info(
      'widget',
      'Widget groups',
      'Widget groups are flattened: each widget gets its own launcher.',
    );
  }
  return [...(section?.widgets ?? []), ...groups.flatMap((group) => group.widgets ?? [])];
}

async function resolveConfig(
  widget: WabWidget,
  location: AppLocation | undefined,
  context: MigrationContext,
): Promise<Record<string, unknown>> {
  if (widget.config && typeof widget.config === 'object') return widget.config as Record<string, unknown>;
  if (typeof widget.config !== 'string') return {};
  if (!location) {
    context.report.warn(
      'widget',
      widget.label ?? widgetName(widget) ?? 'Widget',
      'The widget config file cannot be read without the app folder; defaults are used.',
    );
    return {};
  }
  try {
    const config = await location.readJson(widget.config);
    return config && typeof config === 'object' ? (config as Record<string, unknown>) : {};
  } catch (error) {
    context.report.warn(
      'widget',
      widget.label ?? widgetName(widget) ?? 'Widget',
      `Config "${widget.config}" could not be read (${(error as Error).message}); defaults are used.`,
    );
    return {};
  }
}

export interface WidgetsResult {
  widgets: WidgetInstanceInput[];
  basemaps: BasemapInput[];
}

export async function convertWidgets(
  wabConfig: WabConfig,
  webMap: WebMap,
  layers: readonly LayerInput[],
  layerIdMap: ReadonlyMap<string, string>,
  location: AppLocation | undefined,
  migration: MigrationContext,
): Promise<WidgetsResult> {
  const widgets: WidgetInstanceInput[] = [];
  const basemaps: BasemapInput[] = [];
  const entries = [
    ...flatten(wabConfig.widgetOnScreen, migration)
      .sort(byScreenPosition)
      .map((widget) => ({
        widget,
        location: 'on-screen' as const,
      })),
    ...flatten(wabConfig.widgetPool, migration).map((widget) => ({ widget, location: 'pool' as const })),
  ];

  let panelOrder = 0;
  const cornerOrder = new Map<MapCorner, number>();
  for (const { widget, location: widgetLocation } of entries) {
    const name = widgetName(widget);
    const subject = widget.label ?? name ?? 'Widget';
    if (!name) continue;
    if (THEME_WIDGETS.has(name)) {
      migration.report.info('widget', subject, 'Provided by the layout theme.');
      continue;
    }
    if (widget.visible === false) {
      migration.report.info(
        'widget',
        subject,
        'The widget was hidden in the original app and was not migrated.',
      );
      continue;
    }
    const converter = widgetConverters[name];
    if (!converter) {
      migration.report.unsupported('widget', subject, `The "${name}" widget has no equivalent yet.`);
      continue;
    }

    const context: WidgetConverterContext = {
      migration,
      webMap,
      layers,
      layerIdMap,
      location: widgetLocation,
      corner: positionToCorner(widget.position),
      config: await resolveConfig(widget, location, migration),
      addBasemap: (basemap) => basemaps.push(basemap),
      resolveUrl: (path) => location?.resolveUrl(path),
      portalUrl: wabConfig.portalUrl ?? wabConfig.map?.portalUrl ?? DEFAULT_PORTAL_URL,
    };
    try {
      for (const converted of await converter(widget, context)) {
        let placement = converted.placement;
        // WAB opens on-screen widgets in a panel of their own, next to their icon on the map,
        // independent of the theme's widget panel: they become map buttons.
        if (widgetLocation === 'on-screen' && placement.type === 'panel') {
          placement = {
            type: 'map-button',
            position: context.corner,
            ...(placement.openOnStart ? { openOnStart: true } : {}),
          };
        }
        if (placement.type === 'map-control' || placement.type === 'map-button') {
          const order = cornerOrder.get(placement.position) ?? 0;
          cornerOrder.set(placement.position, order + 1);
          widgets.push({ ...converted, placement: { ...placement, order } });
        } else if (placement.type === 'panel' || placement.type === 'dock') {
          widgets.push({ ...converted, placement: { ...placement, order: panelOrder++ } });
        } else {
          widgets.push(converted);
        }
      }
    } catch (error) {
      migration.report.unsupported('widget', subject, `Conversion failed: ${(error as Error).message}`);
    }
  }
  return { widgets, basemaps };
}

/** Widgets used when migrating a bare web map (no Web AppBuilder app). */
export function defaultWidgets(): WidgetInstanceInput[] {
  return [
    { id: 'search', type: 'search', placement: { type: 'map-control', position: 'top-left', order: 0 } },
    { id: 'zoom', type: 'zoom', placement: { type: 'map-control', position: 'top-right', order: 0 } },
    { id: 'home', type: 'home', placement: { type: 'map-control', position: 'top-right', order: 1 } },
    {
      id: 'scale-bar',
      type: 'scale-bar',
      placement: { type: 'map-control', position: 'bottom-left', order: 0 },
    },
    { id: 'layer-list', type: 'layer-list', placement: { type: 'panel', order: 0, openOnStart: true } },
    { id: 'legend', type: 'legend', placement: { type: 'panel', order: 1 } },
    { id: 'basemap-gallery', type: 'basemap-gallery', placement: { type: 'panel', order: 2 } },
  ];
}
