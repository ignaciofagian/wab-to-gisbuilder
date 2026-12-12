import { describe, expect, it } from 'vitest';
import { ArcGisRequestError } from '../arcgis/client.ts';
import { createTestContext } from '../test-utils.ts';
import { convertAuth, stripTokens } from './auth.ts';

describe('stripTokens', () => {
  it('removes token parameters from every URL in a config', () => {
    expect(
      stripTokens({
        a: 'https://h/arcgis/rest/services/A/MapServer?token=SECRET',
        b: ['https://h/x?f=json&token=SECRET&where=1', 'https://h/y?token=S#frag'],
        c: { d: 'plain text', e: 3 },
      }),
    ).toEqual({
      a: 'https://h/arcgis/rest/services/A/MapServer',
      b: ['https://h/x?f=json&where=1', 'https://h/y#frag'],
      c: { d: 'plain text', e: 3 },
    });
  });
});

describe('convertAuth', () => {
  it('returns nothing for public apps', () => {
    expect(
      convertAuth({ portalUrl: 'https://www.arcgis.com' }, undefined, [], createTestContext()),
    ).toBeUndefined();
  });

  it('keeps the WAB OAuth app id and portal', () => {
    const context = createTestContext();
    expect(
      convertAuth({ appId: 'abc123', portalUrl: 'http://gis.example.com/portal/' }, undefined, [], context),
    ).toEqual({
      portals: [{ url: 'https://gis.example.com/portal', clientId: 'abc123' }],
    });
  });

  it('enables sign-in when a service was secured and warns about the missing OAuth app', () => {
    const context = createTestContext();
    context.reportRequestError(
      'layer',
      'Parcels',
      'https://gis.example.com/arcgis/rest/services/P/FeatureServer/0',
      new ArcGisRequestError('Token Required', 'x', 499),
      '',
    );
    const auth = convertAuth({ portalUrl: 'https://acme.maps.arcgis.com' }, undefined, [], context);
    expect(auth).toEqual({ portals: [{ url: 'https://acme.maps.arcgis.com' }] });
    expect(
      context.report.issues.some((issue) => issue.subject === 'Sign-in' && issue.level === 'warning'),
    ).toBe(true);
  });

  it('converts resource-proxy rules', () => {
    const context = createTestContext();
    const auth = convertAuth(
      {
        httpProxy: {
          useProxy: true,
          url: '/proxy/proxy.ashx',
          rules: [{ urlPrefix: 'https://gis.example.com/arcgis/rest/services/Secure' }],
        },
      },
      undefined,
      [],
      context,
    );
    expect(auth?.proxy).toEqual({
      url: '/proxy/proxy.ashx',
      alwaysUseProxy: false,
      rules: [{ urlPrefix: 'https://gis.example.com/arcgis/rest/services/Secure' }],
    });
  });

  it('treats non-public items as secured', () => {
    const context = createTestContext();
    const auth = convertAuth(
      {},
      'https://www.arcgis.com',
      [{ id: '1', title: 'Map', access: 'org' }],
      context,
    );
    expect(auth?.portals).toEqual([{ url: 'https://www.arcgis.com' }]);
  });
});
