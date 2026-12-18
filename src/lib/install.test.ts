import { describe, expect, it } from 'vitest';
import { bannerSnoozed, detectPlatform, snoozeBanner } from './install';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  whatsappAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-A146B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
  instagramIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

describe('detectPlatform', () => {
  it('iPhone Safari', () => expect(detectPlatform(UA.iphone, 5)).toEqual({ ios: true, android: false, inApp: false, mobile: true }));
  it('iPad that reports itself as a Mac', () => expect(detectPlatform(UA.ipad, 5).ios).toBe(true));
  it('a real Mac is not iOS', () => expect(detectPlatform(UA.ipad, 0).ios).toBe(false));
  it('Android Chrome', () => expect(detectPlatform(UA.android, 5)).toEqual({ ios: false, android: true, inApp: false, mobile: true }));
  it('Android in-app browser (WebView)', () => expect(detectPlatform(UA.whatsappAndroid, 5).inApp).toBe(true));
  it('Instagram on iPhone', () => expect(detectPlatform(UA.instagramIos, 5).inApp).toBe(true));
  it('desktop Chrome', () => expect(detectPlatform(UA.desktop, 0).mobile).toBe(false));
});

describe('banner snooze', () => {
  const store = new Map<string, string>();
  globalThis.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;
  it('hides for two weeks, then comes back', () => {
    const now = Date.UTC(2026, 11, 18);
    expect(bannerSnoozed(now)).toBe(false);
    snoozeBanner(14, now);
    expect(bannerSnoozed(now + 13 * 864e5)).toBe(true);
    expect(bannerSnoozed(now + 15 * 864e5)).toBe(false);
  });
});
