/**
 * Partial typings of the ArcGIS documents the migrator reads: Web AppBuilder
 * app configs, web maps (JSON spec) and service metadata. Only the members the
 * migrator uses are typed; everything is optional because real-world documents
 * are inconsistent across versions.
 */

/** `[r, g, b, a]` with every channel in 0..255. */
export type EsriColor = [number, number, number, number?];

export interface SpatialReference {
  wkid?: number;
  latestWkid?: number;
  wkt?: string;
}

export interface Extent {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  spatialReference?: SpatialReference;
}

// ---------------------------------------------------------------------------
// Web AppBuilder
// ---------------------------------------------------------------------------

export interface WabPosition {
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
  relativeTo?: 'map' | 'browser';
}

export interface WabWidget {
  id?: string;
  name?: string;
  uri?: string;
  label?: string;
  icon?: string;
  /** Inline config object, or a path to a JSON file relative to the app folder. */
  config?: unknown;
  position?: WabPosition;
  visible?: boolean;
  openAtStart?: boolean;
}

export interface WabWidgetGroup {
  /** Referenced by the Dashboard theme grid (`layoutDefinition`). */
  id?: string;
  label?: string;
  widgets?: WabWidget[];
}

export interface WabConfig {
  title?: string;
  subtitle?: string;
  logo?: string;
  portalUrl?: string;
  wabVersion?: string;
  /** Client id of the portal OAuth app used for sign-in. */
  appId?: string;
  /** Resource-proxy settings. */
  httpProxy?: {
    useProxy?: boolean;
    alwaysUseProxy?: boolean;
    url?: string;
    rules?: Array<{ urlPrefix?: string; proxyUrl?: string }>;
  };
  theme?: {
    name?: string;
    styles?: string[];
    customStyles?: { mainBackgroundColor?: string };
  };
  map?: {
    itemId?: string;
    portalUrl?: string;
    '3D'?: boolean;
    mapOptions?: { extent?: Extent };
  };
  widgetOnScreen?: { widgets?: WabWidget[]; groups?: WabWidgetGroup[] };
  widgetPool?: { widgets?: WabWidget[]; groups?: WabWidgetGroup[] };
  /** Grid of the Dashboard theme (a GoldenLayout configuration). */
  layoutDefinition?: { layout?: { config?: { content?: WabLayoutItem[] } } };
}

/** A GoldenLayout item: rows and columns of stacks; stacks hold widget groups or the map. */
export interface WabLayoutItem {
  type?: 'row' | 'column' | 'stack' | 'component';
  /** Widget group id, or `map` for the map stack. */
  id?: string;
  componentName?: string;
  /** Percent of the parent row. */
  width?: number;
  /** Percent of the parent column. */
  height?: number;
  content?: WabLayoutItem[];
}

// ---------------------------------------------------------------------------
// Symbols and renderers
// ---------------------------------------------------------------------------

export interface SimpleLineSymbol {
  type: 'esriSLS';
  style?: string;
  color?: EsriColor | null;
  width?: number;
}

export interface SimpleMarkerSymbol {
  type: 'esriSMS';
  style?: string;
  color?: EsriColor | null;
  size?: number;
  angle?: number;
  xoffset?: number;
  yoffset?: number;
  outline?: SimpleLineSymbol | null;
}

export interface SimpleFillSymbol {
  type: 'esriSFS';
  style?: string;
  color?: EsriColor | null;
  outline?: SimpleLineSymbol | null;
}

export interface PictureMarkerSymbol {
  type: 'esriPMS';
  url?: string;
  imageData?: string;
  contentType?: string;
  width?: number;
  height?: number;
  angle?: number;
  xoffset?: number;
  yoffset?: number;
}

export interface PictureFillSymbol {
  type: 'esriPFS';
  url?: string;
  imageData?: string;
  contentType?: string;
  width?: number;
  height?: number;
  outline?: SimpleLineSymbol | null;
}

export interface TextSymbol {
  type: 'esriTS';
  color?: EsriColor | null;
  haloColor?: EsriColor | null;
  haloSize?: number;
  font?: { family?: string; size?: number; weight?: string; style?: string };
}

