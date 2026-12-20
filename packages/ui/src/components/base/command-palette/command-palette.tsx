"use client";

import { useEffect, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import {
  Autocomplete as AriaAutocomplete,
  Button as AriaButton,
  Dialog as AriaDialog,
  Header as AriaHeader,
  Input as AriaInput,
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  MenuSection as AriaMenuSection,
  Modal as AriaModal,
  ModalOverlay as AriaModalOverlay,
  SearchField as AriaSearchField,
  useFilter,
} from "react-aria-components";
import type { Key, MenuItemProps as AriaMenuItemProps } from "react-aria-components";
import { RiArrowDownLine, RiArrowUpLine, RiCloseCircleFill, RiCornerDownLeftLine, RiSearchLine } from "@remixicon/react";
import { Kbd } from "@workspace/ui/components/base/kbd/kbd";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Searchable list of actions and destinations, opened with Cmd/Ctrl+K: jump to
 * a page, run a command, find a record.
 *
 *   <CommandPalette isOpen={open} onOpenChange={setOpen}>
 *     <CommandPaletteSection title="Navigation">
 *       <CommandPaletteItem id="home" icon={RiHome5Line} onAction={…}>Dashboard</CommandPaletteItem>
 *     </CommandPaletteSection>
 *   </CommandPalette>
 *
 * A compact panel 12vh from the top over a light scrim: a search row, a
 * scrolling list under the shared top fade, and a footer of key hints.
 *
 * Built on React Aria's Autocomplete + Menu inside a modal dialog, so the
 * input keeps focus while arrows move a virtual highlight, Enter runs the
 * highlighted command, Escape clears the query and then closes, and focus
 * returns where it was. Items filter by text with a locale-aware contains
 * match; pass `filter={null}` and filter children yourself for custom ranking.
 */

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

export interface CommandPaletteProps {
  isOpen?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  /** Letter that opens and closes it with Cmd/Ctrl. `false` disables. Default "k". */
  shortcut?: string | false;
  /** Accessible name of the dialog. Default "Command palette". */
  "aria-label"?: string;
  placeholder?: string;
  /** Controlled query. */
  inputValue?: string;
  onInputChange?: (value: string) => void;
  /** Match items against the query; `null` shows children as given. */
  filter?: ((textValue: string, inputValue: string) => boolean) | null;
  /** Called with the id of the item run from keyboard or pointer, after close. */
  onAction?: (key: Key) => void;
  /** Shown when nothing matches. */
  emptyState?: ReactNode;
  /** Hint row under the list; `false` hides it. */
  footer?: ReactNode | false;
  className?: string;
  children: ReactNode;
}

export function CommandPalette({
  isOpen: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  shortcut = "k",
  "aria-label": ariaLabel = "Command palette",
  placeholder = "Type a command or search…",
  inputValue: controlledInput,
  onInputChange,
  filter,
  onAction,
  emptyState = "No results",
  footer,
  className,
  children,
}: CommandPaletteProps) {
  const direction = useDirection();
  const { contains } = useFilter({ sensitivity: "base" });
  const fade = useScrollFade();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const [uncontrolledInput, setUncontrolledInput] = useState("");
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const inputValue = controlledInput ?? uncontrolledInput;

  const setOpen = (next: boolean) => {
    setUncontrolledOpen(next);
    onOpenChange?.(next);
    if (next) {
      // Every opening starts fresh: empty query, list at its top.
      setUncontrolledInput("");
      onInputChange?.("");
      fade.reset();
    }
  };

  useEffect(() => {
    if (shortcut === false) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== shortcut.toLowerCase()) return;
      event.preventDefault();
      setOpen(!isOpen);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <AriaModalOverlay
      isOpen={isOpen}
      onOpenChange={setOpen}
      isDismissable
      dir={direction}
      className="group/palette fixed inset-x-0 top-0 z-100 flex h-(--visual-viewport-height) items-start justify-center px-4 pt-[12vh]"
    >
      <div
        aria-hidden
        className="absolute inset-0 bg-neutral-950/20 transition-opacity duration-150 ease-out group-data-[entering]/palette:opacity-0 group-data-[exiting]/palette:opacity-0"
      />
      <AriaModal
        className={cx(
          "relative flex max-h-[min(520px,76vh)] w-full max-w-[520px] flex-col outline-none",
          "transition-[opacity,translate,scale] duration-200 ease-out",
          "data-[entering]:opacity-0 data-[exiting]:opacity-0",
          "motion-safe:data-[entering]:translate-y-2.5 motion-safe:data-[entering]:scale-[0.98]",
          "motion-safe:data-[exiting]:translate-y-2 motion-safe:data-[exiting]:scale-[0.98]",
        )}
      >
        <AriaDialog
          aria-label={ariaLabel}
          className={cx(
            "flex min-h-0 flex-1 flex-col overflow-clip rounded-2xl border border-border-button-default bg-background-primary-default shadow-sidebar outline-none",
            "[--color-kbd-background:var(--color-kbd-subtle-background)]",
            className,
          )}
        >
          <AriaAutocomplete
            inputValue={inputValue}
            onInputChange={(value) => {
              setUncontrolledInput(value);
              onInputChange?.(value);
            }}
            filter={filter === null ? undefined : filter ?? contains}
          >
            <AriaSearchField
              aria-label={ariaLabel}
              autoFocus
              className="group/search flex h-10 shrink-0 items-center gap-2.5 border-b border-separator-border pe-2.5 ps-3.5"
            >
              <RiSearchLine
                className="size-4 shrink-0 text-foreground-icon-secondary transition-colors duration-150 group-data-[empty]/search:text-foreground-icon-tertiary"
                aria-hidden
              />
              <AriaInput
                placeholder={placeholder}
                className="min-w-0 flex-1 bg-transparent text-body-medium text-text-primary outline-none placeholder:text-text-placeholder [&::-webkit-search-cancel-button]:hidden"
              />
              <AriaButton
                aria-label="Clear search"
                className={cx(
                  "flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground-icon-tertiary outline-none",
                  "transition-[opacity,scale,color] duration-150 ease-out hover:text-foreground-icon-secondary",
                  "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                  "group-data-[empty]/search:pointer-events-none group-data-[empty]/search:opacity-0 motion-safe:group-data-[empty]/search:scale-50",
                )}
              >
                <RiCloseCircleFill className="size-4" aria-hidden />
              </AriaButton>
            </AriaSearchField>

            <div className="relative flex min-h-0 flex-col">
              <AriaMenu
                aria-label={ariaLabel}
                onScroll={fade.onScroll}
                onAction={(key) => {
                  setOpen(false);
                  onAction?.(key);
                }}
                renderEmptyState={() => (
                  <div className="flex min-h-28 flex-col items-center justify-center gap-1 px-4 text-center text-body-medium text-text-tertiary">
                    {emptyState}
                  </div>
                )}
                className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5 outline-none [scrollbar-width:thin]"
              >
                {children}
              </AriaMenu>
              <ScrollFade progress={fade.progress} />
            </div>
          </AriaAutocomplete>

          {footer === false ? null : (
            <div className="flex h-9 shrink-0 items-center justify-between gap-3 border-t border-separator-border px-3.5 text-body-2-regular text-text-tertiary">
              {footer ?? (
                <>
                  <span className="flex items-center gap-1.5">
                    <Kbd aria-label="Arrow up">
                      <RiArrowUpLine className="size-3" aria-hidden />
                    </Kbd>
                    <Kbd aria-label="Arrow down">
                      <RiArrowDownLine className="size-3" aria-hidden />
                    </Kbd>
                    Navigate
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Kbd aria-label="Enter">
                      <RiCornerDownLeftLine className="size-3" aria-hidden />
                    </Kbd>
                    Select
                  </span>
                </>
              )}
            </div>
          )}
        </AriaDialog>
      </AriaModal>
    </AriaModalOverlay>
  );
}

export interface CommandPaletteItemProps extends Omit<AriaMenuItemProps, "children" | "className"> {
  icon?: IconComponent;
  /** Muted text at the end of the row, e.g. the section or a path. */
  description?: ReactNode;
  /** Keyboard shortcut shown at the end of the row, e.g. "⌘N". */
  shortcut?: string;
  className?: string;
  children: ReactNode;
}

export function CommandPaletteItem({ icon: Icon, description, shortcut, className, children, ...props }: CommandPaletteItemProps) {
  return (
    <AriaMenuItem
      {...props}
      textValue={props.textValue ?? (typeof children === "string" ? children : undefined)}
      className={({ isFocused }) =>
        cx(
          "flex w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-2lg px-2 py-1.5 text-start outline-none",
          "transition-colors duration-150",
          isFocused && "bg-dropdown-item-hover-background",
          "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
          className,
        )
      }
    >
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        {Icon ? <Icon className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden /> : null}
        <span className="flex min-w-0 items-center gap-2 truncate text-body-medium text-text-primary">{children}</span>
      </span>
      {description ? <span className="shrink-0 text-body-2-regular text-text-tertiary">{description}</span> : null}
      {shortcut ? <Kbd>{shortcut}</Kbd> : null}
    </AriaMenuItem>
  );
}

export interface CommandPaletteSectionProps {
  title?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function CommandPaletteSection({ title, className, children }: CommandPaletteSectionProps) {
  return (
    <AriaMenuSection className={cx("flex flex-col gap-0.5 [&:not(:first-child)]:pt-1.5", className)}>
      {title ? (
        <AriaHeader className="px-2 pt-1 pb-0.5 text-body-2-medium text-text-tertiary">{title}</AriaHeader>
      ) : null}
      {children}
    </AriaMenuSection>
  );
}
