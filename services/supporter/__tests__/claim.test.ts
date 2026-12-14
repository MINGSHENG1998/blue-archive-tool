import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CLAIM_SNOOZE_MS,
  CLAIM_STATE_KEY,
  isClaimSnoozed,
  claimEmailUrl,
  nextClaimCode,
  normalizeClaimCodes,
  pickClaimCode,
  redeemUrl,
  snoozeClaim,
} from '../claim';

jest.mock('@/firebaseConfig', () => ({ db: {} }));
jest.mock('firebase/firestore', () => ({ doc: jest.fn(), getDoc: jest.fn() }));

beforeEach(async () => { await AsyncStorage.clear(); });

describe('normalizeClaimCodes', () => {
  it('keeps trimmed alphanumeric codes, once each', () => {
    expect(normalizeClaimCodes({ codes: [' ABC123DEF ', 'ABC123DEF', 'XYZ789QRS'] })).toEqual(['ABC123DEF', 'XYZ789QRS']);
  });

  it('drops malformed entries and tolerates a missing or broken doc', () => {
    expect(normalizeClaimCodes({ codes: ['ok-not', 42, null, 'https://x', 'GOODCODE1'] })).toEqual(['GOODCODE1']);
    expect(normalizeClaimCodes({ codes: 'ABC' })).toEqual([]);
    expect(normalizeClaimCodes(undefined)).toEqual([]);
  });
});

describe('pickClaimCode', () => {
  it('starts at the install seed and walks forward, wrapping around', () => {
    const codes = ['A1111', 'B2222', 'C3333'];
    expect(pickClaimCode(codes, { seed: 4, attempts: 0 })).toBe('B2222');
    expect(pickClaimCode(codes, { seed: 4, attempts: 1 })).toBe('C3333');
    expect(pickClaimCode(codes, { seed: 4, attempts: 2 })).toBe('A1111');
  });

  it('returns null when there are no codes', () => {
    expect(pickClaimCode([], { seed: 0, attempts: 0 })).toBeNull();
  });
});

describe('nextClaimCode', () => {
  it('hands out a different code on each tap', async () => {
    const codes = ['A1111', 'B2222'];
    const first = await nextClaimCode(codes);
    const second = await nextClaimCode(codes);
    expect(codes).toContain(first);
    expect(codes).toContain(second);
    expect(second).not.toBe(first);
    expect(JSON.parse((await AsyncStorage.getItem(CLAIM_STATE_KEY))!).attempts).toBe(2);
  });

  it('does not count a tap when no code exists', async () => {
    expect(await nextClaimCode([])).toBeNull();
    expect(await AsyncStorage.getItem(CLAIM_STATE_KEY)).toBeNull();
  });
});

describe('snooze', () => {
  it('keeps the pop-up away for a day after Later', async () => {
    const now = 1_000_000_000_000;
    expect(await isClaimSnoozed(now)).toBe(false);
    await snoozeClaim(now);
    expect(await isClaimSnoozed(now + CLAIM_SNOOZE_MS - 1)).toBe(true);
    expect(await isClaimSnoozed(now + CLAIM_SNOOZE_MS)).toBe(false);
  });

  it('keeps the code rotation when snoozing, and the snooze when handing out codes', async () => {
    const codes = ['A1111', 'B2222'];
    const first = await nextClaimCode(codes);
    await snoozeClaim(5);
    const second = await nextClaimCode(codes);
    expect(second).not.toBe(first);
    expect(await isClaimSnoozed(6)).toBe(true);
  });
});

describe('urls', () => {
  it('builds the Play redeem link and the fallback email', () => {
    expect(redeemUrl('ABC123')).toBe('https://play.google.com/redeem?code=ABC123');
    expect(claimEmailUrl('Hi there', 'Order: ')).toBe('mailto:chillandcodestudio@gmail.com?subject=Hi%20there&body=Order%3A%20');
  });
});
