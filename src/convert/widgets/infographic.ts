import type {
  ChartInput,
  ChartStatistic,
  IndicatorWidgetConfigInput,
  WidgetInstanceInput,
} from '@ignaciofagian/gisbuilder-config';
import { htmlToPlainText } from '../text.ts';
import { chartBody, chartColors, chartType, OPERATIONS } from './chart.ts';
import { asNumber, asRecord, asString, instance, panelPlacement, resolveLayerRef } from './helpers.ts';
import type { WidgetConverter, WidgetConverterContext } from './types.ts';

/*
 * WAB Infographic: a card of "dijits" (text, number, gauge, chart, image)
 * over one layer. Its charts become a chart widget; without charts, its number
 * or gauge becomes an indicator widget. Text becomes the caption; images have
 * no counterpart and are reported.
 */

type WabRecord = Record<string, unknown>;

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Charts of a time series or a long list: WAB shows every entry. */
const INFOGRAPHIC_MAX_ENTRIES = 2000;

/** Numbers saved as numbers or as numeric strings (WAB stores both). */
function numeric(value: unknown): number | undefined {
  if (typeof value === 'string' && value.trim() !== '') return asNumber(Number(value));
  return asNumber(value);
}

function color(value: unknown): string | undefined {
  const text = asString(value);
  return text && HEX_COLOR.test(text) ? text : undefined;
}

/** WAB stores `filterByExtent` as `true` or `"on"`. */
function isOn(value: unknown): boolean {
  return value === true || value === 'on';
}

/** The chart settings of a chart dijit: in `data` and `display` since WAB 2.5, flat before. */
function chartFromDijit(
  config: WabRecord,
  title: string,
  description: string | undefined,
  target: { layerId: string; sublayer?: number },
  subject: string,
  context: WidgetConverterContext,
): ChartInput {
  const data = { ...config, ...asRecord(config.data) };
  const display = asRecord(config.display);
  const seriesStyles = asRecord(display.seriesStyle).styles;
  const styles: unknown[] = Array.isArray(seriesStyles) ? seriesStyles : [];
  const seriesColors = styles.flatMap((style) => {
    const value = asRecord(asRecord(style).style).color;
    return (Array.isArray(value) ? value : [value]).flatMap((item) => color(item) ?? []);
  });
  const colors = seriesColors.length > 0 ? seriesColors : chartColors(data.colors);
  const maxLabels = numeric(data.maxLabels);
  return {
    title,
    ...(description ? { description } : {}),
    layerId: target.layerId,
    ...(target.sublayer !== undefined ? { sublayer: target.sublayer } : {}),
    ...chartBody(data, subject, context),
    type: chartType(data.type, subject, context),
    maxEntries:
      maxLabels && maxLabels > 0
        ? Math.min(INFOGRAPHIC_MAX_ENTRIES, Math.floor(maxLabels))
        : INFOGRAPHIC_MAX_ENTRIES,
    ...(colors && colors.length > 0 ? { colors } : {}),
    ...(data.showDataLabel === true ? { showValues: true } : {}),
  };
}

const STATISTICS: Record<string, ChartStatistic> = { ...OPERATIONS, count: 'count' };

/** The statistic of a number or gauge dijit: `{ type: 'value', config: { type: 'stat', value: { type, field } } }`. */
function dijitStatistic(
  config: WabRecord,
): { statistic: ChartStatistic; field?: string } | { unsupported: string } {
  const statistics = (Array.isArray(config.statistics) ? config.statistics : []).map(asRecord);
  const value = asRecord(statistics.find((item) => item.type === 'value')?.config);
  if (value.type !== 'stat') return { unsupported: `"${asString(value.type) ?? 'unknown'}" values` };
  const stat = asRecord(value.value);
  const type = asString(stat.type) ?? 'count';
  const statistic = STATISTICS[type];
  if (!statistic) return { unsupported: `the "${type}" statistic` };
  const field = asString(stat.field);
  if (statistic !== 'count' && !field) return { unsupported: 'a statistic without a field' };
  return { statistic, ...(statistic !== 'count' && field ? { field } : {}) };
}

/** A fixed end of a gauge scale (`range1` is the start, `range2` the end). */
function gaugeRange(config: WabRecord, name: string): number | undefined {
  const statistics = (Array.isArray(config.statistics) ? config.statistics : []).map(asRecord);
  const range = asRecord(statistics.find((item) => item.type === 'range' && item.name === name)?.config);
  return range.type === 'fixed' ? numeric(range.value) : undefined;
}

function numberFormat(value: unknown): IndicatorWidgetConfigInput['format'] {
  const format = asRecord(value);
  const decimals = numeric(format.decimalPlaces);
  const prefix = asString(format.prefix);
  const suffix = asString(format.suffix);
  return {
    decimals: decimals !== undefined ? Math.min(10, Math.max(0, Math.floor(decimals))) : 0,
    digitSeparator: format.digitSeparator !== false,
    ...(prefix ? { prefix } : {}),
    ...(suffix ? { suffix } : {}),
  };
}

