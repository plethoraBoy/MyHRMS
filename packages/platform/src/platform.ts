import type { BiometricService } from "./biometric";
import type { ConnectivityService } from "./connectivity";
import type { DeepLinkService } from "./deep-links";
import type { DeviceInfo } from "./device-info";
import type { FileSystemService } from "./file-system";
import type { NotificationService } from "./notifications";
import type { SecureStorage } from "./secure-storage";

export type PlatformKind = "web" | "desktop" | "mobile";

export interface DeviceInfoService {
  info(): Promise<DeviceInfo>;
}

export interface WindowControls {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  setFullscreen(fullscreen: boolean): Promise<void>;
}

export interface SharePayload {
  title?: string;
  text?: string;
  url?: string;
}

/**
 * Everything the UI may need from the host environment. The web adapter is the
 * default; the Tauri shell injects a richer adapter at startup. Capabilities
 * that do not exist on a platform are absent rather than silently no-op.
 */
export interface PlatformAdapter {
  kind: PlatformKind;
  secureStorage: SecureStorage;
  notifications: NotificationService;
  files: FileSystemService;
  deepLinks: DeepLinkService;
  biometrics: BiometricService;
  deviceInfo: DeviceInfoService;
  connectivity: ConnectivityService;
  openExternal?(url: string): Promise<void>;
  windowControls?: WindowControls;
  share?(payload: SharePayload): Promise<void>;
  /** Mobile hardware back button. The handler returns true when it consumed
   *  the event; false lets the platform navigate back. */
  onBackButton?(handler: () => boolean): () => void;
}

let current: PlatformAdapter | null = null;

/** Installs the platform adapter. Called once at app startup. */
export function configurePlatform(adapter: PlatformAdapter): void {
  current = adapter;
}

/** Returns the active adapter, throwing instead of guessing when the app
 *  forgot to configure one (a silent web fallback in a native shell would be a
 *  security and UX bug). */
export function getPlatform(): PlatformAdapter {
  if (!current) throw new Error("Platform adapter not configured: call configurePlatform() at startup");
  return current;
}
