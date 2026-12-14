import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  initConnection,
  endConnection,
  fetchProducts,
  getAvailablePurchases,
  requestPurchase,
  finishTransaction,
  purchaseUpdatedListener,
  purchaseErrorListener,
  type Purchase,
} from 'expo-iap';

// expo-iap reports cancellation as the OpenIAP code; the second value is the
// legacy react-native-iap code, kept so either shape is handled.
const CANCELLED_CODES = ['user-cancelled', 'E_USER_CANCELLED'];
const ALREADY_OWNED_CODES = ['already-owned', 'E_ALREADY_OWNED'];

export const TIP_SKUS = {
  SMALL: 'tip_kopi_ice',
  LARGE: 'tip_chicken_rice',
} as const;

type SkuValue = typeof TIP_SKUS[keyof typeof TIP_SKUS];

/**
 * How tips stay restorable and repeatable at once:
 * - The first tip of a size is a license: acknowledged, never consumed. Play
 *   keeps it on the Google account forever, so a reinstall or a new phone
 *   restores ad-free on launch.
 * - Once a size's license is owned, tipping that size again buys its repeat
 *   twin (same price), which is consumed so it can be bought any number of
 *   times.
 */
const LICENSE_SKUS: SkuValue[] = [TIP_SKUS.SMALL, TIP_SKUS.LARGE];
export const REPEAT_SKUS: Readonly<Record<SkuValue, string>> = {
  [TIP_SKUS.SMALL]: 'tip_kopi_ice_repeat',
  [TIP_SKUS.LARGE]: 'tip_chicken_rice_repeat',
};
const REPEAT_VALUES = Object.values(REPEAT_SKUS);
const ALL_PRODUCT_SKUS = [...LICENSE_SKUS, ...REPEAT_VALUES];
const STORAGE_KEY = '@isAdFree';

const isLicense = (id: string): id is SkuValue => LICENSE_SKUS.includes(id as SkuValue);
const isRepeat = (id: string) => REPEAT_VALUES.includes(id);
const isTip = (p: Purchase) => isLicense(p.productId) || isRepeat(p.productId);

const requestTip = (sku: string) =>
  requestPurchase({ request: { android: { skus: [sku] }, ios: { sku } }, type: 'inapp' });

// Licenses are acknowledged (Play refunds any left unacknowledged for 3 days,
// so every launch retries); a repeat tip left over from an interrupted flow is
// consumed. Failures never block ad-free.
async function settleTips(purchases: Purchase[]): Promise<void> {
  await Promise.allSettled(
    purchases.flatMap((p) => {
      if (isRepeat(p.productId)) return [finishTransaction({ purchase: p, isConsumable: true })];
      if (p.platform === 'android' && p.isAcknowledgedAndroid === true) return [];
      return [finishTransaction({ purchase: p, isConsumable: false })];
    })
  );
}

type PendingPurchase = {
  resolve: (result: 'success' | 'cancelled') => void;
  reject: (reason: string) => void;
  /** The tip size the user picked. */
  sku: SkuValue;
  /** Already switched to the repeat product after an "already owned" reply. */
  retried: boolean;
};

/**
 * Whether this Google account owns a kept tip license. 'unknown' until the
 * store answered; 'none' means the store answered and holds no license.
 */
export type LicenseStatus = 'unknown' | 'owned' | 'none';

export interface AdFreeHookResult {
  isAdFree: boolean;
  licenseStatus: LicenseStatus;
  /** False until the cached purchase flag has been read. */
  settled: boolean;
  /** Store-localized prices by tip size. Missing entries mean the store is unavailable. */
  productPrices?: Readonly<Record<string, string>>;
  purchaseTip: (sku: string) => Promise<'success' | 'cancelled'>;
  restorePurchase: () => Promise<'success' | 'not_found'>;
}

