import { renderHook, act } from '@testing-library/react-native';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAdFree, TIP_SKUS, REPEAT_SKUS } from '../useAdFree';

// Mock AsyncStorage
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
}));

// Mock expo-iap
jest.mock('expo-iap', () => ({
  __esModule: true,
  initConnection: jest.fn().mockResolvedValue(true),
  endConnection: jest.fn(),
  fetchProducts: jest.fn().mockResolvedValue([]),
  getAvailablePurchases: jest.fn(),
  requestPurchase: jest.fn(),
  finishTransaction: jest.fn().mockResolvedValue(undefined),
  purchaseUpdatedListener: jest.fn(),
  purchaseErrorListener: jest.fn(),
}));

import * as RNIap from 'expo-iap';

const mockGetAvailablePurchases = RNIap.getAvailablePurchases as jest.Mock;
const mockPurchaseUpdatedListener = RNIap.purchaseUpdatedListener as jest.Mock;
const mockPurchaseErrorListener = RNIap.purchaseErrorListener as jest.Mock;

const mockRequestPurchase = RNIap.requestPurchase as jest.Mock;
const lastRequestedSku = () => mockRequestPurchase.mock.calls.at(-1)?.[0]?.request?.android?.skus?.[0];

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAvailablePurchases.mockResolvedValue([]);
  (RNIap.fetchProducts as jest.Mock).mockResolvedValue([]);
  mockPurchaseUpdatedListener.mockReturnValue({ remove: jest.fn() });
  mockPurchaseErrorListener.mockReturnValue({ remove: jest.fn() });
  // Return a never-settling promise so listener callbacks control resolution
  mockRequestPurchase.mockReturnValue(new Promise(() => {}));
  (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
  (AsyncStorage.setItem as jest.Mock).mockResolvedValue(undefined);
});

describe('useAdFree', () => {
  it('starts with isAdFree=false when AsyncStorage is empty', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    const { result } = renderHook(() => useAdFree());
    expect(result.current.isAdFree).toBe(false);
    await act(async () => {});
  });

  it('is settled once the cached purchase flag was read', async () => {
    const { result } = renderHook(() => useAdFree());
    expect(result.current.settled).toBe(false);
    await act(async () => {});
    expect(result.current.settled).toBe(true);
  });

  it('exposes store-localized price labels', async () => {
    (RNIap.fetchProducts as jest.Mock).mockResolvedValue([{id:TIP_SKUS.SMALL,displayPrice:'RM 4.90'}]);
    const {result} = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.productPrices?.[TIP_SKUS.SMALL]).toBe('RM 4.90');
  });

  it('continues purchase recovery when price fetching fails', async () => {
    (RNIap.fetchProducts as jest.Mock).mockRejectedValue(new Error('store unavailable'));
    mockGetAvailablePurchases.mockResolvedValue([{productId:TIP_SKUS.SMALL,purchaseToken:'receipt'}]);
    const {result} = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.productPrices).toEqual({});
    expect(result.current.isAdFree).toBe(true);
  });

  it('sets isAdFree=true immediately when AsyncStorage cache is "true"', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue('true');
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.isAdFree).toBe(true);
  });

  it('sets isAdFree=true when getAvailablePurchases returns a matching SKU', async () => {
    mockGetAvailablePurchases.mockResolvedValue([
      { productId: TIP_SKUS.SMALL, purchaseToken: 'receipt' },
    ]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.isAdFree).toBe(true);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('@isAdFree', 'true');
  });

  it('acknowledges owned tips instead of consuming them, so Play keeps them restorable', async () => {
    const purchase = { platform: 'android', productId: TIP_SKUS.SMALL, purchaseToken: 'receipt', isAcknowledgedAndroid: false };
    mockGetAvailablePurchases.mockResolvedValue([purchase]);
    renderHook(() => useAdFree());
    await act(async () => {});
    expect(RNIap.finishTransaction).toHaveBeenCalledWith({ purchase, isConsumable: false });
    expect(RNIap.finishTransaction).not.toHaveBeenCalledWith(expect.objectContaining({ isConsumable: true }));
  });

  it('skips tips Play already acknowledged', async () => {
    mockGetAvailablePurchases.mockResolvedValue([
      { platform: 'android', productId: TIP_SKUS.LARGE, purchaseToken: 'receipt', isAcknowledgedAndroid: true },
    ]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.isAdFree).toBe(true);
    expect(RNIap.finishTransaction).not.toHaveBeenCalled();
  });

  it('stays ad-free when acknowledging fails', async () => {
    (RNIap.finishTransaction as jest.Mock).mockRejectedValueOnce(new Error('billing unavailable'));
    mockGetAvailablePurchases.mockResolvedValue([
      { platform: 'android', productId: TIP_SKUS.SMALL, purchaseToken: 'receipt', isAcknowledgedAndroid: false },
    ]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.isAdFree).toBe(true);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('@isAdFree', 'true');
  });

  it('restorePurchase returns "not_found" when no matching purchase exists', async () => {
    mockGetAvailablePurchases.mockResolvedValue([]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.restorePurchase();
    });
    expect(outcome).toBe('not_found');
    expect(result.current.isAdFree).toBe(false);
  });

  it('restorePurchase returns "success" and sets isAdFree when a matching purchase is found', async () => {
    mockGetAvailablePurchases
      .mockResolvedValueOnce([]) // called on init
      .mockResolvedValueOnce([{ productId: TIP_SKUS.LARGE }]); // called on restore
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.restorePurchase();
    });
    expect(outcome).toBe('success');
    expect(result.current.isAdFree).toBe(true);
  });
});

