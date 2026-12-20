"use client";

import type { HTMLAttributes, ReactNode } from "react";
import { I18nProvider, useLocale } from "react-aria-components";
import { cx } from "@workspace/ui/utils/cx";

export type Direction = "ltr" | "rtl";

export interface DirectionProviderProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "dir" | "lang" | "children"> {
  /** BCP 47 language tag. Arabic and Hebrew resolve to RTL; Chinese to LTR. */
  locale: string;
  children: ReactNode;
}

/**
 * Keeps CSS direction, React Aria keyboard behaviour and portalled menus in
 * sync. Use it at the app root, or nest one for a region written in another
 * language. The boundary is display:contents, so it adds no layout box.
 */
export function DirectionProvider({ locale, ...props }: DirectionProviderProps) {
  return (
    <I18nProvider locale={locale}>
      <DirectionBoundary {...props} />
    </I18nProvider>
  );
}

function DirectionBoundary({ children, className, ...props }: Omit<DirectionProviderProps, "locale">) {
  const { locale, direction } = useLocale();
  return (
    <div {...props} lang={locale} dir={direction} className={cx("contents", className)}>
      {children}
    </div>
  );
}

/** Also works inside any React Aria I18nProvider. */
export function useDirection(): Direction {
  return useLocale().direction;
}
