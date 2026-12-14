// TEMPORARY: see services/supporter/claim.ts for when to remove this.
import { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { BottomSheet, SignalButton } from '@/components/schale';
import { useStrings } from '@/constants/strings/define';
import { supportStrings } from '@/constants/strings/support';
import { useType } from '@/constants/typography';
import { useAdFreeContext } from '@/contexts/ad-free-context';
import { useColors } from '@/hooks/useColors';
import {
  claimEmailUrl,
  fetchClaimCodes,
  isClaimSnoozed,
  nextClaimCode,
  redeemUrl,
  snoozeClaim,
} from '@/services/supporter/claim';

type Phase = 'idle' | 'pending' | 'noCode' | 'done';

/**
 * Pop-up for people who tipped on a build that consumed tips: ad-free now
 * lives on the Google account, and a free promo code moves theirs over.
 *
 * Shows only while this phone has ad-free from a tip but the Google account
 * holds no license, so once the code is redeemed it never shows again, on this
 * phone or any other. "Later" (or closing it) keeps it away for a day.
 */
export function SupporterClaimSheet() {
  const c = useColors();
  const type = useType();
  const s = useStrings(supportStrings);
  const ad = useAdFreeContext();
  const [phase, setPhase] = useState<Phase>('idle');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  const codes = useRef<string[] | null>(null);

  // Read the snooze only for the few phones that need the claim.
  useEffect(() => {
    if (!ad.needsLicenseClaim || ready) return;
    let alive = true;
    void isClaimSnoozed(Date.now()).then(snoozed => {
      if (!alive) return;
      if (snoozed) setClosed(true);
      setReady(true);
    });
    return () => { alive = false; };
  }, [ad.needsLicenseClaim, ready]);

  // The redeemed license showed up after the trip to Play.
  useEffect(() => {
    if (ad.licenseStatus === 'owned' && phase === 'pending') setPhase('done');
  }, [ad.licenseStatus, phase]);

  const visible = !closed && (phase === 'done' || (ready && ad.needsLicenseClaim));

  const close = () => {
    setClosed(true);
    if (phase !== 'done') void snoozeClaim(Date.now());
  };

  const claim = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!codes.current?.length) codes.current = await fetchClaimCodes();
      const code = await nextClaimCode(codes.current);
      if (!code) { setPhase('noCode'); return; }
      await Linking.openURL(redeemUrl(code));
      setPhase('pending');
    } catch {
      setPhase('noCode');
    } finally {
      setBusy(false);
    }
  };
  const contact = () => { void Linking.openURL(claimEmailUrl(s.claimEmailSubject, s.claimEmailBody)).catch(() => {}); };

  const body = [type.body, { color: c.textSecondary }];
  const note = [type.caption, { color: c.textSecondary, marginTop: 12 }];

  return <BottomSheet visible={visible} onClose={close} title={phase === 'done' ? s.claimDoneTitle : s.claimTitle}>
    {phase === 'done' ? <>
      <Text style={body}>{s.claimDoneBody}</Text>
      <View style={styles.actions}>
        <SignalButton label={s.claimDismiss} onPress={close} />
      </View>
    </> : <>
      <Text style={[type.labelCaps, { color: c.primaryInk, marginBottom: 8 }]}>{s.claimLabel}</Text>
      <Text style={body}>{s.claimBody}</Text>
      {phase === 'pending' ? <Text accessibilityRole="alert" style={note}>{s.claimPending}</Text> : null}
      {phase === 'noCode' ? <Text accessibilityRole="alert" style={note}>{s.claimNoCode}</Text> : null}
      <View style={styles.actions}>
        {phase === 'noCode'
          ? <SignalButton label={s.claimContact} icon="email-outline" onPress={contact} />
          : <SignalButton label={s.claimButton} icon="gift-outline" loading={busy} disabled={busy} onPress={() => { void claim(); }} />}
        <SignalButton variant="ghost" label={s.claimLater} disabled={busy} onPress={close} />
      </View>
    </>}
  </BottomSheet>;
}

const styles = StyleSheet.create({
  actions: { gap: 10, marginTop: 20 },
});
