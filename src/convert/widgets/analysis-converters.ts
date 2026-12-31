import type { WidgetInstanceInput } from '@ignaciofagian/gisbuilder-config';
import type { WabWidget } from '../../arcgis/types.ts';
import { asNumber, asRecord, asString, instance, panelPlacement, resolveLayerRef } from './helpers.ts';
import { convertJimuFilter } from './jimu-filter.ts';
import type { WidgetConverter, WidgetConverterContext } from './types.ts';

/*
 * Converters for the WAB Query, Filter, Select, Draw, Overview Map and Swipe widgets.
 */

const IMPERIAL_UNITS = /Miles|Feet|Yards|Acres/i;
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function subjectOf(widget: WabWidget, fallback: string): string {
  return widget.label ?? fallback;
}

/** Field names of a `{FIELD}` popup title, kept as a result title template. */
function resultTitle(title: string | undefined): string | undefined {
  return title && /\{[^}]+\}/.test(title) ? title : undefined;
}

/** WAB Query: each query becomes a where template on the migrated layer. */
const queryConverter: WidgetConverter = (widget, context) => {
  const subject = subjectOf(widget, 'Query');
  const queries = (Array.isArray(context.config.queries) ? context.config.queries : [])
    .map(asRecord)
    .flatMap((query, index) => {
      const title = asString(query.name) ?? `Query ${index + 1}`;
      const target = resolveLayerRef(asString(query.webMapLayerId), asString(query.url), context);
      if (!target) {
        context.migration.report.warn(
          'widget',
          `${subject} › ${title}`,
          'The query layer is not in the migrated map; the query was dropped.',
        );
        return [];
      }
      const filter = convertJimuFilter(query.filter);
      if (filter.warning) context.migration.report.warn('widget', `${subject} › ${title}`, filter.warning);

      const spatial = asRecord(query.spatialFilter);
      const spatialFilters = [
        ...('currentMapExtent' in spatial ? ['extent' as const] : []),
        ...(asRecord(spatial.drawing).enable !== false && 'drawing' in spatial ? ['shape' as const] : []),
      ];
      if ('useFeatures' in spatial || 'useGeometryService' in spatial) {
        context.migration.report.info(
          'widget',
          `${subject} › ${title}`,
          'Spatial filters based on other features are not available; extent and drawn shapes are.',
        );
      }
      const popup = asRecord(query.popupInfo ?? query.popup);
      const fieldInfos = Array.isArray(popup.fieldInfos) ? popup.fieldInfos.map(asRecord) : [];
      const resultFields = fieldInfos
        .filter((info) => info.visible !== false)
        .flatMap((info) => asString(info.fieldName) ?? asString(info.name) ?? []);
      const titleTemplate = resultTitle(asString(popup.title));
      const maxResults = asNumber(query.maxRecordCount);
      return [
        {
          id: context.migration.uniqueId(title, 'query'),
          title,
          layerId: target.layerId,
          ...(target.sublayer !== undefined ? { sublayer: target.sublayer } : {}),
          where: filter.where,
          parameters: filter.parameters,
          spatialFilters,
          ...(titleTemplate ? { resultTitle: titleTemplate } : {}),
          resultFields,
          ...(maxResults && maxResults > 0 ? { maxResults: Math.floor(maxResults) } : {}),
        },
      ];
    });
  if (queries.length === 0) {
    context.migration.report.unsupported('widget', subject, 'None of its queries target a migrated layer.');
    return [];
  }
  const first = asRecord((context.config.queries as unknown[] | undefined)?.[0]);
  return [
    instance('query', widget, context, panelPlacement(widget), {
      queries: queries as never,
      ...(typeof first.keepResultsOnMapAfterCloseWidget === 'boolean'
        ? { keepResultsOnClose: first.keepResultsOnMapAfterCloseWidget }
        : {}),
      ...(typeof first.enableExport === 'boolean' ? { exportCsv: first.enableExport } : {}),
    }),
  ];
};

/** WAB Filter (and Group Filter style lists): each filter becomes a toggleable where template. */
const filterConverter: WidgetConverter = (widget, context) => {
  const subject = subjectOf(widget, 'Filter');
  const filters = (Array.isArray(context.config.filters) ? context.config.filters : [])
    .map(asRecord)
    .flatMap((item, index) => {
      const title = asString(item.name) ?? `Filter ${index + 1}`;
      const target = resolveLayerRef(asString(item.layerId), asString(item.url), context);
      if (!target) {
        context.migration.report.warn(
          'widget',
          `${subject} › ${title}`,
          'The filter layer is not in the migrated map; the filter was dropped.',
        );
        return [];
      }
      const filter = convertJimuFilter(item.filter);
      if (filter.warning) context.migration.report.warn('widget', `${subject} › ${title}`, filter.warning);
      return [
        {
          id: context.migration.uniqueId(title, 'filter'),
          title,
          layerId: target.layerId,
          ...(target.sublayer !== undefined ? { sublayer: target.sublayer } : {}),
          where: filter.where,
          parameters: filter.parameters,
          activeOnStart: item.autoApplyWhenWidgetOpen === true,
        },
      ];
    });
  if (filters.length === 0) {
    context.migration.report.unsupported('widget', subject, 'None of its filters target a migrated layer.');
    return [];
  }
  return [instance('filter', widget, context, panelPlacement(widget), { filters: filters as never })];
};

