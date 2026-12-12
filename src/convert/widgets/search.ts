import type { SearchSourceInput } from '@ignaciofagian/gisbuilder-config';
import type { PortalGeocoder } from '../../arcgis/types.ts';
import { scaleToZoom } from '../geometry.ts';
import { asNumber, asRecord, asString, defaultPlacement, instance } from './helpers.ts';
import type { WidgetConverter, WidgetConverterContext } from './types.ts';

const WORLD_GEOCODER_URL = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';
const WORLD_GEOCODER = /\/\/geocode(-api)?\.arcgis\.com\/arcgis\/rest\/services\/World\/GeocodeServer\/?$/i;

/**
 * WAB's Search widget. Its `config.sources` lists locators (`type: locator`,
 * a GeocodeServer) and layers (`type: query`, a feature layer or map service
 * layer with `searchFields`). Each one becomes a source of the GisBuilder
 * Search widget with the same name, hint, result count, zoom and "search in
 * the current map extent" option. A layer source points to the migrated
 * layer when there is one, so the popup of the feature found is the layer's;
 * otherwise it keeps the service URL, so no source is lost.
 *
 * A Search widget never set up in the builder has no `sources`: WAB then
 * searches what the organization and the web map set up, and so does the
 * migrated widget (see `organizationSources`).
 */
export const searchConverter: WidgetConverter = async (widget, context) => {
  const subject = widget.label ?? 'Search';
  const rawSources = Array.isArray(context.config.sources) ? context.config.sources : [];
  const sources: SearchSourceInput[] = [];
  let placeholder = asString(context.config.allPlaceholder);

  if (rawSources.length === 0) {
    const defaults = await organizationSources(context, subject);
    sources.push(...defaults.sources);
    placeholder ??= defaults.placeholder;
  }
  for (const raw of rawSources) {
    const converted = convertSource(asRecord(raw), context, subject);
    if (converted) sources.push(converted);
  }

  if (sources.length === 0) {
    context.migration.report.warn(
      'widget',
      subject,
      'No search source could be migrated; it searches addresses with the Esri World Geocoder instead.',
    );
    sources.push({ type: 'arcgis-geocoder' });
  }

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

/**
 * WAB's legacy Geocoder widget (WAB 1.0 and 1.1, before Search): the Esri
 * World Geocoder and the locators in `config.geocoder.geocoders`.
 */
export const geocoderConverter: WidgetConverter = (widget, context) => {
  const subject = widget.label ?? 'Geocoder';
  const geocoder = asRecord(context.config.geocoder);
  const sources: SearchSourceInput[] = [];
  if (geocoder.arcgisGeocoder !== false) {
    const worldPlaceholder = asString(asRecord(geocoder.arcgisGeocoder).placeholder);
    sources.push({ type: 'arcgis-geocoder', ...(worldPlaceholder ? { placeholder: worldPlaceholder } : {}) });
  }
  for (const raw of Array.isArray(geocoder.geocoders) ? geocoder.geocoders : []) {
    const locator = asRecord(raw);
    const url = asString(locator.url);
    if (!url) continue;
    const title = asString(locator.name);
    const locatorPlaceholder = asString(locator.placeholder);
    sources.push({
      type: 'arcgis-geocoder',
      url,
      ...(title ? { title } : {}),
      ...(locatorPlaceholder ? { placeholder: locatorPlaceholder } : {}),
    });
  }
  if (sources.length === 0) {
    context.migration.report.warn(
      'widget',
      subject,
      'The geocoder had no locator; it searches the Esri World Geocoder instead.',
    );
    sources.push({ type: 'arcgis-geocoder' });
  }
  const minChars = asNumber(geocoder.minCharacters);
  return [
    instance('search', widget, context, defaultPlacement(widget, context), {
      sources,
      ...(minChars && minChars > 0 ? { minChars: Math.round(minChars) } : {}),
    }),
  ];
};

/**
 * What WAB searches when the Search widget has no sources of its own: the
 * geocoders of the organization (`portals/self` → `helperServices.geocode`)
 * and the layers the web map lists in its search settings, unless the web
 * map turns place search off.
 */
async function organizationSources(
  context: WidgetConverterContext,
  subject: string,
): Promise<{ sources: SearchSourceInput[]; placeholder?: string }> {
  const settings = context.webMap.applicationProperties?.viewing?.search;
  const layerSearch = settings?.enabled === true;
  const sources: SearchSourceInput[] = [];

  if (!(layerSearch && settings?.disablePlaceFinder === true)) {
    for (const geocoder of await portalGeocoders(context, subject)) {
      const url = geocoder.url ?? WORLD_GEOCODER_URL;
      // The World Geocoder keeps the viewer's translated name ("Addresses").
      const own = WORLD_GEOCODER.test(url) ? {} : { url, ...(geocoder.name ? { title: geocoder.name } : {}) };
      sources.push({
        type: 'arcgis-geocoder',
        ...own,
        ...(geocoder.placeholder ? { placeholder: geocoder.placeholder } : {}),
      });
    }
  }

  if (layerSearch) {
    for (const entry of settings?.layers ?? []) {
      const field = entry.field?.name;
      const operational = context.webMap.operationalLayers?.find((layer) => layer.id === entry.id);
      if (!field || !operational?.url) {
        context.migration.report.warn(
          'widget',
          subject,
          `A search layer of the web map (${entry.id ?? 'unknown'}) was not found and was skipped.`,
        );
        continue;
      }
      const whole = entry.subLayer === undefined;
      const source = convertSource(
        {
          type: 'query',
          name: operational.title,
          url: whole ? operational.url : `${operational.url.replace(/\/+$/, '')}/${entry.subLayer}`,
          ...(whole ? { layerId: entry.id } : {}),
          searchFields: [field],
          exactMatch: entry.field?.exactMatch === true,
        },
        context,
        subject,
      );
      if (source) sources.push(source);
    }
  }
  return { sources, ...(layerSearch && settings?.hintText ? { placeholder: settings.hintText } : {}) };
}

/** The organization's place-finding geocoders, or the World Geocoder when they cannot be read. */
async function portalGeocoders(context: WidgetConverterContext, subject: string): Promise<PortalGeocoder[]> {
  const portal = context.portalUrl.replace(/\/+$/, '').replace(/\/sharing\/rest$/i, '');
  try {
    const self = await context.migration.client.getJson<{ helperServices?: { geocode?: PortalGeocoder[] } }>(
      `${portal}/sharing/rest/portals/self`,
      { f: 'json' },
    );
    const geocoders = (self.helperServices?.geocode ?? []).filter(
      (geocoder) => typeof geocoder.url === 'string' && geocoder.placefinding !== false,
    );
    if (geocoders.length > 0) return geocoders;
  } catch {
    context.migration.report.info(
      'widget',
      subject,
      "The organization's geocoders could not be read; the search uses the Esri World Geocoder.",
    );
  }
  return [{ url: WORLD_GEOCODER_URL }];
}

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

/** One WAB search source (a locator or a layer), as configured in the Search widget and in Near Me. */
export function convertSource(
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
