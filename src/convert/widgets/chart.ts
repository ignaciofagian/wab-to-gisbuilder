import type {
  ChartInput,
  ChartMode,
  ChartStatistic,
  ChartType,
  WidgetInstanceInput,
} from '@ignaciofagian/gisbuilder-config';
import { asNumber, asRecord, asString, instance, panelPlacement, resolveLayerRef } from './helpers.ts';
import { convertJimuFilter } from './jimu-filter.ts';
import type { WidgetConverter, WidgetConverterContext } from './types.ts';

/*
 * Converters for the WAB Chart and Infographic widgets. Both describe charts
 * the same way (mode, label, category and value fields, sort order), which
 * map to the viewer's chart widget.
 */

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const CHART_TYPES = new Set<ChartType>(['column', 'bar', 'line', 'pie']);
const OPERATIONS: Record<string, ChartStatistic> = {
  sum: 'sum',
  average: 'avg',
  avg: 'avg',
  max: 'max',
  maximum: 'max',
  min: 'min',
  minimum: 'min',
};

function asStrings(value: unknown): string[] {
  if (typeof value === 'string')
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  return Array.isArray(value) ? value.flatMap((item) => asString(item) ?? []) : [];
}

interface WabChartFields {
  mode?: unknown;
  labelField?: unknown;
  categoryField?: unknown;
  valueFields?: unknown;
  operation?: unknown;
  sortOrder?: unknown;
}

/** The chart fields both widgets share: mode, fields, statistic and order. */
function chartBody(
  source: WabChartFields,
  subject: string,
  context: WidgetConverterContext,
): Pick<
  ChartInput,
  'mode' | 'labelField' | 'categoryField' | 'valueFields' | 'statistic' | 'sortBy' | 'sortOrder'
> {
  const wabMode = asString(source.mode) ?? 'category';
  const mode: ChartMode = wabMode === 'feature' ? 'feature' : wabMode === 'field' ? 'field' : 'category';
  const operation = asString(source.operation);
  const statistic: ChartStatistic =
    wabMode === 'count'
      ? 'count'
      : ((operation ? OPERATIONS[operation] : undefined) ?? (mode === 'feature' ? 'count' : 'sum'));
  if (operation && !OPERATIONS[operation]) {
    context.migration.report.warn(
      'widget',
      subject,
      `The "${operation}" statistic is not available; sums are charted.`,
    );
  }
  const sort = asRecord(source.sortOrder);
  const sortBy =
    'isLabelAxis' in sort
      ? sort.isLabelAxis === true
        ? 'label'
        : 'value'
      : 'sortOrder' in source
        ? 'value'
        : 'none';
  const labelField = asString(source.labelField);
  const categoryField = asString(source.categoryField);
  return {
    mode,
    ...(mode === 'feature' && labelField ? { labelField } : {}),
    ...(mode === 'category' && categoryField ? { categoryField } : {}),
    valueFields: wabMode === 'count' ? [] : asStrings(source.valueFields),
    statistic,
    sortBy,
    sortOrder: sort.isAsc === true ? 'asc' : 'desc',
  };
}

function chartColors(value: unknown): string[] | undefined {
  const colors = asStrings(value).filter((color) => HEX_COLOR.test(color));
  return colors.length > 0 ? colors : undefined;
}

function chartType(value: unknown, subject: string, context: WidgetConverterContext): ChartType {
  const type = asString(value) ?? 'column';
  if (CHART_TYPES.has(type as ChartType)) return type as ChartType;
  context.migration.report.warn(
    'widget',
    subject,
    `"${type}" charts are not available; a column chart is used.`,
  );
  return 'column';
}

