"use client";

import type { ReactNode } from "react";
import { Modal as AriaModal, ModalOverlay as AriaModalOverlay } from "react-aria-components";
import type { DialogRenderProps, ModalOverlayProps } from "react-aria-components";
import {
  ModalBody,
  ModalDialog,
  ModalFooter,
  ModalHeader,
  ModalTrigger,
} from "@workspace/ui/components/base/modal/modal";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { cx } from "@workspace/ui/utils/cx";

/**
 * A panel that slides in from an edge over a dimmed page. It is Modal's
 * sibling on the same React Aria ModalOverlay, so focus is trapped and returns
 * to the trigger, the page stops scrolling, and Escape or the backdrop closes
 * it. Header, body, footer and trigger are Modal's, re-exported under Drawer
 * names.
 *
 *   <DrawerTrigger>
 *     <Button>Filters</Button>
 *     <Drawer placement="end">
 *       {({ close }) => (
 *         <>
 *           <DrawerHeader title="Filters" />
 *           <DrawerBody>…</DrawerBody>
 *           <DrawerFooter>…</DrawerFooter>
 *         </>
 *       )}
 *     </Drawer>
 *   </DrawerTrigger>
 *
 * The panel floats 12px inside the viewport (8px on phones), matching Modal's
 * surface. `start` and `end` follow reading direction: an end drawer opens on
 * the left in RTL.
 *
 * Motion: the panel slides in from past its edge over 300ms on the iOS sheet
 * curve while the backdrop fades; reduced motion keeps a plain fade.
 */

export type DrawerPlacement = "start" | "end" | "top" | "bottom";
export type DrawerSize = "sm" | "md" | "lg";

const overlayClass = "group/drawer fixed inset-x-0 top-0 z-100 flex h-(--visual-viewport-height) p-2 sm:p-3";

const backdropClass = [
  "absolute inset-0 bg-neutral-950/40",
  "transition-opacity duration-300 ease-out",
  "group-data-[entering]/drawer:opacity-0 group-data-[exiting]/drawer:opacity-0",
].join(" ");

const modalClass = [
  "relative flex w-full flex-col outline-none",
  "transform-gpu transition-[translate,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
  "motion-reduce:data-[entering]:opacity-0 motion-reduce:data-[exiting]:opacity-0",
].join(" ");

const placementClass = {
  end: {
    overlay: "justify-end",
    modal: [
      "h-full",
      "motion-safe:ltr:data-[entering]:translate-x-[calc(100%+24px)] motion-safe:ltr:data-[exiting]:translate-x-[calc(100%+24px)]",
      "motion-safe:rtl:data-[entering]:-translate-x-[calc(100%+24px)] motion-safe:rtl:data-[exiting]:-translate-x-[calc(100%+24px)]",
    ].join(" "),
  },
  start: {
    overlay: "justify-start",
    modal: [
      "h-full",
      "motion-safe:ltr:data-[entering]:-translate-x-[calc(100%+24px)] motion-safe:ltr:data-[exiting]:-translate-x-[calc(100%+24px)]",
      "motion-safe:rtl:data-[entering]:translate-x-[calc(100%+24px)] motion-safe:rtl:data-[exiting]:translate-x-[calc(100%+24px)]",
    ].join(" "),
  },
  bottom: {
    overlay: "items-end",
    modal:
      "max-h-[85%] motion-safe:data-[entering]:translate-y-[calc(100%+24px)] motion-safe:data-[exiting]:translate-y-[calc(100%+24px)]",
  },
  top: {
    overlay: "items-start",
    modal:
      "max-h-[85%] motion-safe:data-[entering]:-translate-y-[calc(100%+24px)] motion-safe:data-[exiting]:-translate-y-[calc(100%+24px)]",
  },
} as const;

// Side drawers only; top and bottom span the screen.
const sizeClass: Record<DrawerSize, string> = {
  sm: "max-w-[320px]",
  md: "max-w-[400px]",
  lg: "max-w-[600px]",
};

export interface DrawerProps extends Omit<ModalOverlayProps, "children" | "className" | "style"> {
  /** The edge the panel enters from. `start`/`end` follow reading direction. */
  placement?: DrawerPlacement;
  /** Width of a side drawer: 320, 400 (default) or 600px. */
  size?: DrawerSize;
  /** Accessible name when the content has no DrawerHeader title. */
  "aria-label"?: string;
  /** Classes on the panel surface. */
  className?: string;
  /** Classes on the full-screen overlay. */
  overlayClassName?: string;
  children: ReactNode | ((renderProps: DialogRenderProps) => ReactNode);
}

export function Drawer({
  placement = "end",
  size = "md",
  "aria-label": ariaLabel,
  className,
  overlayClassName,
  isDismissable = true,
  children,
  ...props
}: DrawerProps) {
  const direction = useDirection();
  const edge = placementClass[placement];
  const side = placement === "start" || placement === "end";

  return (
    <AriaModalOverlay
      {...props}
      dir={direction}
      isDismissable={isDismissable}
      className={cx(overlayClass, edge.overlay, overlayClassName)}
    >
      <div aria-hidden className={backdropClass} />
      <AriaModal className={cx(modalClass, edge.modal, side && sizeClass[size])}>
        <ModalDialog aria-label={ariaLabel} className={cx("flex-1", className)}>
          {children}
        </ModalDialog>
      </AriaModal>
    </AriaModalOverlay>
  );
}

export {
  ModalBody as DrawerBody,
  ModalFooter as DrawerFooter,
  ModalHeader as DrawerHeader,
  ModalTrigger as DrawerTrigger,
};
export type {
  ModalBodyProps as DrawerBodyProps,
  ModalHeaderProps as DrawerHeaderProps,
  ModalTriggerProps as DrawerTriggerProps,
} from "@workspace/ui/components/base/modal/modal";
