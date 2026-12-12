import type {
  BasemapInput,
  LayerInput,
  MapCorner,
  WidgetInstanceInput,
} from '@ignaciofagian/gisbuilder-config';
import type { WabWidget, WebMap } from '../../arcgis/types.ts';
import type { MigrationContext } from '../context.ts';

export interface WidgetConverterContext {
  migration: MigrationContext;
  webMap: WebMap;
  /** Converted operational layers, to remap layer references. */
  layers: readonly LayerInput[];
  /** Web map layer id → converted layer id. */
  layerIdMap: ReadonlyMap<string, string>;
  /** Where the WAB widget lived: on screen (over the map) or in the widget pool (panels). */
  location: 'on-screen' | 'pool';
  /** Corner derived from the on-screen widget position. */
  corner: MapCorner;
  /** The widget's resolved configuration object (inline or loaded from its file). */
  config: Record<string, unknown>;
  /** Lets widgets contribute basemaps (e.g. the basemap gallery). */
  addBasemap: (basemap: BasemapInput) => void;
  /** Resolves an app-relative URL (logos, thumbnails) when the app location is known. */
  resolveUrl: (path: string) => string | undefined;
  /** The app's portal, for organization settings such as its geocoders. */
  portalUrl: string;
}

/**
 * Converts one WAB widget into viewer widget instances. Return an empty array
 * for widgets that are intentionally dropped (after reporting why).
 */
export type WidgetConverter = (
  widget: WabWidget,
  context: WidgetConverterContext,
) => Promise<WidgetInstanceInput[]> | WidgetInstanceInput[];
