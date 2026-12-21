import type { NativeBridge } from "./bridge";

/**
 * OS-backed secret storage: Windows Credential Manager, macOS Keychain,
 * Linux Secret Service, Android Keystore-backed storage, iOS Keychain.
 *
 * `secure` is deliberately part of the contract: a browser can never provide
 * OS-backed storage, so callers must be able to refuse to persist production
 * refresh tokens rather than silently writing them in plaintext.
 */
export interface SecureStorage {
  readonly secure: boolean;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/**
 * Browser fallback. sessionStorage is not secure storage, and says so:
 * `secure: false`. It also dies with the tab, which is the safe default for a
 * bearer token in a shared service-worker-less context.
 */
export function createWebSecureStorage(): SecureStorage {
  const store = () => (typeof window === "undefined" ? null : window.sessionStorage);
  return {
    secure: false,
    async get(key) {
      return store()?.getItem(key) ?? null;
    },
    async set(key, value) {
      store()?.setItem(key, value);
    },
    async remove(key) {
      store()?.removeItem(key);
    },
  };
}

/**
 * Native storage backed by the Rust shell. The Rust side owns the actual OS
 * credential APIs; this module only forwards the calls.
 */
export function createNativeSecureStorage(bridge: NativeBridge): SecureStorage {
  return {
    secure: true,
    get: (key) => bridge.invoke<string | null>("secure_store_get", { key }),
    set: (key, value) => bridge.invoke<void>("secure_store_set", { key, value }),
    remove: (key) => bridge.invoke<void>("secure_store_delete", { key }),
  };
}
