const { withAndroidManifest } = require("expo/config-plugins");

/**
 * Opt out of Android predictive back.
 *
 * Targeting API 36 turns predictive back on by default on Android 16: the
 * system stops calling onBackPressed() and stops dispatching KEYCODE_BACK, so
 * React Native (0.79) never sees the hardware back press and the activity just
 * finishes. Every pushed screen (student detail, tools) closed the app instead
 * of popping. Expo SDK 54 exposes android.predictiveBackGestureEnabled for
 * this; until then we write the manifest flag ourselves so prebuild keeps it.
 */
module.exports = function withLegacyBackHandling(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app) app.$["android:enableOnBackInvokedCallback"] = "false";
    return cfg;
  });
};
