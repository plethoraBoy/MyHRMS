import { isTauriRuntime } from "@workspace/platform/bridge";
import type { StateStorage } from "zustand/middleware";

import { ensurePlatform } from "./platform-bootstrap";

/**
 * Zustand persistence for the session store.
 *
 * Web keeps the existing synchronous localStorage behavior exactly. Inside the
 * native shell the session (including the refresh token) goes to OS-backed
 * secure storage instead of a plaintext web store.
 */
export const sessionStorageAdapter: StateStorage = {
  getItem(name) {
    if (!isTauriRuntime()) return globalThis.localStorage?.getItem(name) ?? null;
    return ensurePlatform().then(async () => {
      const { getPlatform } = await import("@workspace/platform/platform");
      return getPlatform().secureStorage.get(name);
    });
  },
  setItem(name, value) {
    if (!isTauriRuntime()) {
      globalThis.localStorage?.setItem(name, value);
      return;
    }
    return ensurePlatform().then(async () => {
      const { getPlatform } = await import("@workspace/platform/platform");
      await getPlatform().secureStorage.set(name, value);
    });
  },
  removeItem(name) {
    if (!isTauriRuntime()) {
      globalThis.localStorage?.removeItem(name);
      return;
    }
    return ensurePlatform().then(async () => {
      const { getPlatform } = await import("@workspace/platform/platform");
      await getPlatform().secureStorage.remove(name);
    });
  },
};
