import { describe, expect, it } from 'vitest';
import { FakeArcGisClient } from '../test-utils.ts';
import { RemoteAppLocation } from './app-location.ts';

const PORTAL = 'https://gis.example.com/portal';
const ITEM_ID = '0123456789abcdef0123456789abcdef';

describe('RemoteAppLocation', () => {
  it('replaces ${itemId} in resource paths of hosted apps', () => {
    const location = new RemoteAppLocation(`${PORTAL}/apps/webappviewer/`, new FakeArcGisClient(), {
      itemId: ITEM_ID,
    });
    expect(
      location.resolveUrl(`${PORTAL}/sharing/rest/content/items/\${itemId}/resources/inConfig/logo.png`),
    ).toBe(`${PORTAL}/sharing/rest/content/items/${ITEM_ID}/resources/inConfig/logo.png`);
  });

  it('resolves app-relative paths against the app folder', () => {
    const location = new RemoteAppLocation('https://example.com/apps/myapp', new FakeArcGisClient());
    expect(location.resolveUrl('${appPath}/images/logo.png')).toBe(
      'https://example.com/apps/myapp/images/logo.png',
    );
    expect(location.resolveUrl('//cdn.example.com/logo.png')).toBe('https://cdn.example.com/logo.png');
  });

  it('does not return links with unresolved placeholders', () => {
    const location = new RemoteAppLocation('https://example.com/apps/myapp/', new FakeArcGisClient());
    expect(location.resolveUrl('https://example.com/items/${itemId}/logo.png')).toBeUndefined();
  });
});
