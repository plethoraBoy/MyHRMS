import type { NativeBridge } from "./bridge";
import { createWebConnectivity } from "./connectivity";
import { defaultDeepLinkPolicy, validateDeepLink } from "./deep-links";
import type { DeviceInfo } from "./device-info";
import type { PlatformAdapter } from "./platform";
import { createNativeSecureStorage } from "./secure-storage";

/**
 * Mobile adapter (Android, iOS). Secure storage, notifications, file pickers
 * and biometrics are backed by the native shell; sharing and the hardware
 * back button are mobile-only capabilities.
 */
export function createMobilePlatform(bridge: NativeBridge): PlatformAdapter {
  const policy = defaultDeepLinkPolicy;
  return {
    kind: "mobile",
    secureStorage: createNativeSecureStorage(bridge),
    notifications: {
      permission: () => bridge.invoke("notification_permission"),
      requestPermission: () => bridge.invoke("notification_request_permission"),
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
    share: (payload) =>
      bridge.invoke("share", { title: payload.title, text: payload.text, url: payload.url }),
    onBackButton(handler) {
      let unlisten: (() => void) | null = null;
      void bridge
        .listen("back-button", () => {
          if (!handler()) void bridge.invoke("back_button_default");
        })
        .then((fn) => {
          unlisten = fn;
        });
      return () => unlisten?.();
    },
  };
}
