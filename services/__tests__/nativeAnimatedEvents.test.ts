import { readFileSync } from "fs";
import { join } from "path";

/**
 * Guards the patches in patches/ (applied by patch-package on install).
 *
 * On Android Fabric with RN 0.79, a native-driven Animated.event can reach
 * NativeAnimatedNodesManager.addAnimatedEventToView after its node is gone,
 * and RN throws "Animated node with tag [N] does not exist" inside the frame
 * callback: a hard crash (Play vitals, 2.0.7). The only native-driven events in
 * this app came from react-native-screens (onTransitionProgress) and
 * native-stack (onHeaderHeightChange). If a dependency bump drops a patch,
 * this test fails: regenerate the patch before shipping.
 */
const nm = join(__dirname, "..", "..", "node_modules");
const read = (p: string) => readFileSync(join(nm, p), "utf8");

describe("native-driven Animated.event patches", () => {
  it.each([
    "react-native-screens/src/components/Screen.tsx",
    "react-native-screens/lib/module/components/Screen.js",
    "react-native-screens/lib/commonjs/components/Screen.js",
  ])("%s does not wire onTransitionProgress", (file) => {
    const src = read(file);
    expect(src).toMatch(/onTransitionProgress[=:]\s*\{?undefined/);
    expect(src).not.toMatch(/useNativeDriver:\s*true/);
  });

  it.each([
    "@react-navigation/native-stack/src/views/NativeStackView.native.tsx",
    "@react-navigation/native-stack/lib/module/views/NativeStackView.native.js",
  ])("%s drives onHeaderHeightChange from JS", (file) => {
    const src = read(file);
    const event = src.slice(src.indexOf("headerHeight: rawAnimatedHeaderHeight"));
    expect(event.slice(0, 400)).toMatch(/useNativeDriver:\s*false/);
  });
});