describe('license and repeat tips', () => {
  it('buys the license when the user does not own it yet', async () => {
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    act(() => { result.current.purchaseTip(TIP_SKUS.SMALL); });
    expect(lastRequestedSku()).toBe(TIP_SKUS.SMALL);
  });

  it('buys the repeat product once the license is owned', async () => {
    mockGetAvailablePurchases.mockResolvedValue([
      { platform: 'android', productId: TIP_SKUS.SMALL, purchaseToken: 'r', isAcknowledgedAndroid: true },
    ]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    act(() => { result.current.purchaseTip(TIP_SKUS.SMALL); });
    expect(lastRequestedSku()).toBe(REPEAT_SKUS[TIP_SKUS.SMALL]);
  });

  it('keeps a bought license and consumes a bought repeat tip', async () => {
    let capturedPurchaseCallback: ((purchase: any) => void) | null = null;
    mockPurchaseUpdatedListener.mockImplementation((cb: any) => {
      capturedPurchaseCallback = cb;
      return { remove: jest.fn() };
    });
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});

    const license = { productId: TIP_SKUS.LARGE, purchaseToken: 'a' };
    await act(async () => {
      const promise = result.current.purchaseTip(TIP_SKUS.LARGE);
      capturedPurchaseCallback?.(license);
      await promise;
    });
    expect(RNIap.finishTransaction).toHaveBeenLastCalledWith({ purchase: license, isConsumable: false });

    const repeat = { productId: REPEAT_SKUS[TIP_SKUS.LARGE], purchaseToken: 'b' };
    await act(async () => {
      const promise = result.current.purchaseTip(TIP_SKUS.LARGE);
      expect(lastRequestedSku()).toBe(REPEAT_SKUS[TIP_SKUS.LARGE]);
      capturedPurchaseCallback?.(repeat);
      await promise;
    });
    expect(RNIap.finishTransaction).toHaveBeenLastCalledWith({ purchase: repeat, isConsumable: true });
  });

  it('consumes a repeat tip left over from an interrupted purchase', async () => {
    const leftover = { platform: 'android', productId: REPEAT_SKUS[TIP_SKUS.SMALL], purchaseToken: 'x' };
    mockGetAvailablePurchases.mockResolvedValue([leftover]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(RNIap.finishTransaction).toHaveBeenCalledWith({ purchase: leftover, isConsumable: true });
    expect(result.current.isAdFree).toBe(true);
  });

  it('shows the repeat price when the license price is missing', async () => {
    (RNIap.fetchProducts as jest.Mock).mockResolvedValue([
      { id: REPEAT_SKUS[TIP_SKUS.LARGE], displayPrice: 'RM 9.90' },
    ]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.productPrices?.[TIP_SKUS.LARGE]).toBe('RM 9.90');
  });
});

