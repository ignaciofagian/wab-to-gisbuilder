import type { AppConfigInput, LayoutThemeId } from '@ignaciofagian/gisbuilder-config';
import type { Extent, PortalItem, WabConfig, WebMap } from '../arcgis/types.ts';
import type { AppLocation } from '../input/app-location.ts';
import { readableForeground } from './color.ts';
import type { MigrationContext } from './context.ts';
import { htmlToPlainText } from './text.ts';

/**
 * WAB theme → layout theme. Themes without a direct counterpart map onto the
 * closest distribution of UI elements.
 */
const THEME_MAP: Record<string, { theme: LayoutThemeId; approximate?: true }> = {
  FoldableTheme: { theme: 'foldable' },
  LaunchpadTheme: { theme: 'launchpad' },
  JewelryBoxTheme: { theme: 'jewelry-box' },
  TabTheme: { theme: 'tab' },
  DartTheme: { theme: 'dart' },
  BoxTheme: { theme: 'jewelry-box', approximate: true },
  BillboardTheme: { theme: 'launchpad', approximate: true },
  PlateauTheme: { theme: 'foldable', approximate: true },
  DashboardTheme: { theme: 'dashboard' },
  PocketTheme: { theme: 'foldable', approximate: true },
};

/** Main colors of the built-in WAB theme styles (style name → header color). */
const STYLE_COLORS: Record<string, string> = {
  default: '#485566',
  black: '#1f1f1f',
  blue: '#1a5ea0',
  cyan: '#0f8a9d',
  green: '#3b7d23',
  purple: '#5c3b8f',
  red: '#a3302a',
  wheat: '#8a6f3d',
  pink: '#b4406f',
  orange: '#c75f11',
  yellow: '#b08d00',
  light: '#f4f4f4',
};

export function convertLayoutTheme(config: WabConfig | undefined, context: MigrationContext): LayoutThemeId {
  const name = config?.theme?.name;
  if (!name) return 'foldable';
  const mapped = THEME_MAP[name];
  if (!mapped) {
    context.report.warn(
      'app',
      'Theme',
      `The "${name}" theme has no counterpart; the foldable layout is used.`,
    );
    return 'foldable';
  }
  if (mapped.approximate)
    context.report.info(
      'app',
      'Theme',
      `The "${name}" theme is shown with the closest layout ("${mapped.theme}").`,
    );
  return mapped.theme;
}

/**
 * Light or dark. The Dashboard theme is dark unless its "light" style is
 * chosen (its manifest lists only "default", the dark one, and "light").
 */
export function themeMode(config: WabConfig | undefined): 'light' | 'dark' {
  if (config?.theme?.name !== 'DashboardTheme') return 'light';
  return config.theme.styles?.[0] === 'light' ? 'light' : 'dark';
}

export function convertThemeColors(config: WabConfig | undefined): AppConfigInput['theme'] {
  const mode = themeMode(config);
  const style = config?.theme?.styles?.[0];
  const color = config?.theme?.customStyles?.mainBackgroundColor ?? (style ? STYLE_COLORS[style] : undefined);
  if (!color || !/^#[0-9a-f]{3,8}$/i.test(color)) return { mode, colors: {} };
  const foreground = readableForeground(color);
  return {
    mode,
    colors: { primary: color, primaryForeground: foreground, header: color, headerForeground: foreground },
  };
}

function plain(value: string | undefined): string {
  return value ? htmlToPlainText(value) : '';
}

export function convertAppInfo(
  config: WabConfig | undefined,
  webMapItem: PortalItem | undefined,
  location: AppLocation | undefined,
  context: MigrationContext,
): AppConfigInput['app'] {
  // Titles are often rich text (the Dashboard theme header stores HTML).
  const title = plain(config?.title) || plain(webMapItem?.title) || 'Map';
  const logo = config?.logo ? location?.resolveUrl(config.logo) : undefined;
  if (config?.logo && !logo)
    context.report.warn('app', 'Logo', `The logo "${config.logo}" could not be resolved.`);
  const subtitle = plain(config?.subtitle) || plain(webMapItem?.snippet);
  return { title, ...(subtitle ? { subtitle } : {}), ...(logo ? { logo } : {}) };
}

/** Extent of a portal item, which web maps saved by older versions keep only there. */
function itemExtent(item: PortalItem | undefined): Extent | undefined {
  const [southWest, northEast] = item?.extent ?? [];
  const [xmin, ymin] = southWest ?? [];
  const [xmax, ymax] = northEast ?? [];
  if (xmin === undefined || ymin === undefined || xmax === undefined || ymax === undefined) return undefined;
  return { xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } };
}

/** Initial view from the app's extent, the web map's viewpoint, the web map item, or the whole world. */
export async function convertInitialView(
  config: WabConfig | undefined,
  webMap: WebMap,
  webMapItem: PortalItem | undefined,
  context: MigrationContext,
): Promise<AppConfigInput['map']['initialView']> {
  const candidates: Array<Extent | undefined> = [
    config?.map?.mapOptions?.extent,
    webMap.initialState?.viewpoint?.targetGeometry,
    itemExtent(webMapItem),
  ];
  for (const extent of candidates) {
    const bounds = await context.projector.extentToBounds(extent, webMap.spatialReference);
    if (bounds) return { bounds };
  }
  context.report.warn(
    'map',
    'Initial extent',
    'No usable initial extent was found; the map starts with the whole world.',
  );
  return { center: [0, 20], zoom: 1.5 };
}
