import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertAllowedUrl,
  BlockedRequestError,
  createGuardedFetch,
  isBlockedAddress,
} from './network-guard.ts';

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    'not-an-ip',
  ])('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '52.1.2.3', '::ffff:8.8.8.8', '2606:4700:4700::1111'])('allows %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe('assertAllowedUrl', () => {
  it('rejects non-http protocols', () => {
    expect(() => assertAllowedUrl(new URL('file:///etc/passwd'))).toThrow(BlockedRequestError);
    expect(() => assertAllowedUrl(new URL('ftp://example.com/x'))).toThrow(BlockedRequestError);
  });

  it('rejects literal private addresses unless allowed', () => {
    expect(() => assertAllowedUrl(new URL('http://127.0.0.1:8080/'))).toThrow(BlockedRequestError);
    expect(() => assertAllowedUrl(new URL('http://[::1]/'))).toThrow(BlockedRequestError);
    expect(() => assertAllowedUrl(new URL('http://169.254.169.254/latest'))).toThrow(BlockedRequestError);
    expect(() => assertAllowedUrl(new URL('http://127.0.0.1/'), { allowPrivateNetwork: true })).not.toThrow();
  });

  it('enforces the host allowlist', () => {
    const options = { allowedHosts: ['www.arcgis.com', '*.arcgis.com', 'gis.example.com'] };
    expect(() => assertAllowedUrl(new URL('https://services.arcgis.com/x'), options)).not.toThrow();
    expect(() => assertAllowedUrl(new URL('https://GIS.example.com/portal'), options)).not.toThrow();
    expect(() => assertAllowedUrl(new URL('https://evil.example.com/'), options)).toThrow(
      BlockedRequestError,
    );
  });
});

describe('createGuardedFetch', () => {
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  it('refuses to connect to a host name that resolves to a loopback address', async () => {
    server = createServer((_, response) => response.end('{}'));
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await expect(createGuardedFetch()(`http://localhost:${port}/`)).rejects.toThrow(BlockedRequestError);
  });

  it('checks every redirect hop', async () => {
    server = createServer((_request, response) => {
      response.statusCode = 302;
      response.setHeader('Location', 'http://169.254.169.254/latest/meta-data/');
      response.end();
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    // Without the private-network exception the literal loopback address is refused before connecting.
    const guarded = createGuardedFetch({ allowPrivateNetwork: false });
    await expect(guarded(`http://127.0.0.1:${port}/`)).rejects.toThrow(BlockedRequestError);
    const permissive = createGuardedFetch({ allowPrivateNetwork: true, allowedHosts: ['127.0.0.1'] });
    await expect(permissive(`http://127.0.0.1:${port}/`)).rejects.toThrow(/allowed portals/);
  });
});