/** The viewer offers every layer when none is listed, so losing the whole list is reported. */
function reportLostLayers(
  configured: readonly unknown[],
  layerIds: readonly string[],
  subject: string,
  context: WidgetConverterContext,
): void {
  if (configured.length === 0 || layerIds.length > 0) return;
  context.migration.report.warn(
    'widget',
    subject,
    'None of its layers is in the migrated map; it offers every layer instead.',
  );
}

function mapLayerIds(ids: readonly unknown[], context: WidgetConverterContext): string[] {
  return [
    ...new Set(
      ids.flatMap(
        (id) => resolveLayerRef(asString(id) ?? asString(asRecord(id).id), undefined, context)?.layerId ?? [],
      ),
    ),
  ];
}

/** WAB Select: selection color and selectable layers. */
const selectConverter: WidgetConverter = (widget, context) => {
  const color = asString(context.config.selectionColor);
  const layers = Array.isArray(context.config.layers) ? context.config.layers : [];
  const layerIds = mapLayerIds(layers, context);
  reportLostLayers(layers, layerIds, subjectOf(widget, 'Select'), context);
  const defaultLayerIds = mapLayerIds(
    layers.filter((layer) => asRecord(layer).selectable !== false),
    context,
  );
  return [
    instance('select', widget, context, panelPlacement(widget), {
      ...(color && HEX_COLOR.test(color) ? { highlightColor: color } : {}),
      ...(layerIds.length > 0 ? { layerIds, defaultLayerIds } : {}),
    }),
  ];
};

/** WAB Draw: measurement units decide whether measurements show and in which system. */
const drawConverter: WidgetConverter = (widget, context) => {
  const distanceUnits = Array.isArray(context.config.distanceUnits)
    ? context.config.distanceUnits.map(asRecord)
    : [];
  const unit = asString(distanceUnits[0]?.unit) ?? asString(context.config.defaultLengthUnit);
  if (context.config.isOperationalLayer === true) {
    context.migration.report.info(
      'widget',
      subjectOf(widget, 'Draw'),
      'Drawings are not listed as an operational layer; they can be exported as GeoJSON.',
    );
  }
  return [
    instance('draw', widget, context, panelPlacement(widget), {
      ...(unit
        ? { showMeasurements: true, defaultUnitSystem: IMPERIAL_UNITS.test(unit) ? 'imperial' : 'metric' }
        : {}),
    }),
  ];
};

function clamp(value: number | undefined, min: number, max: number): number | undefined {
  return value === undefined ? undefined : Math.round(Math.min(max, Math.max(min, value)));
}

/** WAB Overview Map: always a map control; size and initial state are kept. */
const overviewMapConverter: WidgetConverter = (widget, context) => {
  const overview = asRecord(context.config.overviewMap);
  const width = clamp(asNumber(overview.width) ?? asNumber(context.config.minWidth), 80, 480);
  const height = clamp(asNumber(overview.height) ?? asNumber(context.config.minHeight), 60, 480);
  return [
    instance(
      'overview-map',
      widget,
      context,
      { type: 'map-control', position: context.location === 'on-screen' ? context.corner : 'bottom-right' },
      {
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
        ...(typeof overview.visible === 'boolean' ? { expandedOnStart: overview.visible } : {}),
      },
    ),
  ];
};

/** WAB Swipe: orientation and swiped layers. The "scope" (spyglass) style becomes a vertical swipe. */
const swipeConverter: WidgetConverter = (widget, context) => {
  const style = asString(context.config.style) ?? 'vertical';
  if (style === 'scope') {
    context.migration.report.warn(
      'widget',
      subjectOf(widget, 'Swipe'),
      'The spyglass ("scope") style is not available; a vertical swipe is used.',
    );
  }
  const configured = [
    ...(Array.isArray(context.config.layers) ? context.config.layers : []),
    ...(asString(context.config.layer) ? [context.config.layer] : []),
  ];
  const defaults = Array.isArray(context.config.defaultLayers)
    ? context.config.defaultLayers
    : asString(context.config.layer)
      ? [context.config.layer]
      : [];
  const layerIds = mapLayerIds(configured, context);
  const defaultLayerIds = mapLayerIds(defaults, context);
  reportLostLayers(
    [...configured, ...defaults],
    [...layerIds, ...defaultLayerIds],
    subjectOf(widget, 'Swipe'),
    context,
  );
  const result: WidgetInstanceInput[] = [
    instance('swipe', widget, context, panelPlacement(widget), {
      orientation: style === 'horizontal' ? 'horizontal' : 'vertical',
      ...(layerIds.length > 0 ? { layerIds: [...new Set([...layerIds, ...defaultLayerIds])] } : {}),
      ...(defaultLayerIds.length > 0 ? { defaultLayerIds } : {}),
      ...(context.config.invertPlacement === true ? { revealSide: 'end' as const } : {}),
    }),
  ];
  return result;
};

export const analysisConverters: Record<string, WidgetConverter> = {
  Query: queryConverter,
  Filter: filterConverter,
  Select: selectConverter,
  Draw: drawConverter,
  OverviewMap: overviewMapConverter,
  Swipe: swipeConverter,
};
