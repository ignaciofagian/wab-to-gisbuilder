import { describe, expect, it } from 'vitest';
import { ArcGisRequestError } from '../arcgis/client.ts';
import { convertInBrowser, isNetworkError } from './convert.ts';

describe('convertInBrowser', () => {
  it('refuses local paths', async () => {
    const response = await convertInBrowser({ type: 'convert', id: '1', input: './my-app' });
    expect(response).toMatchObject({ type: 'error', id: '1', network: false });
  });

  it('tells network and CORS failures apart from ArcGIS errors', () => {
    const blocked = new ArcGisRequestError('Request failed', 'https://x', undefined, {
      cause: new TypeError('Failed to fetch'),
    });
    expect(isNetworkError(blocked)).toBe(true);
    expect(isNetworkError(new ArcGisRequestError('Item not found', 'https://x', 400))).toBe(false);
    expect(isNetworkError(new Error('other'))).toBe(false);
  });
});
