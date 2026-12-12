import type {
  BuiltinWidgetConfigInput,
  DistanceInput,
  DistanceUnit,
  NearMeLayer,
  SearchSourceInput,
} from '@ignaciofagian/gisbuilder-config';
import { htmlToPlainText } from '../text.ts';
import { asNumber, asRecord, asString, instance, panelPlacement, resolveLayerRef } from './helpers.ts';
import { convertSource } from './search.ts';
import type { WidgetConverter, WidgetConverterContext } from './types.ts';

type NearMeConfigInput = BuiltinWidgetConfigInput<'near-me'>;

const UNITS: Record<string, DistanceUnit> = {
  meters: 'meters',
  kilometers: 'kilometers',
  feet: 'feet',
  miles: 'miles',
};

const INPUTS: Record<string, DistanceInput> = {
  slider: 'slider',
  textbox: 'number',
  sliderAndTextbox: 'slider-and-number',
};

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * WAB's Near Me widget: the features of `searchLayers` within a buffer of a
 * searched address, the user's position or a point clicked on the map, by
 * layer and by distance. Distances, units, inputs, result limits, the
 * no-results message and the search sources carry over; WAB's own routing
 * becomes a link to OpenStreetMap directions.
 */
export const nearMeConverter: WidgetConverter = (widget, context) => {
  const subject = widget.label ?? 'Near Me';
  const config = context.config;
  const report = context.migration.report;

  const layers = convertLayers(config.searchLayers, context, subject);
  if (layers.length === 0) {
    report.warn(
      'widget',
      subject,
      'None of the search layers is in the migrated map; the widget was dropped.',
    );
    return [];
  }

  const unit = UNITS[asString(asRecord(config.bufferDistanceUnit).value) ?? ''] ?? 'miles';
  const defaultDistance = positive(config.defaultBufferDistance);
  const maxDistance = Math.max(positive(config.maxBufferDistance) ?? 0, defaultDistance ?? 0) || undefined;
  // WAB versions before the input option only had a slider.
  const distanceInput = INPUTS[asString(config.bufferInputOption) ?? ''] ?? 'slider';
  const maxResults = positive(config.maxResultCount);
  const description = plainText(config.editorDescription);
  const noResultsMessage = plainText(config.noFeatureFoundMessage);
  const highlightColor = asString(config.highlightColor);

  const result: NearMeConfigInput = {
    layers,
    unit,
    ...(defaultDistance ? { defaultDistance } : {}),
    ...(maxDistance ? { maxDistance } : {}),
    distanceInput,
    ...(config.enableProximitySearch === false ? { proximitySearch: false } : {}),
    showBuffer: asRecord(config.bufferInfo).isVisible === true,
    ...(maxResults ? { maxResults: Math.round(maxResults) } : {}),
    sources: convertSources(config.searchSourceSettings, context, subject),
    locate: config.showCurrentLocationTool === true,
    mapClick: config.showLocationTool !== false,
    ...(config.showFeaturesCount === false ? { showCounts: false } : {}),
    ...(config.showAllLayers === true ? { showEmptyLayers: true } : {}),
    ...(description ? { description } : {}),
    ...(noResultsMessage ? { noResultsMessage } : {}),
    ...(config.enableDirection === true ? { directions: true } : {}),
    ...(config.showSelectionColor !== false && highlightColor && HEX_COLOR.test(highlightColor)
      ? { highlightColor }
      : {}),
  };
  reportDropped(config, context, subject);
  return [instance('near-me', widget, context, panelPlacement(widget), result)];
};

function positive(value: unknown): number | undefined {
  const number = asNumber(value);
  return number !== undefined && number > 0 ? number : undefined;
}

function plainText(value: unknown): string | undefined {
  const html = asString(value);
  const text = html ? htmlToPlainText(html).trim() : '';
  return text || undefined;
}

/** A popup title of `{FIELD}` placeholders (no Arcade expressions), kept as the result title. */
function resultTitle(popupInfo: unknown): string | undefined {
  const title = plainText(asRecord(popupInfo).title);
  return title && /\{[^}]+\}/.test(title) && !/\{expression\//i.test(title) ? title : undefined;
}

function convertLayers(raw: unknown, context: WidgetConverterContext, subject: string): NearMeLayer[] {
  const layers: NearMeLayer[] = [];
  const seen = new Set<string>();
  for (const entry of (Array.isArray(raw) ? raw : []).map(asRecord)) {
    const title = asString(entry.title);
    const target = resolveLayerRef(asString(entry.id), asString(entry.url), context);
    if (!target) {
      context.migration.report.warn(
        'widget',
        subject,
        `The search layer "${title ?? asString(entry.url) ?? 'unknown'}" is not in the migrated map and was skipped.`,
      );
      continue;
    }
    const key = `${target.layerId}/${target.sublayer ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const migratedTitle = context.layers.find((layer) => layer.id === target.layerId)?.title;
    const template = resultTitle(entry.popupInfo);
    layers.push({
      ...target,
      ...(title && (title !== migratedTitle || target.sublayer !== undefined) ? { title } : {}),
      ...(template ? { resultTitle: template } : {}),
    });
  }
  return layers;
}

/** The locators and layers of the widget's own search box, as in the Search widget. */
function convertSources(raw: unknown, context: WidgetConverterContext, subject: string): SearchSourceInput[] {
  const settings = asRecord(raw);
  const sources = (Array.isArray(settings.sources) ? settings.sources : [])
    .map((source) => convertSource(asRecord(source), context, subject))
    .filter((source): source is SearchSourceInput => source !== undefined);
  if (sources.length > 0) return sources;
  context.migration.report.info(
    'widget',
    subject,
    'No search source could be migrated; addresses are searched with the Esri World Geocoder.',
  );
  return [{ type: 'arcgis-geocoder' }];
}

/** Settings with no counterpart, reported only when they are in use. */
function reportDropped(
  config: Record<string, unknown>,
  context: WidgetConverterContext,
  subject: string,
): void {
  const report = context.migration.report;
  const filters = asRecord(config.filterSettings).filters;
  if (Array.isArray(filters) && filters.length > 0)
    report.warn(
      'widget',
      subject,
      'The attribute filters of the results are not available; every feature is listed.',
    );
  if (Array.isArray(config.attributeSymbology) && config.attributeSymbology.length > 0)
    report.info(
      'widget',
      subject,
      'Results are highlighted with one color; symbols by attribute were dropped.',
    );
  if (config.enableDirection === true)
    report.info(
      'widget',
      subject,
      'Directions open OpenStreetMap instead of the ArcGIS routing service; distances are straight lines.',
    );
  if (config.showImageGallery === true)
    report.info('widget', subject, 'The image gallery of attachments is not shown in the results.');
  if (config.selectedSearchLayerOnly === true)
    report.info(
      'widget',
      subject,
      'Results are listed for every layer, not only the layer of the feature found by the search.',
    );
  if (config.intersectSearchedLocation === true)
    report.info(
      'widget',
      subject,
      'Features are found within the distance of the searched point, not of the searched feature’s shape.',
    );
}
