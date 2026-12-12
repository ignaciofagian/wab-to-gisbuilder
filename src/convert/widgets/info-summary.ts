import type { BuiltinWidgetConfigInput } from '@ignaciofagian/gisbuilder-config';
import { asNumber, asRecord, asString, instance, panelPlacement, resolveLayerRef } from './helpers.ts';
import type { WidgetConverter, WidgetConverterContext } from './types.ts';

/*
 * WAB Info Summary: a list of layers with their feature counts, each
 * expandable into the list of its features. Its options map as follows:
 *
 * - `layerInfos[]` → `layers[]` (web map layer ids, or service URLs, including
 *   map image sub-layers); `label` → `title`; the fields of
 *   `symbolData.featureDisplayOptions` → the feature title (first field) and
 *   detail fields (the rest).
 * - `countEnabled` → `showCount`; `expandList` → `expanded`.
 * - `showAllFeatures`: WAB lists every feature of the layer when it is set and
 *   only those in the current map extent otherwise → `scope`.
 * - `refreshEnabled` + `refreshInterval` (minutes) → `refreshInterval` (seconds).
 *
 * Clustering, grouping, custom symbols and panel icons have no counterpart and
 * are reported.
 */

type InfoSummaryConfig = BuiltinWidgetConfigInput<'info-summary'>;
type SummaryLayer = InfoSummaryConfig['layers'][number];

/** Display fields of a WAB layer info: names of `featureDisplayOptions.fields`, in order. */
function displayFields(info: Record<string, unknown>): string[] {
  const options = asRecord(asRecord(info.symbolData).featureDisplayOptions);
  const fields = Array.isArray(options.fields) ? options.fields.map(asRecord) : [];
  return fields.flatMap((field) => asString(field.name) ?? []);
}

/**
 * The migrated layer of a WAB layer info. A `<id>_<n>` id resolves to
 * sub-layer `n` of a map image layer only; for other layers the URL decides.
 */
function resolveTarget(
  info: Record<string, unknown>,
  context: WidgetConverterContext,
): { layerId: string; sublayer?: number } | undefined {
  const url = asString(info.url);
  const byId = resolveLayerRef(asString(info.id), url, context);
  if (byId?.sublayer === undefined) return byId;
  const layer = context.layers.find((candidate) => candidate.id === byId.layerId);
  return layer?.source.type === 'arcgis-map-image' ? byId : resolveLayerRef(undefined, url, context);
}

function convertLayer(
  info: Record<string, unknown>,
  context: WidgetConverterContext,
  subject: string,
): SummaryLayer | undefined {
  const label = asString(info.label);
  const target = resolveTarget(info, context);
  if (!target) {
    context.migration.report.warn(
      'widget',
      subject,
      `Layer "${label ?? asString(info.id) ?? 'unnamed'}" is not in the migrated map and was left out.`,
    );
    return undefined;
  }
  const [titleField, ...detailFields] = displayFields(info);
  return {
    layerId: target.layerId,
    ...(target.sublayer !== undefined ? { sublayer: target.sublayer } : {}),
    ...(label ? { title: label.trim() } : {}),
    ...(titleField ? { featureTitle: `{${titleField}}` } : {}),
    ...(detailFields.length > 0 ? { fields: detailFields } : {}),
  };
}

/** WAB options without a counterpart that this widget's config uses. */
function droppedOptions(config: Record<string, unknown>, infos: Record<string, unknown>[]): string[] {
  const symbols = infos.map((info) => asRecord(info.symbolData));
  const dropped: string[] = [];
  if (config.displayClusterLayer === true || symbols.some((symbol) => symbol.clusteringEnabled === true))
    dropped.push('point clustering');
  if (symbols.some((symbol) => asRecord(symbol.featureDisplayOptions).groupEnabled === true))
    dropped.push('grouping features by field');
  if (symbols.some((symbol) => symbol.symbolType !== undefined && symbol.symbolType !== 'LayerSymbol'))
    dropped.push('custom layer symbols and icons (the layer legend symbol is shown)');
  if (asString(config.mainPanelIcon) || asString(config.mainPanelText) || config.displayPanelIcon === true)
    dropped.push('the map panel icon and text');
  return dropped;
}

/** Refresh period in seconds, from WAB's minutes; undefined when refreshing is off. */
function refreshSeconds(config: Record<string, unknown>): number | undefined {
  if (config.refreshEnabled !== true) return undefined;
  const raw = config.refreshInterval;
  const minutes = asNumber(raw) ?? (typeof raw === 'string' ? Number.parseFloat(raw) : Number.NaN);
  return Number.isFinite(minutes) && minutes > 0 ? Math.max(5, Math.round(minutes * 60)) : undefined;
}

export const infoSummaryConverter: WidgetConverter = (widget, context) => {
  const subject = widget.label ?? 'Info Summary';
  const { config } = context;
  const infos = Array.isArray(config.layerInfos) ? config.layerInfos.map(asRecord) : [];
  const layers = infos.flatMap((info) => convertLayer(info, context, subject) ?? []);
  if (layers.length === 0) {
    context.migration.report.warn(
      'widget',
      subject,
      'None of the summarized layers is in the migrated map; the widget was not migrated.',
    );
    return [];
  }

  const dropped = droppedOptions(config, infos);
  if (dropped.length > 0) {
    context.migration.report.info('widget', subject, `Not available: ${dropped.join('; ')}.`);
  }

  const refreshInterval = refreshSeconds(config);
  return [
    instance('info-summary', widget, context, panelPlacement(widget), {
      layers,
      scope: config.showAllFeatures === true ? 'all' : 'extent',
      ...(config.countEnabled === false ? { showCount: false } : {}),
      ...(config.expandList === true ? { expanded: true } : {}),
      ...(refreshInterval ? { refreshInterval } : {}),
    }),
  ];
};
