import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { AdFreeContext, type AdFreeState } from '@/contexts/ad-free-context';
import { supportStrings } from '@/constants/strings/support';
import { SupporterClaimSheet } from '../SupporterClaimSheet';

jest.mock('expo-iap', () => ({}));
jest.mock('@/firebaseConfig', () => ({ db: {} }));
jest.mock('firebase/firestore', () => ({ doc: jest.fn(), getDoc: jest.fn() }));
jest.mock('@/hooks/useColors', () => ({ useColors: () => jest.requireActual('@/constants/theme').THEMES.baBlue.tokens }));
jest.mock('@/components/schale/Icon', () => ({ Icon: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/services/supporter/claim', () => ({
  ...jest.requireActual('@/services/supporter/claim'),
  fetchClaimCodes: jest.fn(),
  nextClaimCode: jest.fn(),
  isClaimSnoozed: jest.fn(),
  snoozeClaim: jest.fn(),
}));

import { fetchClaimCodes, isClaimSnoozed, nextClaimCode, snoozeClaim } from '@/services/supporter/claim';

const en = supportStrings.en;
const state = (over: Partial<AdFreeState>): AdFreeState => ({
  isAdFree: true,
  hasTipped: true,
  licenseStatus: 'none',
  needsLicenseClaim: true,
  passUntil: 0,
  settled: true,
  grantPass: jest.fn(),
  purchaseTip: jest.fn(),
  restorePurchase: jest.fn(),
  ...over,
});
const tree = (value: AdFreeState) => <AdFreeContext.Provider value={value}><SupporterClaimSheet /></AdFreeContext.Provider>;
const show = async (value: AdFreeState) => {
  const screen = render(tree(value));
  await act(async () => {});
  return screen;
};

let openURL: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  (fetchClaimCodes as jest.Mock).mockResolvedValue(['CODE1111', 'CODE2222']);
  (nextClaimCode as jest.Mock).mockResolvedValue('CODE2222');
  (isClaimSnoozed as jest.Mock).mockResolvedValue(false);
  (snoozeClaim as jest.Mock).mockResolvedValue(undefined);
});

describe('SupporterClaimSheet', () => {
  it('pops up for an earlier supporter whose account holds no license', async () => {
    const screen = await show(state({}));
    expect(screen.getByText(en.claimTitle)).toBeTruthy();
    expect(screen.getByText(en.claimBody)).toBeTruthy();
  });

  it('never pops up once the license is on the account', async () => {
    const screen = await show(state({ needsLicenseClaim: false, licenseStatus: 'owned' }));
    expect(screen.queryByText(en.claimTitle)).toBeNull();
    expect(isClaimSnoozed).not.toHaveBeenCalled();
  });

  it('stays closed while snoozed', async () => {
    (isClaimSnoozed as jest.Mock).mockResolvedValue(true);
    const screen = await show(state({}));
    expect(screen.queryByText(en.claimTitle)).toBeNull();
  });

  it('opens Play with a code, then confirms once the license lands and does not snooze', async () => {
    const screen = await show(state({}));
    await act(async () => { fireEvent.press(screen.getByText(en.claimButton)); });
    expect(openURL).toHaveBeenCalledWith('https://play.google.com/redeem?code=CODE2222');
    expect(screen.getByText(en.claimPending)).toBeTruthy();

    screen.rerender(tree(state({ needsLicenseClaim: false, licenseStatus: 'owned' })));
    expect(screen.getByText(en.claimDoneTitle)).toBeTruthy();
    fireEvent.press(screen.getByText(en.claimDismiss));
    expect(screen.queryByText(en.claimDoneTitle)).toBeNull();
    expect(snoozeClaim).not.toHaveBeenCalled();
  });

  it('offers the email fallback when no code is available', async () => {
    (nextClaimCode as jest.Mock).mockResolvedValue(null);
    const screen = await show(state({}));
    await act(async () => { fireEvent.press(screen.getByText(en.claimButton)); });
    expect(screen.getByText(en.claimNoCode)).toBeTruthy();
    fireEvent.press(screen.getByText(en.claimContact));
    expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/^mailto:chillandcodestudio@gmail\.com\?subject=/));
  });

  it('snoozes for a day on Later', async () => {
    const screen = await show(state({}));
    fireEvent.press(screen.getByText(en.claimLater));
    expect(screen.queryByText(en.claimTitle)).toBeNull();
    expect(snoozeClaim).toHaveBeenCalledTimes(1);
  });
});
