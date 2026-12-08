"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { SessionUser } from "@workspace/shared/types";

interface AuthState {
  accessToken: string | null;
  user: SessionUser | null;
  setSession: (token: string, user: SessionUser) => void;
  clear: () => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      user: null,
      setSession: (accessToken, user) => set({ accessToken, user }),
      clear: () => set({ accessToken: null, user: null }),
    }),
    { name: "dorcos-hrms-session" },
  ),
);
