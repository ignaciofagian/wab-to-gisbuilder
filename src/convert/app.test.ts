import { describe, expect, it } from 'vitest';
import type { WabConfig } from '../arcgis/types.ts';
import { convertThemeColors } from './app.ts';

const themed = (theme: NonNullable<WabConfig['theme']>) => ({ theme }) as WabConfig;

describe('convertThemeColors', () => {
  it('keeps the dark Dashboard style dark, with its custom header color', () => {
    expect(
      convertThemeColors(
        themed({
          name: 'DashboardTheme',
          styles: ['style3', 'default', 'light'],
          customStyles: { mainBackgroundColor: '#0a94d6' },
        }),
      ),
    ).toEqual({
      mode: 'dark',
      colors: {
        primary: '#0a94d6',
        primaryForeground: '#ffffff',
        header: '#0a94d6',
        headerForeground: '#ffffff',
      },
    });
  });

  it('uses the light mode for the light Dashboard style and the other themes', () => {
    expect(convertThemeColors(themed({ name: 'DashboardTheme', styles: ['light', 'default'] }))?.mode).toBe(
      'light',
    );
    expect(convertThemeColors(themed({ name: 'FoldableTheme', styles: ['default'] }))?.mode).toBe('light');
    expect(convertThemeColors(undefined)).toEqual({ mode: 'light', colors: {} });
  });
});