export type EsriSymbol =
  | SimpleLineSymbol
  | SimpleMarkerSymbol
  | SimpleFillSymbol
  | PictureMarkerSymbol
  | PictureFillSymbol
  | TextSymbol
  | { type: string };

export interface VisualVariable {
  type: string;
  field?: string;
  /** The value of `field` is divided by this field's. */
  normalizationField?: string;
  valueExpression?: string;
  stops?: Array<{ value: number; color?: EsriColor; size?: number; label?: string }>;
  minDataValue?: number;
  maxDataValue?: number;
  minSize?: number | object;
  maxSize?: number | object;
  rotationType?: 'geographic' | 'arithmetic';
}

interface RendererBase {
  visualVariables?: VisualVariable[];
}

export interface SimpleRenderer extends RendererBase {
  type: 'simple';
  symbol?: EsriSymbol;
  label?: string;
}

export interface UniqueValueRenderer extends RendererBase {
  type: 'uniqueValue';
  field1?: string;
  field2?: string;
  field3?: string;
  fieldDelimiter?: string;
  valueExpression?: string;
  defaultSymbol?: EsriSymbol | null;
  defaultLabel?: string;
  uniqueValueInfos?: Array<{ value: string | number; label?: string; symbol?: EsriSymbol }>;
}

export interface ClassBreaksRenderer extends RendererBase {
  type: 'classBreaks';
  field?: string;
  valueExpression?: string;
  normalizationType?: string;
  normalizationField?: string;
  minValue?: number;
  defaultSymbol?: EsriSymbol | null;
  defaultLabel?: string;
  classBreakInfos?: Array<{
    classMinValue?: number;
    classMaxValue: number;
    label?: string;
    symbol?: EsriSymbol;
  }>;
}

export type Renderer = SimpleRenderer | UniqueValueRenderer | ClassBreaksRenderer | { type: string };

/** Number format of a field in a label or popup. */
export interface FieldFormat {
  places?: number;
  digitSeparator?: boolean;
}

export interface LabelingInfo {
  labelExpression?: string;
  labelExpressionInfo?: { expression?: string; value?: string };
  fieldInfos?: { fieldName?: string; format?: FieldFormat }[];
  labelPlacement?: string;
  symbol?: TextSymbol;
  minScale?: number;
  maxScale?: number;
  where?: string;
}

export interface DrawingInfo {
  renderer?: Renderer;
  labelingInfo?: LabelingInfo[] | null;
  transparency?: number;
  showLabels?: boolean;
}

export interface LayerDefinition {
  definitionExpression?: string;
  drawingInfo?: DrawingInfo;
  minScale?: number;
  maxScale?: number;
  geometryType?: string;
  fields?: FieldInfo[];
  spatialReference?: SpatialReference;
}

// ---------------------------------------------------------------------------
// Popups
// ---------------------------------------------------------------------------

export interface PopupFieldInfo {
  fieldName: string;
  label?: string;
  visible?: boolean;
  format?: { places?: number; digitSeparator?: boolean; dateFormat?: string };
}

export interface PopupElement {
  type: string;
  text?: string;
  fieldInfos?: PopupFieldInfo[];
}

export interface PopupInfo {
  title?: string;
  description?: string | null;
  fieldInfos?: PopupFieldInfo[];
  popupElements?: PopupElement[];
  mediaInfos?: unknown[];
  showAttachments?: boolean;
  expressionInfos?: Array<{ name: string; title?: string; expression?: string }>;
}

// ---------------------------------------------------------------------------
// Web map
// ---------------------------------------------------------------------------

export interface EsriFeature {
  geometry?: Record<string, unknown> | null;
  attributes?: Record<string, unknown>;
}

export interface OperationalLayer {
  id?: string;
  title?: string;
  url?: string;
  itemId?: string;
  layerType?: string;
  visibility?: boolean;
  opacity?: number;
  minScale?: number;
  maxScale?: number;
  showLabels?: boolean;
  listMode?: 'show' | 'hide' | 'hide-children';
  layerDefinition?: LayerDefinition;
  popupInfo?: PopupInfo;
  disablePopup?: boolean;
  /** Map service sub-layer overrides. */
  layers?: Array<OperationalLayer & { id?: string | number; name?: string }>;
  visibleLayers?: Array<number | string>;
  styleUrl?: string;
  templateUrl?: string;
  subDomains?: string[];
  copyright?: string;
  isReference?: boolean;
  version?: string;
  featureCollection?: {
    layers?: Array<{
      layerDefinition?: LayerDefinition;
      featureSet?: { geometryType?: string; features?: EsriFeature[]; spatialReference?: SpatialReference };
      popupInfo?: PopupInfo;
    }>;
  };
}

