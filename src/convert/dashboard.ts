import { dashboardNodes, type DashboardNode } from '@ignaciofagian/gisbuilder-config';
import type { WabConfig, WabLayoutItem } from '../arcgis/types.ts';
import type { MigrationContext } from './context.ts';

/** A stack holding the map: its id is `map`, or it contains the map component. */
function isMapStack(item: WabLayoutItem): boolean {
  return item.id === 'map' || (item.content ?? []).some((child) => child.componentName === 'map');
}

function convertItem(
  item: WabLayoutItem,
  sizeKey: 'width' | 'height' | undefined,
  groupWidgetIds: ReadonlyMap<string, readonly string[]>,
  /** Widgets not unplaced yet; each one is removed when it gets a card. */
  unplaced: Set<string>,
): DashboardNode | null {
  const rawSize = sizeKey ? item[sizeKey] : undefined;
  const size = typeof rawSize === 'number' && rawSize > 0 ? Math.min(rawSize, 100) : undefined;
  const sized = <T extends DashboardNode>(node: T): T => (size === undefined ? node : { ...node, size });

  if (item.type === 'row' || item.type === 'column') {
    const childSizeKey = item.type === 'row' ? 'width' : 'height';
    const children = (item.content ?? []).flatMap(
      (child) => convertItem(child, childSizeKey, groupWidgetIds, unplaced) ?? [],
    );
    if (children.length === 0) return null;
    // Converted children keep the share they had among their original siblings.
    if (children.length === 1) return sized({ ...children[0]!, size: undefined }) as DashboardNode;
    return sized({ type: item.type, children });
  }
  if (isMapStack(item)) return sized({ type: 'map' });
  // A group shown by two stacks fills only the first: each widget is mounted once.
  const widgetIds = (item.id ? (groupWidgetIds.get(item.id) ?? []) : []).filter((id) => unplaced.delete(id));
  return widgetIds.length > 0 ? sized({ type: 'widgets', widgetIds: [...widgetIds] }) : null;
}

/** Drops `size: undefined` keys left by collapsing, so the output stays clean JSON. */
function clean(node: DashboardNode): DashboardNode {
  const { size, ...rest } = node;
  const base = size === undefined ? rest : { ...rest, size };
  return base.type === 'row' || base.type === 'column'
    ? ({ ...base, children: base.children.map(clean) } as DashboardNode)
    : (base as DashboardNode);
}

/**
 * Converts the Dashboard theme grid (`layoutDefinition`) to the GisBuilder
 * dashboard grid. Cards hold the widgets converted from the WAB widget group
 * unplaced in each stack; stacks whose widgets could not be migrated are left
 * out. Returns `undefined` when the grid has no map, so the theme default is used.
 */
export function convertDashboardGrid(
  config: WabConfig,
  groupWidgetIds: ReadonlyMap<string, readonly string[]>,
  context: MigrationContext,
): DashboardNode | undefined {
  const content = config.layoutDefinition?.layout?.config?.content ?? [];
  const root: WabLayoutItem = content.length === 1 ? content[0]! : { type: 'row', content };
  const grid = convertItem(root, undefined, groupWidgetIds, new Set([...groupWidgetIds.values()].flat()));
  const hasMap = grid !== null && dashboardNodes(grid).some((node) => node.type === 'map');
  if (!grid || !hasMap) {
    context.report.info(
      'app',
      'Dashboard',
      'The dashboard grid could not be read; the default grid is used.',
    );
    return undefined;
  }
  return clean(grid);
}

/**
 * Removes widgets from a dashboard grid (widgets dropped because they failed
 * validation), dropping the cards and splits left empty.
 */
export function removeDashboardWidgets(
  node: DashboardNode,
  removed: ReadonlySet<string>,
): DashboardNode | null {
  if (node.type === 'map') return node;
  if (node.type === 'widgets') {
    const widgetIds = node.widgetIds.filter((id) => !removed.has(id));
    return widgetIds.length > 0 ? { ...node, widgetIds } : null;
  }
  const children = node.children.flatMap((child) => removeDashboardWidgets(child, removed) ?? []);
  return children.length > 0 ? { ...node, children } : null;
}
