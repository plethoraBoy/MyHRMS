export interface DeviceInfo {
  platform: "web" | "windows" | "macos" | "linux" | "android" | "ios";
  appVersion: string;
  osVersion?: string;
  /** True when the device is likely a tablet or a phone. */
  mobile: boolean;
}

export function detectWebDeviceInfo(appVersion = "web"): DeviceInfo {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const platform: DeviceInfo["platform"] = /Android/i.test(ua)
    ? "android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "ios"
      : "web";
  return { platform, appVersion, mobile };
}
