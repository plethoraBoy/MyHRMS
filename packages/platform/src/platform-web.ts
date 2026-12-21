import { createWebBiometrics } from "./biometric";
import { createWebConnectivity } from "./connectivity";
import { defaultDeepLinkPolicy, validateDeepLink, type DeepLinkService } from "./deep-links";
import { detectWebDeviceInfo } from "./device-info";
import { createWebFileSystem } from "./file-system";
import { createWebNotifications } from "./notifications";
import type { PlatformAdapter } from "./platform";
import { createWebSecureStorage } from "./secure-storage";

function createWebDeepLinks(): DeepLinkService {
  const policy = defaultDeepLinkPolicy;
  return {
    policy,
    parse: (url) => validateDeepLink(url, policy),
    onOpen(handler) {
      if (typeof window === "undefined") return () => {};
      const listener = () => handler(`${window.location.pathname}${window.location.search}${window.location.hash}`);
      window.addEventListener("popstate", listener);
      return () => window.removeEventListener("popstate", listener);
    },
  };
}

/** Default adapter for the browser and PWA. */
export const webPlatform: PlatformAdapter = {
  kind: "web",
  secureStorage: createWebSecureStorage(),
  notifications: createWebNotifications(),
  files: createWebFileSystem(),
  deepLinks: createWebDeepLinks(),
  biometrics: createWebBiometrics(),
  deviceInfo: { info: async () => detectWebDeviceInfo() },
  connectivity: createWebConnectivity(),
};
