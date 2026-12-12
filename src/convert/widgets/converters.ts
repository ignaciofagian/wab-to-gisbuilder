import type { SearchSourceInput, WidgetInstanceInput } from '@ignaciofagian/gisbuilder-config';
import type { Extent, OperationalLayer, WabWidget } from '../../arcgis/types.ts';
import { convertBaseLayerSource } from '../basemaps.ts';
import { scaleToZoom } from '../geometry.ts';
import { analysisConverters } from './analysis-converters.ts';
import {
  asNumber,
  asRecord,
  asString,
  defaultPlacement,
  instance,
  panelPlacement,
  type PlacementInput,
} from './helpers.ts';
import type { WidgetConverter, WidgetConverterContext } from './types.ts';

const zoomConverter: WidgetConverter = (widget, context) => [
  instance('zoom', widget, context, defaultPlacement(widget, context), {}),
];

const homeConverter: WidgetConverter = (widget, context) => [
  instance('home', widget, context, defaultPlacement(widget, context), {}),
];

const locateConverter: WidgetConverter = (widget, context) => {
  const scale = asNumber(asRecord(context.config.locateButton).scale);
  return [
    instance(
      'locate',
      widget,
      context,
      defaultPlacement(widget, context),
      scale ? { zoom: Math.round(scaleToZoom(scale)) } : {},
    ),
  ];
};

const scaleBarConverter: WidgetConverter = (widget, context) => {
  const unit = asString(asRecord(context.config.scalebar).scalebarUnit);
  if (unit === 'dual')
    context.migration.report.info('widget', widget.label ?? 'Scalebar', 'Dual units are shown as metric.');
  return [
    instance('scale-bar', widget, context, defaultPlacement(widget, context), {
      unit: unit === 'english' ? 'imperial' : 'metric',
    }),
  ];
};

const coordinatesConverter: WidgetConverter = (widget, context) => [
  instance('coordinates', widget, context, defaultPlacement(widget, context), {}),
];

const legendConverter: WidgetConverter = (widget, context) => [
  instance('legend', widget, context, panelPlacement(widget), {}),
];

const layerListConverter: WidgetConverter = (widget, context) => [
  instance('layer-list', widget, context, panelPlacement(widget), { showOpacity: true, showLegend: true }),
];

const aboutConverter: WidgetConverter = (widget, context) => {
  const content = asString(asRecord(context.config.about).aboutContent) ?? '';
  return [instance('about', widget, context, panelPlacement(widget), { content })];
};

const splashConverter: WidgetConverter = (widget, context) => {
  const splash = asRecord(context.config.splash);
  const requireConfirm = splash.requireConfirm === true;
  const confirmText = asString(asRecord(splash.confirm).text);
  return [
    instance(
      'splash',
      widget,
      context,
      { type: 'overlay' },
      {
        content: asString(splash.splashContent) ?? '',
        ...(requireConfirm ? { confirmationText: confirmText ?? 'I agree to the terms above.' } : {}),
        showOnce: splash.showOption === true,
      },
    ),
  ];
};

async function extentToBookmarkBounds(extent: Extent | undefined, context: WidgetConverterContext) {
  return extent ? context.migration.projector.extentToBounds(extent, context.webMap.spatialReference) : null;
}

