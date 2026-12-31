import { describe, expect, it } from 'vitest';
import { describeInput } from './resolve-input.ts';

const ID = '0123456789abcdef0123456789abcdef';

describe('describeInput', () => {
  it('recognizes ArcGIS Online app URLs', () => {
    expect(describeInput(`https://acme.maps.arcgis.com/apps/webappviewer/index.html?id=${ID}`)).toEqual({
      kind: 'item',
      itemId: ID,
      portalUrl: 'https://acme.maps.arcgis.com',
    });
  });

  it('keeps the Enterprise portal web adaptor path', () => {
    expect(
      describeInput(`https://gis.example.com/portal/apps/webappviewer/index.html?id=${ID}`),
    ).toMatchObject({
      portalUrl: 'https://gis.example.com/portal',
    });
    expect(describeInput(`https://gis.example.com/portal/home/item.html?id=${ID}`)).toMatchObject({
      kind: 'item',
      portalUrl: 'https://gis.example.com/portal',
    });
  });

  it('accepts bare item ids with a portal', () => {
    expect(describeInput(ID, 'https://gis.example.com/portal/')).toEqual({
      kind: 'item',
      itemId: ID,
      portalUrl: 'https://gis.example.com/portal',
    });
  });

  it('maps Developer Edition folders and JSON URLs to config URLs', () => {
    expect(describeInput('https://example.com/apps/myapp/')).toEqual({
      kind: 'config-url',
      url: 'https://example.com/apps/myapp/config.json',
    });
    expect(describeInput('https://example.com/apps/myapp/index.html')).toEqual({
      kind: 'config-url',
      url: 'https://example.com/apps/myapp/config.json',
    });
    expect(describeInput('https://example.com/a/config.json')).toEqual({
      kind: 'config-url',
      url: 'https://example.com/a/config.json',
    });
  });

  it('treats anything else as a local path', () => {
    expect(describeInput('./fixtures/app').kind).toBe('local');
  });
});

describe('describeInput with app folders', () => {
  it('accepts a folder without a final slash', () => {
    expect(describeInput('https://example.com/apps/myapp')).toEqual({
      kind: 'config-url',
      url: 'https://example.com/apps/myapp/config.json',
    });
  });
});