export function useAdFree(): AdFreeHookResult {
  const [isAdFree, setIsAdFree] = useState(false);
  const [settled, setSettled] = useState(false);
  /** Store-localized prices by product ID, licenses and repeat twins alike. */
  const [storePrices, setStorePrices] = useState<Record<string, string>>({});
  /** The store answered a purchase query at least once. */
  const [storeChecked, setStoreChecked] = useState(false);
  const [owned, setOwned] = useState<readonly string[]>([]);
  const pendingRef = useRef<PendingPurchase | null>(null);
  /** Licenses this Google account owns, so a repeat tip buys the repeat twin. */
  const ownedRef = useRef<Set<string>>(new Set());

  const addOwned = useCallback((sku: string) => {
    if (ownedRef.current.has(sku)) return;
    ownedRef.current.add(sku);
    setOwned([...ownedRef.current]);
  }, []);

  const markAdFree = useCallback(async () => {
    setIsAdFree(true);
    await AsyncStorage.setItem(STORAGE_KEY, 'true');
  }, []);

  /** Records owned licenses, turns ads off and settles. True if any tip was found. */
  const recover = useCallback(async (purchases: Purchase[]): Promise<boolean> => {
    const tips = purchases.filter(isTip);
    tips.forEach((p) => { if (isLicense(p.productId)) addOwned(p.productId); });
    setStoreChecked(true);
    if (tips.length === 0) return false;
    await markAdFree();
    await settleTips(tips);
    return true;
  }, [markAdFree, addOwned]);

  useEffect(() => {
    let mounted = true;

    const init = async () => {
      const cached = await AsyncStorage.getItem(STORAGE_KEY);
      if (!mounted) return;
      if (cached === 'true') setIsAdFree(true);
      setSettled(true);

      await initConnection();
      if (!mounted) return;

      // Prices are presentation only: a store lookup failure must not stop
      // recovery of existing purchases or change transaction handling.
      try {
        const products = await fetchProducts({ skus: ALL_PRODUCT_SKUS, type: 'inapp' });
        if (mounted && Array.isArray(products)) {
          setStorePrices(Object.fromEntries(products.filter((p) => p.displayPrice).map((p) => [p.id, p.displayPrice])));
        }
      } catch { /* The sheet falls back to its localized store-price label. */ }
      if (!mounted) return;

      // Play keeps licenses forever, so this restores ad-free on its own after
      // a reinstall, a data clear or on a new phone.
      const purchases = await getAvailablePurchases();
      if (!mounted) return;
      await recover(purchases);
    };

    init().catch(console.warn);

    const purchaseSub = purchaseUpdatedListener(async (purchase) => {
      // purchaseToken is optional on this version; transactionReceipt is the
      // cross-platform fallback.
      if (purchase.purchaseToken ?? purchase.transactionReceipt) {
        try {
          await finishTransaction({ purchase, isConsumable: isRepeat(purchase.productId) });
          if (isLicense(purchase.productId)) addOwned(purchase.productId);
          await markAdFree();
          pendingRef.current?.resolve('success');
        } catch (err: any) {
          // Without this the promise never settles and the user is locked out
          // of retrying a purchase they may already have paid for.
          pendingRef.current?.reject(err?.message ?? 'Could not finish purchase');
        }
        pendingRef.current = null;
      }
    });

    const errorSub = purchaseErrorListener((error: any) => {
      const pending = pendingRef.current;
      if (pending && !pending.retried && ALREADY_OWNED_CODES.includes(error.code)) {
        // The owned list was stale (e.g. store lookup failed at launch): the
        // license is owned, so tip again through its repeat twin.
        addOwned(pending.sku);
        markAdFree().catch(() => {});
        pending.retried = true;
        requestTip(REPEAT_SKUS[pending.sku]).catch((err: Error) => {
          if (pendingRef.current === pending) pendingRef.current = null;
          pending.reject(err?.message ?? 'Request failed');
        });
        return;
      }
      if (CANCELLED_CODES.includes(error.code)) {
        pending?.resolve('cancelled');
      } else {
        pending?.reject(error.message ?? 'Purchase failed');
      }
      pendingRef.current = null;
    });

    // A promo code redeemed in the Play Store, or a purchase finished while the
    // app was in the background, only shows up in a fresh query. Play also
    // refunds anything left unacknowledged for 3 days, so check on every return.
    let lastCheck = 0;
    const appStateSub = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || pendingRef.current || Date.now() - lastCheck < 5000) return;
      lastCheck = Date.now();
      getAvailablePurchases()
        .then((purchases) => (mounted ? recover(purchases) : false))
        .catch(() => {});
    });

    return () => {
      mounted = false;
      pendingRef.current?.resolve('cancelled'); // drain in-flight purchase promise
      pendingRef.current = null;
      purchaseSub.remove();
      errorSub.remove();
      appStateSub.remove();
      endConnection();
    };
  }, [markAdFree, recover, addOwned]);

  const purchaseTip = useCallback(
    (sku: string): Promise<'success' | 'cancelled'> => {
      if (pendingRef.current) {
        return Promise.reject('Purchase already in progress');
      }
      if (!isLicense(sku)) {
        return Promise.reject('Unknown tip');
      }
      const target = ownedRef.current.has(sku) ? REPEAT_SKUS[sku] : sku;
      return new Promise((resolve, reject) => {
        const pending: PendingPurchase = { resolve, reject, sku, retried: false };
        pendingRef.current = pending;
        requestTip(target).catch((err: Error) => {
          if (pendingRef.current === pending) pendingRef.current = null;
          reject(err?.message ?? 'Request failed');
        });
      });
    },
    []
  );

  const restorePurchase = useCallback(async (): Promise<'success' | 'not_found'> => {
    const purchases = await getAvailablePurchases();
    return (await recover(purchases)) ? 'success' : 'not_found';
  }, [recover]);

  // Each size shows the price of what a tap would buy: the repeat twin once
  // its license is owned (its local prices can differ slightly).
  const productPrices = useMemo(() => {
    const prices: Record<string, string> = {};
    LICENSE_SKUS.forEach((sku) => {
      const repeat = REPEAT_SKUS[sku];
      const price = owned.includes(sku)
        ? storePrices[repeat] ?? storePrices[sku]
        : storePrices[sku] ?? storePrices[repeat];
      if (price) prices[sku] = price;
    });
    return prices;
  }, [owned, storePrices]);

  const licenseStatus: LicenseStatus = owned.length > 0 ? 'owned' : storeChecked ? 'none' : 'unknown';

  return { isAdFree, licenseStatus, settled, productPrices, purchaseTip, restorePurchase };
}