/** A number or gauge dijit as an indicator, or the reason it cannot be one. */
function indicatorFromDijit(
  dijit: WabRecord,
  label: string | undefined,
  target: { layerId: string; sublayer?: number },
  scope: 'extent' | 'all',
  subject: string,
  context: WidgetConverterContext,
): IndicatorWidgetConfigInput | null {
  const config = asRecord(dijit.config);
  const statistic = dijitStatistic(config);
  if ('unsupported' in statistic) {
    context.migration.report.unsupported(
      'widget',
      subject,
      `Its ${dijit.type as string} shows ${statistic.unsupported}, which is not available; it was dropped.`,
    );
    return null;
  }
  const base = {
    ...(label ? { label } : {}),
    layerId: target.layerId,
    ...(target.sublayer !== undefined ? { sublayer: target.sublayer } : {}),
    ...statistic,
    scope,
  };

  if (dijit.type === 'number') {
    const valueColor = color(asRecord(config.font).textColor);
    const unit = asString(asRecord(config.dataFormat).unit);
    if (unit && unit !== 'none') {
      context.migration.report.warn(
        'widget',
        subject,
        `Its number was shown in ${unit}s; it is shown in full.`,
      );
    }
    return {
      ...base,
      style: 'number',
      format: numberFormat(config.dataFormat),
      ...(valueColor ? { color: valueColor } : {}),
    };
  }

  const display = asRecord(config.display);
  const currentValue = asRecord(display.currentValue);
  const min = gaugeRange(config, 'range1') ?? 0;
  const max = gaugeRange(config, 'range2');
  const gaugeColor = color(display.gaugeColor) ?? color(asRecord(currentValue.font).textColor);
  const shape = asString(config.shape) ?? 'curved';
  if (max === undefined || max <= min) {
    context.migration.report.warn(
      'widget',
      subject,
      'Its gauge scale comes from the data, which is not available; the value is shown as a number.',
    );
  }
  return {
    ...base,
    style: max === undefined || max <= min ? 'number' : shape === 'curved' ? 'gauge' : 'bar',
    min,
    ...(max !== undefined && max > min ? { max } : {}),
    format: numberFormat(currentValue.dataFormat),
    ...(gaugeColor ? { color: gaugeColor } : {}),
  };
}

export const infographicConverter: WidgetConverter = (widget, context): WidgetInstanceInput[] => {
  const subject = widget.label ?? 'Infographic';
  const dataSource = asRecord(context.config.dataSource);
  const dijits = (Array.isArray(context.config.dijits) ? context.config.dijits : [])
    .map(asRecord)
    .filter((dijit) => dijit.visible !== false);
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
      'It measured the selected features; it now measures every feature.',
    );
  }
  const scope = isOn(dataSource.filterByExtent) ? 'extent' : 'all';
  const texts = dijits
    .filter((dijit) => dijit.type === 'text')
    .flatMap((dijit) => {
      const text = asString(asRecord(dijit.config).text);
      return text ? [htmlToPlainText(text)] : [];
    })
    .filter(Boolean);
  const charts = dijits.filter((dijit) => dijit.type === 'chart');
  const measures = dijits.filter((dijit) => dijit.type === 'number' || dijit.type === 'gauge');
  const kept = charts.length > 0 ? charts : measures.slice(0, 1);
  const dropped = [
    ...new Set(
      dijits
        .filter((dijit) => dijit.type !== 'text' && !kept.includes(dijit))
        .map((dijit) => asString(dijit.type) ?? 'unknown'),
    ),
  ];
  if (dropped.length > 0) {
    context.migration.report.warn(
      'widget',
      subject,
      `Its ${dropped.join(', ')} elements have no counterpart next to its ${kept[0]?.type ?? 'text'}; they were dropped.`,
    );
  }

  if (charts.length > 0) {
    const description = texts.join(' ') || undefined;
    return [
      instance('chart', widget, context, panelPlacement(widget), {
        charts: charts.map((dijit, index) =>
          chartFromDijit(
            asRecord(dijit.config),
            charts.length > 1 ? `${subject} ${index + 1}` : subject,
            description,
            target,
            subject,
            context,
          ),
        ),
        scope,
      }),
    ];
  }

  const measure = measures[0];
  const indicator = measure && indicatorFromDijit(measure, texts[0], target, scope, subject, context);
  if (!indicator) {
    if (!measure) {
      context.migration.report.unsupported(
        'widget',
        subject,
        'It has no chart, number or gauge, the elements that are migrated.',
      );
    }
    return [];
  }
  return [instance('indicator', widget, context, panelPlacement(widget), indicator)];
};