export interface WebMap {
  version?: string;
  operationalLayers?: OperationalLayer[];
  baseMap?: { title?: string; baseMapLayers?: OperationalLayer[] };
  spatialReference?: SpatialReference;
  initialState?: { viewpoint?: { targetGeometry?: Extent } };
  bookmarks?: Array<{ name?: string; extent?: Extent; viewpoint?: { targetGeometry?: Extent } }>;
  applicationProperties?: { viewing?: { search?: WebMapSearch } };
  /** Settings of apps' widgets saved with the map, such as the time slider's. */
  widgets?: { timeSlider?: { properties?: WebMapTimeSliderProperties } };
}

/** The time slider settings of a web map (Map Viewer, `widgets.timeSlider.properties`). */
export interface WebMapTimeSliderProperties {
  startTime?: number;
  endTime?: number;
  currentTimeExtent?: number[];
  /** One thumb: from the start to the thumb (cumulative). Two thumbs: a moving window. */
  thumbCount?: number;
  /** Milliseconds per step while playing. */
  thumbMovingRate?: number;
  loop?: boolean;
  numberOfStops?: number;
  stops?: number[];
  timeStopInterval?: { interval?: number; units?: string };
}

/**
 * The web map's own search settings (Map Viewer, "Application settings"):
 * the layers apps may search, by one field each, and whether the
 * organization's geocoders are searched as well.
 */
export interface WebMapSearch {
  enabled?: boolean;
  disablePlaceFinder?: boolean;
  hintText?: string;
  layers?: Array<{
    /** Operational layer id. */
    id?: string;
    /** Layer index within a map service layer. */
    subLayer?: number;
    field?: { name?: string; exactMatch?: boolean; type?: string };
  }>;
}

/** A geocoder an organization set up for its apps (`portals/self` → `helperServices.geocode`). */
export interface PortalGeocoder {
  url?: string;
  name?: string;
  placeholder?: string;
  /** False for geocoders meant only for batch geocoding. */
  placefinding?: boolean;
}

// ---------------------------------------------------------------------------
// Portal items and services
// ---------------------------------------------------------------------------

export interface PortalItem {
  id: string;
  title?: string;
  type?: string;
  typeKeywords?: string[];
  url?: string | null;
  snippet?: string;
  description?: string;
  /** private | org | shared | public */
  access?: string;
  /** `[[west, south], [east, north]]` in degrees; empty when unknown. */
  extent?: number[][];
  thumbnail?: string;
}

export interface FieldInfo {
  name: string;
  type?: string;
  alias?: string;
}

export interface FeatureLayerInfo {
  name?: string;
  type?: string;
  geometryType?: string;
  drawingInfo?: DrawingInfo;
  fields?: FieldInfo[];
  minScale?: number;
  maxScale?: number;
  supportedQueryFormats?: string;
  maxRecordCount?: number;
  copyrightText?: string;
  extent?: Extent;
}

export interface MapServiceInfo {
  mapName?: string;
  documentInfo?: { Title?: string };
  copyrightText?: string;
  capabilities?: string;
  singleFusedMapCache?: boolean;
  spatialReference?: SpatialReference;
  tileInfo?: {
    spatialReference?: SpatialReference;
    rows?: number;
    lods?: Array<{ level: number; scale: number }>;
  };
  layers?: Array<{
    id: number;
    name: string;
    parentLayerId?: number;
    subLayerIds?: number[] | null;
    defaultVisibility?: boolean;
  }>;
  fullExtent?: Extent;
}

export interface LegendResponse {
  layers?: Array<{
    layerId: number;
    layerName: string;
    legend?: Array<{
      label?: string;
      imageData?: string;
      contentType?: string;
      width?: number;
      height?: number;
    }>;
  }>;
}
