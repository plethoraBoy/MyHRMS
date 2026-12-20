"use client";

import { createContext, useContext, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import {
  Button as AriaButton,
  Dialog as AriaDialog,
  DialogTrigger as AriaDialogTrigger,
  Popover as AriaPopover,
} from "react-aria-components";
import {
  MENU_DIVIDER_COMPACT,
  MENU_ITEM,
  MENU_ITEM_ACTIVE,
  MENU_ITEM_COMPACT,
  MENU_ITEM_INTERACTIVE,
  MENU_POPOVER_COMPACT,
  MENU_POPOVER_SURFACE,
  MENU_POPOVER_WIDTH,
} from "@workspace/ui/components/base/dropdown/menu-styles";
import { cx } from "@workspace/ui/utils/cx";
import { useDismissOnOutsidePress, useTriggerToggle } from "@workspace/ui/utils/use-dismiss-on-outside-press";

/**
 * Free-form popover menu: grouped rows of actions, labels, footers, anything
 * the panel needs. Select is the value-picking sibling; Dropdown is the
 * generic surface.
 *
 *   <Dropdown>
 *     <DropdownTrigger>Open</DropdownTrigger>
 *     <DropdownPopover aria-label="Actions">
 *       <DropdownGroup label="Add">
 *         <DropdownItem onSelect={close}>New hire</DropdownItem>
 *       </DropdownGroup>
 *       <DropdownDivider />
 *     </DropdownPopover>
 *   </Dropdown>
 *
 * Open state is uncontrolled by default; pass `isOpen` / `onOpenChange` when
 * the trigger must react to it (a rotating chevron, for example).
 *
 * The popover is non-modal on purpose: React Aria's modal scroll lock hides
 * the page's overflow and visibly yanks sticky layout when a menu opens.
 * Outside-press dismissal is restored manually because React Aria couples it
 * to modality.
 */

export type DropdownVariant = "comfortable" | "compact";

const DropdownVariantContext = createContext<DropdownVariant>("comfortable");

interface DropdownContextValue {
  triggerRef: RefObject<HTMLButtonElement | null>;
  popoverRef: RefObject<HTMLElement | null>;
}

const DropdownContext = createContext<DropdownContextValue | null>(null);

export interface DropdownProps {
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  /** A DropdownTrigger followed by a DropdownPopover. */
  children: ReactNode;
}

export function Dropdown({ isOpen: controlledOpen, onOpenChange, children }: DropdownProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLElement>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);

  const isOpen = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  useDismissOnOutsidePress(isOpen, () => setOpen(false), [triggerRef, popoverRef]);
  const allowOpenChange = useTriggerToggle(isOpen, triggerRef);

  return (
    <DropdownContext.Provider value={{ triggerRef, popoverRef }}>
      <AriaDialogTrigger isOpen={isOpen} onOpenChange={(open) => allowOpenChange(open) && setOpen(open)}>
        {children}
      </AriaDialogTrigger>
    </DropdownContext.Provider>
  );
}

/** The element that opens the menu. Style it entirely through className. */
export function DropdownTrigger({ className, ...props }: ComponentProps<typeof AriaButton>) {
  const context = useContext(DropdownContext);
  return (
    <AriaButton
      ref={context?.triggerRef}
      {...props}
      className={cx(
        "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        className as string,
      )}
    />
  );
}

export interface DropdownPopoverProps
  extends Pick<ComponentProps<typeof AriaPopover>, "placement" | "offset" | "crossOffset"> {
  "aria-label": string;
  /** Extra classes on the panel, e.g. a width override (default 266px). */
  className?: string;
  /** Classes on the inner dialog column, e.g. the gap between groups. */
  dialogClassName?: string;
  /** `comfortable` (default) or the tight `compact` panel with matching rows. */
  variant?: DropdownVariant;
  children: ReactNode;
}

export function DropdownPopover({
  "aria-label": ariaLabel,
  placement = "bottom start",
  offset = 4,
  crossOffset,
  className,
  dialogClassName,
  variant = "comfortable",
  children,
}: DropdownPopoverProps) {
  const context = useContext(DropdownContext);
  return (
    <AriaPopover
      ref={context?.popoverRef}
      isNonModal
      placement={placement}
      offset={offset}
      crossOffset={crossOffset}
      className={cx(
        MENU_POPOVER_WIDTH,
        MENU_POPOVER_SURFACE,
        variant === "compact" && MENU_POPOVER_COMPACT,
        className,
      )}
    >
      <AriaDialog aria-label={ariaLabel} className={cx("flex flex-col gap-1 outline-none", dialogClassName)}>
        <DropdownVariantContext.Provider value={variant}>{children}</DropdownVariantContext.Provider>
      </AriaDialog>
    </AriaPopover>
  );
}

export interface DropdownGroupProps {
  /** Muted heading above the rows. */
  label?: string;
  className?: string;
  children: ReactNode;
}

export function DropdownGroup({ label, className, children }: DropdownGroupProps) {
  const compact = useContext(DropdownVariantContext) === "compact";
  return (
    // pt-1 belongs to the LABEL: a label-less group must not carry it, or its
    // first row floats below the panel padding.
    <div className={cx("flex w-full flex-col", compact ? "gap-1" : "gap-1.5", label && "pt-1", className)}>
      {label && <span className="ps-2 text-body-medium text-text-secondary">{label}</span>}
      <div className="flex w-full flex-col gap-1">{children}</div>
    </div>
  );
}

export interface DropdownItemProps {
  /** Highlights the row like hover (current selection). */
  selected?: boolean;
  onSelect?: () => void;
  className?: string;
  children: ReactNode;
}

/** A menu row laid out as a gap-2 flex line: icon + label, avatar + name… */
export function DropdownItem({ selected, onSelect, className, children }: DropdownItemProps) {
  const compact = useContext(DropdownVariantContext) === "compact";
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cx(
        MENU_ITEM,
        compact && MENU_ITEM_COMPACT,
        selected ? MENU_ITEM_ACTIVE : MENU_ITEM_INTERACTIVE,
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Full-bleed hairline between groups. */
export function DropdownDivider({ className }: { className?: string }) {
  const compact = useContext(DropdownVariantContext) === "compact";
  return (
    <div
      className={cx(
        "-mx-2.5 my-1.5 h-px shrink-0 bg-border-button-default",
        compact && MENU_DIVIDER_COMPACT,
        className,
      )}
    />
  );
}
