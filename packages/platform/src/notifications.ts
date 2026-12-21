export interface AppNotification {
  title: string;
  body: string;
  /** In-app route opened when the notification is activated. */
  route?: string;
  /** Omit sensitive details from lock screens by default. */
  sensitive?: boolean;
}

export type NotificationPermission = "granted" | "denied" | "default" | "unsupported";

export interface NotificationService {
  permission(): Promise<NotificationPermission>;
  requestPermission(): Promise<NotificationPermission>;
  show(notification: AppNotification): Promise<void>;
}

export function createWebNotifications(): NotificationService {
  const supported = typeof window !== "undefined" && "Notification" in window;
  const read = (): NotificationPermission =>
    supported ? (Notification.permission as NotificationPermission) : "unsupported";
  return {
    permission: async () => read(),
    requestPermission: async () => (supported ? ((await Notification.requestPermission()) as NotificationPermission) : "unsupported"),
    async show({ title, body }) {
      if (read() === "granted") new Notification(title, { body });
    },
  };
}
