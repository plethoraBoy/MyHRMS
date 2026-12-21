export interface ConnectivityService {
  online(): boolean;
  /** Subscribe to online/offline changes; resolves to an unsubscribe function. */
  subscribe(handler: (online: boolean) => void): () => void;
}

export function createWebConnectivity(): ConnectivityService {
  return {
    online: () => (typeof navigator === "undefined" ? true : navigator.onLine),
    subscribe(handler) {
      if (typeof window === "undefined") return () => {};
      const on = () => handler(true);
      const off = () => handler(false);
      window.addEventListener("online", on);
      window.addEventListener("offline", off);
      return () => {
        window.removeEventListener("online", on);
        window.removeEventListener("offline", off);
      };
    },
  };
}
