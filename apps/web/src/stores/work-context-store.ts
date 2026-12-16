"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type WorkContext = "data" | "work";

interface WorkContextState {
  context: WorkContext;
  setContext: (ctx: WorkContext) => void;
}

/**
 * My Data / My Work navigation context.
 * Persisted in localStorage so the choice survives page refreshes.
 * The backend does not track this — it is purely a frontend routing concern.
 * Authorization is enforced per-endpoint regardless of context.
 */
export const useWorkContext = create<WorkContextState>()(
  persist(
    (set) => ({
      context: "work",
      setContext: (ctx) => set({ context: ctx }),
    }),
    { name: "dorcos-work-context" },
  ),
);

export function defaultWorkContext(hasSchoolPermissions: boolean): WorkContext {
  return hasSchoolPermissions ? "work" : "data";
}