describe('license status', () => {
  it('is unknown until the store answers, then none when it holds no license', async () => {
    const { result } = renderHook(() => useAdFree());
    expect(result.current.licenseStatus).toBe('unknown');
    await act(async () => {});
    expect(result.current.licenseStatus).toBe('none');
  });

  it('stays unknown when the store query fails', async () => {
    mockGetAvailablePurchases.mockRejectedValue(new Error('offline'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.licenseStatus).toBe('unknown');
    warn.mockRestore();
  });

  it('is owned when the account holds a license', async () => {
    mockGetAvailablePurchases.mockResolvedValue([
      { platform: 'android', productId: TIP_SKUS.SMALL, purchaseToken: 'r', isAcknowledgedAndroid: true },
    ]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.licenseStatus).toBe('owned');
  });

  it('picks up a license redeemed in the Play Store when the app comes back', async () => {
    let onChange: ((state: string) => void) | undefined;
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, cb: any) => {
      onChange = cb;
      return { remove: jest.fn() } as any;
    });
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.licenseStatus).toBe('none');

    const redeemed = { platform: 'android', productId: TIP_SKUS.SMALL, purchaseToken: 'promo', isAcknowledgedAndroid: false };
    mockGetAvailablePurchases.mockResolvedValue([redeemed]);
    await act(async () => { onChange?.('active'); });

    expect(result.current.licenseStatus).toBe('owned');
    expect(result.current.isAdFree).toBe(true);
    expect(RNIap.finishTransaction).toHaveBeenCalledWith({ purchase: redeemed, isConsumable: false });
    // AppState.addEventListener is itself a jest-expo mock: restoring would
    // strip its return value, so hand back a plain subscription instead.
    spy.mockImplementation(() => ({ remove: jest.fn() }) as any);
  });

  it('shows the repeat price for a size whose license is owned', async () => {
    (RNIap.fetchProducts as jest.Mock).mockResolvedValue([
      { id: TIP_SKUS.SMALL, displayPrice: 'RM 12.90' },
      { id: REPEAT_SKUS[TIP_SKUS.SMALL], displayPrice: 'RM 12.99' },
      { id: TIP_SKUS.LARGE, displayPrice: 'RM 25.90' },
      { id: REPEAT_SKUS[TIP_SKUS.LARGE], displayPrice: 'RM 25.99' },
    ]);
    mockGetAvailablePurchases.mockResolvedValue([
      { platform: 'android', productId: TIP_SKUS.SMALL, purchaseToken: 'r', isAcknowledgedAndroid: true },
    ]);
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});
    expect(result.current.productPrices).toEqual({ [TIP_SKUS.SMALL]: 'RM 12.99', [TIP_SKUS.LARGE]: 'RM 25.90' });
  });
});

