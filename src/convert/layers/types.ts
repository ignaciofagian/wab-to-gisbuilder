import type { LayerGroupInput, LayerInput } from '@ignaciofagian/gisbuilder-config';
import type { OperationalLayer } from '../../arcgis/types.ts';
import type { MigrationContext } from '../context.ts';

export interface LayerConverterContext {
  migration: MigrationContext;
  /** Portal used to resolve layers that only reference an item id. */
  portalUrl?: string;
  /** Group the converted layers belong to. */
  groupId?: string;
  /** Registers a nested group (used by group layers). */
  addGroup: (group: LayerGroupInput) => void;
  /** Converts nested operational layers (used by group layers). */
  convertChildren: (layers: readonly OperationalLayer[], groupId: string) => Promise<LayerInput[]>;
}

/**
 * Converts one web map operational layer into zero or more viewer layers.
 * Register converters by ArcGIS `layerType` to support more layer types.
 */
export type LayerConverter = (
  layer: OperationalLayer,
  context: LayerConverterContext,
) => Promise<LayerInput[]>;