/** WAB Chart: each chart task becomes a chart of the migrated layer. */
export const chartConverter: WidgetConverter = (widget, context) => {
  const subject = widget.label ?? 'Chart';
  const tasks = (Array.isArray(context.config.charts) ? context.config.charts : []).map(asRecord);
  const charts = tasks.flatMap((task, index): ChartInput[] => {
    const title = asString(task.name) ?? `Chart ${index + 1}`;
    const where = `${subject} › ${title}`;
    const target = resolveLayerRef(asString(task.webMapLayerId), asString(task.url), context);
    if (!target) {
      context.migration.report.warn(
        'widget',
        where,
        'The chart layer is not in the migrated map; the chart was dropped.',
      );
      return [];
    }
    const filter = convertJimuFilter(task.filter);
    const fixed = filter.parameters.length === 0;
    if (filter.warning) context.migration.report.warn('widget', where, filter.warning);
    if (!fixed) {
      context.migration.report.warn(
        'widget',
        where,
        'The filter asks users for values; the chart shows every feature.',
      );
    }
    const types = (Array.isArray(task.types) ? task.types : []).map(asRecord);
    if (types.length > 1) {
      context.migration.report.info(
        'widget',
        where,
        `Only the first of its ${types.length} chart types is kept; add a chart per type in the widget settings.`,
      );
    }
    const first = types[0] ?? {};
    const display = asRecord(first.display);
    const colors = chartColors(display.colors);
    const description = asString(task.description);
    return [
      {
        title,
        ...(description ? { description } : {}),
        layerId: target.layerId,
        ...(target.sublayer !== undefined ? { sublayer: target.sublayer } : {}),
        ...(fixed && filter.where && filter.where !== '1=1' ? { where: filter.where } : {}),
        ...chartBody(task, where, context),
        type: chartType(first.type, where, context),
        maxEntries: 50,
        ...(colors ? { colors } : {}),
        ...(display.showDataLabel === true ? { showValues: true } : {}),
      },
    ];
  });
  if (charts.length === 0) {
    context.migration.report.unsupported('widget', subject, 'None of its charts target a migrated layer.');
    return [];
  }
  return [instance('chart', widget, context, panelPlacement(widget), { charts })];
};

/**
 * WAB Infographic: its chart dijits become charts of the data source layer.
 * Numbers, gauges, text and images have no counterpart and are reported.
 */
export const infographicConverter: WidgetConverter = (widget, context): WidgetInstanceInput[] => {
  const subject = widget.label ?? 'Infographic';
  const dataSource = asRecord(context.config.dataSource);
  const dijits = (Array.isArray(context.config.dijits) ? context.config.dijits : [])
    .map(asRecord)
    .filter((dijit) => dijit.visible !== false);
  const others = [
    ...new Set(dijits.map((dijit) => asString(dijit.type) ?? 'unknown').filter((type) => type !== 'chart')),
  ];
  if (others.length > 0) {
    context.migration.report.warn(
      'widget',
      subject,
      `Its ${others.join(', ')} elements have no counterpart; only its charts are migrated.`,
    );
  }
  if (dataSource.dataSourceType === 'DATA_SOURCE_FROM_FRAMEWORK') {
    context.migration.report.unsupported(
      'widget',
      subject,
      'It charts the results of another widget, which is not available; it was dropped.',
    );
    return [];
  }
  const target = resolveLayerRef(asString(dataSource.layerId), undefined, context);
  if (!target) {
    context.migration.report.unsupported(
      'widget',
      subject,
      'Its layer is not in the migrated map; it was dropped.',
    );
    return [];
  }
  if (dataSource.useSelection === true) {
    context.migration.report.info(
      'widget',
      subject,
      'It charted the selected features; it now charts every feature.',
    );
  }

  const chartDijits = dijits.filter((dijit) => dijit.type === 'chart');
  const charts = chartDijits.map((dijit, index): ChartInput => {
    const config = asRecord(dijit.config);
    const title = chartDijits.length > 1 ? `${subject} ${index + 1}` : subject;
    const maxLabels = asNumber(config.maxLabels);
    const colors = chartColors(config.colors);
    return {
      title,
      layerId: target.layerId,
      ...(target.sublayer !== undefined ? { sublayer: target.sublayer } : {}),
      ...chartBody(config, subject, context),
      type: chartType(config.type, subject, context),
      maxEntries: maxLabels && maxLabels > 0 ? Math.min(500, Math.floor(maxLabels)) : 50,
      ...(colors ? { colors } : {}),
      ...(config.showDataLabel === true ? { showValues: true } : {}),
    };
  });
  if (charts.length === 0) {
    context.migration.report.unsupported(
      'widget',
      subject,
      'It has no charts, the only element that is migrated.',
    );
    return [];
  }
  return [
    instance('chart', widget, context, panelPlacement(widget), {
      charts,
      scope: dataSource.filterByExtent === true ? 'extent' : 'all',
    }),
  ];
};