describe('purchaseTip', () => {
  it('resolves "success" when purchaseUpdatedListener fires with a receipt', async () => {
    let capturedPurchaseCallback: ((purchase: any) => void) | null = null;
    const mockRNIap = require('expo-iap');
    mockRNIap.purchaseUpdatedListener.mockImplementation((cb: any) => {
      capturedPurchaseCallback = cb;
      return { remove: jest.fn() };
    });

    const { result } = renderHook(() => useAdFree());
    await act(async () => {});

    let outcome: string | undefined;
    await act(async () => {
      const promise = result.current.purchaseTip('tip_kopi_ice');
      // simulate the purchase completing
      capturedPurchaseCallback?.({ purchaseToken: 'receipt123', productId: 'tip_kopi_ice' });
      outcome = await promise;
    });

    expect(outcome).toBe('success');
    expect(result.current.isAdFree).toBe(true);
    expect(RNIap.finishTransaction).toHaveBeenCalledWith({
      purchase: { purchaseToken: 'receipt123', productId: 'tip_kopi_ice' },
      isConsumable: false,
    });
  });

  it('resolves "cancelled" when purchaseErrorListener fires with E_USER_CANCELLED', async () => {
    let capturedErrorCallback: ((error: any) => void) | null = null;
    const mockRNIap = require('expo-iap');
    mockRNIap.purchaseErrorListener.mockImplementation((cb: any) => {
      capturedErrorCallback = cb;
      return { remove: jest.fn() };
    });

    const { result } = renderHook(() => useAdFree());
    await act(async () => {});

    let outcome: string | undefined;
    await act(async () => {
      const promise = result.current.purchaseTip('tip_kopi_ice');
      capturedErrorCallback?.({ code: 'E_USER_CANCELLED', message: 'cancelled' });
      outcome = await promise;
    });

    expect(outcome).toBe('cancelled');
  });

  it('switches to the repeat product when Play says the license is already owned', async () => {
    let capturedErrorCallback: ((error: any) => void) | null = null;
    let capturedPurchaseCallback: ((purchase: any) => void) | null = null;
    (RNIap.purchaseErrorListener as jest.Mock).mockImplementation((cb: any) => {
      capturedErrorCallback = cb;
      return { remove: jest.fn() };
    });
    mockPurchaseUpdatedListener.mockImplementation((cb: any) => {
      capturedPurchaseCallback = cb;
      return { remove: jest.fn() };
    });

    const { result } = renderHook(() => useAdFree());
    await act(async () => {});

    let outcome: string | undefined;
    await act(async () => {
      const promise = result.current.purchaseTip(TIP_SKUS.SMALL);
      capturedErrorCallback?.({ code: 'E_ALREADY_OWNED', message: 'already owned' });
      expect(lastRequestedSku()).toBe(REPEAT_SKUS[TIP_SKUS.SMALL]);
      capturedPurchaseCallback?.({ productId: REPEAT_SKUS[TIP_SKUS.SMALL], purchaseToken: 'r2' });
      outcome = await promise;
    });

    expect(outcome).toBe('success');
    expect(result.current.isAdFree).toBe(true);
  });

  it('rejects when purchaseErrorListener fires with a non-cancellation error', async () => {
    let capturedErrorCallback: ((error: any) => void) | null = null;
    const mockRNIap = require('expo-iap');
    mockRNIap.purchaseErrorListener.mockImplementation((cb: any) => {
      capturedErrorCallback = cb;
      return { remove: jest.fn() };
    });

    const { result } = renderHook(() => useAdFree());
    await act(async () => {});

    let error: string | undefined;
    await act(async () => {
      const promise = result.current.purchaseTip('tip_kopi_ice').catch((e) => {
        error = e;
      });
      capturedErrorCallback?.({ code: 'E_UNKNOWN', message: 'something went wrong' });
      await promise;
    });

    expect(error).toBe('something went wrong');
  });

  it('rejects immediately if called while another purchase is in progress', async () => {
    const { result } = renderHook(() => useAdFree());
    await act(async () => {});

    let error: string | undefined;
    await act(async () => {
      // Start first purchase (never resolves in this test)
      result.current.purchaseTip('tip_kopi_ice');
      // Second call should reject immediately
      await result.current.purchaseTip('tip_chicken_rice').catch((e) => {
        error = e;
      });
    });

    expect(error).toBe('Purchase already in progress');
  });
});
