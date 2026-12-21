import type { NativeBridge } from "./bridge";
import { defaultDeepLinkPolicy, validateDeepLink } from "./deep-links";
import { detectWebDeviceInfo, type DeviceInfo } from "./device-info";
import { createWebConnectivity } from "./connectivity";
import type { PlatformAdapter, WindowControls } from "./platform";
import { createNativeSecureStorage } from "./secure-storage";

/**
 * Desktop adapter (Windows, macOS, Linux). All OS access goes through the
 * Rust commands registered in apps/native/src-tauri; this factory only maps
 * them to the shared interface.
 */
export function createDesktopPlatform(bridge: NativeBridge): PlatformAdapter {
  const policy = defaultDeepLinkPolicy;
  const windowControls: WindowControls = {
    minimize: () => bridge.invoke("window_minimize"),
    toggleMaximize: () => bridge.invoke("window_toggle_maximize"),
    close: () => bridge.invoke("window_close"),
    setFullscreen: (fullscreen) => bridge.invoke("window_set_fullscreen", { fullscreen }),
  };
  return {
    kind: "desktop",
    secureStorage: createNativeSecureStorage(bridge),
    notifications: {
      permission: async () => "granted",
      requestPermission: async () => "granted",
      show: ({ title, body, route, sensitive }) =>
        bridge.invoke("notify", { title, body, route: route ?? null, sensitive: sensitive ?? false }),
    },
    files: {
      pickFiles: (options) => bridge.invoke("pick_files", options ?? {}),
      saveFile: (name, bytes, mimeType) =>
        bridge.invoke("save_file", { name, bytes: Array.from(bytes), mimeType: mimeType ?? "application/octet-stream" }),
    },
    deepLinks: {
      policy,
      parse: (url) => validateDeepLink(url, policy),
      onOpen(handler) {
        let unlisten: (() => void) | null = null;
        void bridge
          .listen<string>("deep-link-open", (url) => {
            const path = validateDeepLink(url, policy);
            if (path) handler(path);
          })
          .then((fn) => {
            unlisten = fn;
          });
        return () => unlisten?.();
      },
    },
    biometrics: {
      isAvailable: () => bridge.invoke<boolean>("biometric_available"),
      authenticate: (reason) => bridge.invoke<boolean>("biometric_authenticate", { reason }),
    },
    deviceInfo: { info: () => bridge.invoke<DeviceInfo>("device_info") },
    connectivity: createWebConnectivity(),
    openExternal: (url) => bridge.invoke("open_external", { url }),
    windowControls,
    share: async () => {
      // Desktop has no share sheet; callers fall back to save/copy.
    },
  };
}

export { detectWebDeviceInfo };
