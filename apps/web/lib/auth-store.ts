"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { SessionUser } from "./types";

interface AuthState {
  accessToken: string | null;
  user: SessionUser | null;
  setSession: (token: string, user: SessionUser) => void;
  clear: () => void;
  has: (permission: string) => boolean;
}

export const useAuth = create<AuthState>()(
  persist(
    (set, get) => ({
      accessToken: null,
      user: null,
      setSession: (accessToken, user) => set({ accessToken, user }),
      clear: () => set({ accessToken: null, user: null }),
      has: (permission) => {
        const perms = get().user?.permissions ?? [];
        return perms.includes(permission) || perms.includes("*");
      },
    }),
    { name: "dorcos-hrms-session" },
  ),
);
