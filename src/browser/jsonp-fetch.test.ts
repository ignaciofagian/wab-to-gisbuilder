import { describe, expect, it, vi } from 'vitest';
import { createJsonpFetch, jsonpEligible } from './jsonp-fetch.ts';

const blocked = () => Promise.reject(new TypeError('Failed to fetch'));

describe('jsonpEligible', () => {
  it('accepts token-less f=json requests only', () => {
    expect(jsonpEligible(new URL('https://gis.example.com/portal/sharing/rest/content/items/1?f=json'))).toBe(
      true,
    );
    expect(jsonpEligible(new URL('https://gis.example.com/a?f=json&token=secret'))).toBe(false);
    expect(jsonpEligible(new URL('https://gis.example.com/style.json'))).toBe(false);
    expect(jsonpEligible(new URL('https://gis.example.com/a?f=pjson'))).toBe(false);
  });
});

describe('createJsonpFetch', () => {
  it('retries blocked requests with JSONP and remembers the host', async () => {
    const loadJsonp = vi.fn().mockResolvedValue({ title: 'Map' });
    const { fetch, hosts } = createJsonpFetch(loadJsonp, blocked);
    const response = await fetch('https://gis.example.com/portal/sharing/rest/content/items/1?f=json');
    await expect(response.json()).resolves.toEqual({ title: 'Map' });
    expect(hosts).toEqual(new Set(['gis.example.com']));
  });

  it('never sends tokens through JSONP', async () => {
    const loadJsonp = vi.fn();
    const { fetch } = createJsonpFetch(loadJsonp, blocked);
    await expect(fetch('https://gis.example.com/a?f=json&token=secret')).rejects.toThrow(TypeError);
    expect(loadJsonp).not.toHaveBeenCalled();
  });

  it('keeps the original error when JSONP also fails', async () => {
    const { fetch, hosts } = createJsonpFetch(() => Promise.reject(new Error('no')), blocked);
    await expect(fetch('https://gis.example.com/a?f=json')).rejects.toThrow('Failed to fetch');
    expect(hosts.size).toBe(0);
  });

  it('leaves HTTP errors alone', async () => {
    const loadJsonp = vi.fn();
    const { fetch } = createJsonpFetch(loadJsonp, () => Promise.resolve(new Response('', { status: 404 })));
    expect((await fetch('https://gis.example.com/a?f=json')).status).toBe(404);
    expect(loadJsonp).not.toHaveBeenCalled();
  });
});
