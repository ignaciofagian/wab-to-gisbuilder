import type { TimeSliderWidgetConfigInput, TimeUnit } from '@ignaciofagian/gisbuilder-config';
import { asNumber, instance, type PlacementInput } from './helpers.ts';
import type { WidgetConverter } from './types.ts';

const ESRI_TIME_UNITS: Record<string, { unit: TimeUnit; factor: number }> = {
  esriTimeUnitsMilliseconds: { unit: 'seconds', factor: 0.001 },
  esriTimeUnitsSeconds: { unit: 'seconds', factor: 1 },
  esriTimeUnitsMinutes: { unit: 'minutes', factor: 1 },
  esriTimeUnitsHours: { unit: 'hours', factor: 1 },
  esriTimeUnitsDays: { unit: 'days', factor: 1 },
  esriTimeUnitsWeeks: { unit: 'weeks', factor: 1 },
  esriTimeUnitsMonths: { unit: 'months', factor: 1 },
  esriTimeUnitsYears: { unit: 'years', factor: 1 },
  esriTimeUnitsDecades: { unit: 'years', factor: 10 },
  esriTimeUnitsCenturies: { unit: 'years', factor: 100 },
};

function isoTime(value: number | undefined): string | undefined {
  if (value === undefined) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * WAB Time Slider. Its own config only formats labels; the time extent, the
 * step, the thumbs and the play rate come from the web map's time slider
 * settings, which WAB honors by default. The layers are every time-aware
 * layer, found by the viewer from the services' time settings.
 */
export const timeSliderConverter: WidgetConverter = (widget, context) => {
  const subject = widget.label ?? 'Time Slider';
  const properties = context.webMap.widgets?.timeSlider?.properties ?? {};
  const config: TimeSliderWidgetConfigInput = {};

  const start = isoTime(asNumber(properties.startTime));
  const end = isoTime(asNumber(properties.endTime));
  if (start) config.start = start;
  if (end) config.end = end;

  const interval = properties.timeStopInterval;
  const units = interval?.units ? ESRI_TIME_UNITS[interval.units] : undefined;
  const length = asNumber(interval?.interval);
  if (units && length && length > 0) {
    config.interval = { value: length * units.factor, unit: units.unit };
  } else if (asNumber(properties.numberOfStops) || properties.stops?.length) {
    context.migration.report.info(
      'widget',
      subject,
      'The web map splits time in a number of stops or at given dates; the slider uses even steps instead.',
    );
  }
  if (properties.thumbCount === 1) config.mode = 'cumulative';
  const rate = asNumber(properties.thumbMovingRate);
  if (rate) config.playSpeed = Math.min(60_000, Math.max(100, Math.round(rate)));
  if (typeof properties.loop === 'boolean') config.loop = properties.loop;

  const disabled = (context.webMap.operationalLayers ?? []).filter(
    (layer) => (layer as { timeAnimation?: boolean }).timeAnimation === false,
  );
  if (disabled.length > 0) {
    context.migration.report.info(
      'widget',
      subject,
      `Time animation is off in the web map for ${disabled.map((layer) => `"${layer.title ?? layer.id}"`).join(', ')}; ` +
        'the slider filters every time-aware layer. List the layers in the widget settings to leave some out.',
    );
  }
  if (context.config.timeFormat && context.config.timeFormat !== 'auto') {
    context.migration.report.info(
      'widget',
      subject,
      'Dates are labelled as precisely as the step (year, month, day or time); custom date formats are not kept.',
    );
  }

  const placement: PlacementInput =
    context.location === 'on-screen'
      ? { type: 'map-control', position: context.corner }
      : { type: 'map-control', position: 'bottom-left' };
  return [instance('time-slider', widget, context, placement, config)];
};