const bookmarksConverter: WidgetConverter = async (widget, context) => {
  const subject = widget.label ?? 'Bookmarks';
  const entries: Array<{ name?: string; extent?: Extent; thumbnail?: string }> = [];
  const configured = context.config.bookmarks2D ?? context.config.bookmarks;
  if (Array.isArray(configured)) {
    for (const raw of configured) {
      const bookmark = asRecord(raw);
      entries.push({
        name: asString(bookmark.name),
        extent: bookmark.extent as Extent | undefined,
        thumbnail: asString(bookmark.thumbnail),
      });
    }
  }
  for (const bookmark of context.webMap.bookmarks ?? []) {
    entries.push({ name: bookmark.name, extent: bookmark.extent ?? bookmark.viewpoint?.targetGeometry });
  }

  const bookmarks = [];
  const seen = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    const bounds = await extentToBookmarkBounds(entry.extent, context);
    const title = entry.name ?? `Bookmark ${index + 1}`;
    if (!bounds) {
      context.migration.report.warn(
        'widget',
        subject,
        `Bookmark "${title}" has an unsupported extent and was skipped.`,
      );
      continue;
    }
    const key = `${title}:${bounds.join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const thumbnail = entry.thumbnail ? context.resolveUrl(entry.thumbnail) : undefined;
    bookmarks.push({
      id: `bookmark-${bookmarks.length + 1}`,
      title,
      bounds,
      ...(thumbnail ? { thumbnail } : {}),
    });
  }
  return [instance('bookmarks', widget, context, panelPlacement(widget), { bookmarks })];
};

const basemapGalleryConverter: WidgetConverter = async (widget, context) => {
  const gallery = asRecord(context.config.basemapGallery);
  const basemaps = Array.isArray(gallery.basemaps) ? gallery.basemaps : [];
  for (const raw of basemaps) {
    const basemap = asRecord(raw);
    const title = asString(basemap.title) ?? 'Basemap';
    const layers = Array.isArray(basemap.layers) ? (basemap.layers as OperationalLayer[]) : [];
    const first = layers[0];
    if (!first) continue;
    const source = await convertBaseLayerSource(
      {
        layerType: first.layerType ?? (first.url ? 'ArcGISTiledMapServiceLayer' : undefined),
        ...first,
        title,
      },
      context.migration,
    );
    if (!source) continue;
    const thumbnail = asString(basemap.thumbnailUrl);
    const resolvedThumbnail = thumbnail ? context.resolveUrl(thumbnail) : undefined;
    context.addBasemap({
      id: context.migration.uniqueId(`basemap-${title}`),
      title,
      source,
      ...(resolvedThumbnail ? { thumbnail: resolvedThumbnail } : {}),
    });
  }
  return [instance('basemap-gallery', widget, context, panelPlacement(widget), {})];
};

const searchConverter: WidgetConverter = (widget, context) => {
  const subject = widget.label ?? 'Search';
  const rawSources = Array.isArray(context.config.sources) ? context.config.sources : [];
  const sources: SearchSourceInput[] = [];
  let resultZoom: number | undefined;

  for (const raw of rawSources) {
    const source = asRecord(raw);
    const title = asString(source.name) ?? asString(source.placeholder);
    const maxResults = asNumber(source.maxResults);
    const zoomScale = asNumber(source.zoomScale);
    if (zoomScale && resultZoom === undefined) resultZoom = Math.round(scaleToZoom(zoomScale));

    const url = asString(source.url);
    const isLocator = source.type === 'locator' || (url !== undefined && /GeocodeServer\/?$/i.test(url));
    if (isLocator && url) {
      sources.push({
        type: 'arcgis-geocoder',
        url,
        ...(title ? { title } : {}),
        ...(maxResults ? { maxResults } : {}),
        ...(asString(source.countryCode) ? { countryCode: asString(source.countryCode) } : {}),
      });
      continue;
    }

    const layerId = findLayer(source, context);
    const searchFields = Array.isArray(source.searchFields)
      ? source.searchFields.filter((field): field is string => typeof field === 'string')
      : [];
    const displayField = asString(source.displayField) ?? searchFields[0];
    if (layerId && searchFields.length > 0 && displayField) {
      sources.push({
        type: 'layer',
        title: title ?? 'Layer',
        layerId,
        searchFields,
        displayField,
        exactMatch: source.exactMatch === true,
        ...(maxResults ? { maxResults } : {}),
      });
    } else {
      context.migration.report.warn(
        'widget',
        subject,
        `Search source "${title ?? 'unnamed'}" could not be matched to a migrated layer and was skipped.`,
      );
    }
  }

  if (sources.length === 0) sources.push({ type: 'arcgis-geocoder' });
  const placeholder = asString(context.config.allPlaceholder);
  return [
    instance('search', widget, context, defaultPlacement(widget, context), {
      sources,
      ...(placeholder ? { placeholder } : {}),
      ...(resultZoom !== undefined ? { resultZoom } : {}),
    }),
  ];
};

/** Matches a WAB layer search source with a converted `arcgis-feature` layer. */
function findLayer(source: Record<string, unknown>, context: WidgetConverterContext): string | undefined {
  const webMapLayerId = asString(source.layerId);
  const mapped = webMapLayerId ? context.layerIdMap.get(webMapLayerId) : undefined;
  const candidates = context.layers.filter((layer) => layer.source.type === 'arcgis-feature');
  if (mapped && candidates.some((layer) => layer.id === mapped)) return mapped;
  const url = asString(source.url)?.replace(/\/+$/, '').toLowerCase();
  return candidates.find(
    (layer) => layer.source.type === 'arcgis-feature' && layer.source.url.toLowerCase() === url,
  )?.id;
}

/**
 * Widgets whose viewer counterparts are generic: they get default configs
 * because their WAB configuration is server-specific (print services, etc.).
 */
function genericConverter(
  type: string,
  placement: (widget: WabWidget, context: WidgetConverterContext) => PlacementInput,
  note?: string,
): WidgetConverter {
  return (widget, context) => {
    if (note) context.migration.report.info('widget', widget.label ?? type, note);
    return [
      {
        id: context.migration.uniqueId(widget.label ?? type, type),
        type,
        ...(widget.label ? { title: widget.label } : {}),
        placement: placement(widget, context),
        config: {},
      },
    ];
  };
}

/**
 * WAB Edit widget: `editor.layerInfos` reference web map layers by id. An empty
 * list means "every editable layer", which the viewer resolves at runtime.
 */
const editConverter: WidgetConverter = (widget, context) => {
  const subject = widget.label ?? 'Edit';
  const editor = asRecord(context.config.editor);
  const layerInfos = Array.isArray(editor.layerInfos) ? editor.layerInfos.map(asRecord) : [];
  const layers = [];
  for (const info of layerInfos) {
    const webMapLayerId = asString(asRecord(info.featureLayer).id);
    const layerId = webMapLayerId ? context.layerIdMap.get(webMapLayerId) : undefined;
    const layer = context.layers.find((candidate) => candidate.id === layerId);
    if (!layerId || !layer || (layer.source.type !== 'arcgis-feature' && layer.source.type !== 'geojson')) {
      context.migration.report.warn(
        'widget',
        subject,
        `Editable layer "${webMapLayerId ?? 'unknown'}" was not migrated as a feature layer and was skipped.`,
      );
      continue;
    }
    const fieldInfos = Array.isArray(info.fieldInfos) ? info.fieldInfos.map(asRecord) : [];
    const fields = fieldInfos
      .filter((field) => field.visible !== false && field.isEditable !== false)
      .flatMap((field) => (asString(field.fieldName) ? [asString(field.fieldName)!] : []));
    const updateOnly = info.allowUpdateOnly === true;
    layers.push({
      layerId,
      allowCreate: !updateOnly,
      allowUpdate: true,
      allowDelete: !updateOnly && info.allowDelete !== false,
      ...(fields.length > 0 ? { fields } : {}),
    });
    if (info.disableGeometryUpdate === true) {
      context.migration.report.info(
        'widget',
        subject,
        `Geometry locking for "${layer.title}" is not supported; geometries stay editable.`,
      );
    }
  }
  return [
    {
      id: context.migration.uniqueId(widget.label ?? 'edit', 'edit'),
      type: 'edit',
      ...(widget.label ? { title: widget.label } : {}),
      placement: panelPlacement(widget),
      config: {
        ...(layers.length > 0 ? { layers } : {}),
        ...(typeof editor.toolbarVisible === 'boolean' ? { toolbarVisible: editor.toolbarVisible } : {}),
        ...(typeof editor.snappingOn === 'boolean' ? { snapping: editor.snappingOn } : {}),
      },
    },
  ];
};

function widgetInstance(
  type: string,
  widget: WabWidget,
  context: WidgetConverterContext,
  placement: PlacementInput,
  config: Record<string, unknown>,
): WidgetInstanceInput {
  return {
    id: context.migration.uniqueId(widget.label ?? type, type),
    type,
    ...(widget.label ? { title: widget.label } : {}),
    placement,
    config,
  };
}

const IMPERIAL_UNITS = /Miles|Feet|Yards|Acres|NauticalMiles/;

/** WAB Measurement: default units decide the unit system. */
const measureConverter: WidgetConverter = (widget, context) => {
  const measurement = asRecord(context.config.measurement);
  const unit = asString(measurement.defaultLengthUnit) ?? asString(measurement.defaultAreaUnit);
  return [
    widgetInstance(
      'measure',
      widget,
      context,
      panelPlacement(widget),
      unit ? { defaultUnitSystem: IMPERIAL_UNITS.test(unit) ? 'imperial' : 'metric' } : {},
    ),
  ];
};

/** WAB Print: the server print service is replaced by in-browser printing; defaults are kept. */
const printConverter: WidgetConverter = (widget, context) => {
  context.migration.report.info(
    'widget',
    widget.label ?? 'Print',
    'Printing is done in the browser; the WAB print service and layout templates are not used.',
  );
  const title = asString(context.config.defaultTitle);
  const layout = asString(context.config.defaultLayout)?.toLowerCase() ?? '';
  const format = asString(context.config.defaultFormat)?.toLowerCase() ?? '';
  const paper = layout.includes('a3')
    ? 'a3'
    : layout.includes('letter')
      ? 'letter'
      : layout.includes('a4')
        ? 'a4'
        : undefined;
  return [
    widgetInstance('print', widget, context, panelPlacement(widget), {
      ...(title ? { defaultTitle: title } : {}),
      ...(paper ? { defaultPaperSize: paper } : {}),
      ...(layout.includes('portrait')
        ? { defaultOrientation: 'portrait' }
        : layout.includes('landscape')
          ? { defaultOrientation: 'landscape' }
          : {}),
      ...(format.startsWith('pdf')
        ? { defaultFormat: 'pdf' }
        : format.startsWith('png')
          ? { defaultFormat: 'png' }
          : {}),
    }),
  ];
};

/** WAB Attribute Table: `layerInfos[].id` are web map layer ids; hidden ones are left out. */
const attributeTableConverter: WidgetConverter = (widget, context) => {
  const layerInfos = Array.isArray(context.config.layerInfos) ? context.config.layerInfos.map(asRecord) : [];
  const layerIds = layerInfos
    .filter((info) => info.show !== false)
    .flatMap((info) => {
      const id = asString(info.id);
      const mapped = id ? context.layerIdMap.get(id) : undefined;
      return mapped ? [mapped] : [];
    });
  const filterByExtent = context.config.filterByMapExtent;
  return [
    widgetInstance(
      'attribute-table',
      widget,
      context,
      { type: 'dock', ...(widget.openAtStart ? { openOnStart: true } : {}) },
      {
        ...(layerIds.length > 0 ? { layerIds: [...new Set(layerIds)] } : {}),
        ...(typeof filterByExtent === 'boolean' ? { filterByExtent } : {}),
      },
    ),
  ];
};

/** WAB widget name → converter. Add entries to support more widgets. */
export const widgetConverters: Record<string, WidgetConverter> = {
  ZoomSlider: zoomConverter,
  HomeButton: homeConverter,
  MyLocation: locateConverter,
  Scalebar: scaleBarConverter,
  Coordinate: coordinatesConverter,
  Search: searchConverter,
  Splash: splashConverter,
  Legend: legendConverter,
  LayerList: layerListConverter,
  BasemapGallery: basemapGalleryConverter,
  Bookmark: bookmarksConverter,
  About: aboutConverter,
  AddData: genericConverter('add-data', panelPlacement),
  Edit: editConverter,
  SmartEditor: editConverter,
  Measurement: measureConverter,
  Print: printConverter,
  AttributeTable: attributeTableConverter,
  ...analysisConverters,
};

/** Theme-internal widgets that have no counterpart because the layout theme provides them. */
export const THEME_WIDGETS = new Set([
  'HeaderController',
  'AnchorBarController',
  'BoxController',
  'DartController',
  'TabTheme',
  'SidebarController',
  'Header',
]);
