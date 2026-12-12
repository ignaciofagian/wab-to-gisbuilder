import type { SearchSourceInput } from '@ignaciofagian/gisbuilder-config';
import { scaleToZoom } from '../geometry.ts';
import { asNumber, asRecord, asString, defaultPlacement, instance } from './helpers.ts';
import type { WidgetConverter, WidgetConverterContext } from './types.ts';

/**
 * WAB's Search widget. Its `config.sources` lists locators (`type: locator`,
 * a GeocodeServer) and layers (`type: query`, a feature layer or map service
 * layer with `searchFields`). Each one becomes a source of the GisBuilder
 * Search widget with the same name, hint, result count, zoom and "search in
 * the current map extent" option. A layer source points to the migrated
 * layer when there is one, so the popup of the feature found is the layer's;
 * otherwise it keeps the service URL, so no source is lost.
 */
export const searchConverter: WidgetConverter = (widget, context) => {
  const subject = widget.label ?? 'Search';
  const rawSources = Array.isArray(context.config.sources) ? context.config.sources : [];
  const sources: SearchSourceInput[] = [];

  for (const raw of rawSources) {
    const source = asRecord(raw);
    const converted = convertSource(source, context, subject);
    if (converted) sources.push(converted);
  }

  if (sources.length === 0) {
    if (rawSources.length > 0)
      context.migration.report.warn(
        'widget',
        subject,
        'No search source could be migrated; it searches addresses with the Esri World Geocoder instead.',
      );
    sources.push({ type: 'arcgis-geocoder' });
  }

  const placeholder = asString(context.config.allPlaceholder);
  // WAB shows the pop-up of the feature found unless the option is turned off.
  const showPopup = context.config.showInfoWindowOnSelect !== false;
  return [
    instance('search', widget, context, defaultPlacement(widget, context), {
      sources,
      ...(placeholder ? { placeholder } : {}),
      ...(showPopup ? {} : { showPopup: false }),
    }),
  ];
};

/** Settings shared by every WAB source. */
function commonOptions(source: Record<string, unknown>): Partial<SearchSourceInput> {
  const maxResults = asNumber(source.maxResults) ?? asNumber(source.maxSuggestions);
  const zoomScale = asNumber(source.zoomScale);
  const placeholder = asString(source.placeholder);
  return {
    ...(maxResults && maxResults > 0 ? { maxResults: Math.round(maxResults) } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(source.searchInCurrentMapExtent === true ? { searchInMapExtent: true } : {}),
    ...(zoomScale && zoomScale > 0
      ? { zoom: Math.min(24, Math.max(0, Math.round(scaleToZoom(zoomScale)))) }
      : {}),
  };
}

function isLocator(source: Record<string, unknown>): boolean {
  const url = asString(source.url);
  return source.type === 'locator' || (url !== undefined && /\/GeocodeServer\/?$/i.test(url));
}

function convertSource(
  source: Record<string, unknown>,
  context: WidgetConverterContext,
  subject: string,
): SearchSourceInput | undefined {
  const title = asString(source.name);
  const url = asString(source.url);

  if (isLocator(source)) {
    if (!url) return undefined;
    if (source.enableLocalSearch === true)
      context.migration.report.info(
        'widget',
        subject,
        `Search source "${title ?? 'Locator'}": results near the map center are not preferred over others.`,
      );
    const countryCode = asString(source.countryCode);
    return {
      type: 'arcgis-geocoder',
      url,
      ...(title ? { title } : {}),
      ...(countryCode ? { countryCode } : {}),
      ...commonOptions(source),
    } as SearchSourceInput;
  }

  const searchFields = Array.isArray(source.searchFields)
    ? source.searchFields.filter((field): field is string => typeof field === 'string' && field !== '')
    : [];
  const displayField = asString(source.displayField);
  // A layer source without search fields searches its display field, as WAB does.
  if (searchFields.length === 0 && displayField) searchFields.push(displayField);
  if (searchFields.length === 0) {
    context.migration.report.warn(
      'widget',
      subject,
      `Search source "${title ?? 'unnamed'}" has no field to search in and was skipped.`,
    );
    return undefined;
  }

  const layerId = findLayer(source, context);
  if (!layerId && !url) {
    context.migration.report.warn(
      'widget',
      subject,
      `Search source "${title ?? 'unnamed'}" has no layer or URL and was skipped.`,
    );
    return undefined;
  }
  if (!layerId) {
    context.migration.report.info(
      'widget',
      subject,
      `Search source "${title ?? 'unnamed'}" searches its service directly, as its layer is not in the app; found features show all their fields.`,
    );
  }
  return {
    type: 'layer',
    title: title ?? 'Layer',
    ...(layerId ? { layerId } : { url }),
    searchFields,
    ...(displayField && displayField !== searchFields[0] ? { displayField } : {}),
    ...(source.exactMatch === true ? { exactMatch: true } : {}),
    ...commonOptions(source),
  } as SearchSourceInput;
}

/** Matches a WAB layer search source with a converted `arcgis-feature` layer, by id or by URL. */
function findLayer(source: Record<string, unknown>, context: WidgetConverterContext): string | undefined {
  const webMapLayerId = asString(source.layerId);
  const mapped = webMapLayerId ? context.layerIdMap.get(webMapLayerId) : undefined;
  const candidates = context.layers.filter((layer) => layer.source.type === 'arcgis-feature');
  if (mapped && candidates.some((layer) => layer.id === mapped)) return mapped;
  const url = asString(source.url)?.replace(/\/+$/, '').toLowerCase();
  if (!url) return undefined;
  return candidates.find(
    (layer) =>
      layer.source.type === 'arcgis-feature' && layer.source.url.replace(/\/+$/, '').toLowerCase() === url,
  )?.id;
}
