"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ComponentType, ReactNode, Ref, RefObject } from "react";
import {
  Button as AriaButton,
  ComboBox as AriaComboBox,
  ComboBoxStateContext as AriaComboBoxStateContext,
  ComboBoxValue as AriaComboBoxValue,
  Group as AriaGroup,
  Header as AriaHeader,
  Input as AriaInput,
  ListBox as AriaListBox,
  ListBoxItem as AriaListBoxItem,
  ListBoxSection as AriaListBoxSection,
  Popover as AriaPopover,
} from "react-aria-components";
import type {
  ComboBoxProps as AriaComboBoxProps,
  Key,
  ListBoxItemProps as AriaListBoxItemProps,
  ListBoxSectionProps as AriaListBoxSectionProps,
} from "react-aria-components";
import { RiCheckLine, RiCloseLine } from "@remixicon/react";
import { CHIP_COLORS } from "@workspace/ui/components/base/badges/chip";
import type { ChipColor } from "@workspace/ui/components/base/badges/chip";
import { CheckboxGlyph } from "@workspace/ui/components/base/checkbox/checkbox-glyph";
import {
  MENU_ITEM,
  MENU_ITEM_ACTIVE,
  MENU_ITEM_COMPACT,
  MENU_ITEMS_CONTAINER,
  MENU_POPOVER_COMPACT,
  MENU_POPOVER_SURFACE,
} from "@workspace/ui/components/base/dropdown/menu-styles";
import { HintText } from "@workspace/ui/components/base/input/hint-text";
import {
  InputBase,
  inputElementClassName,
  inputFieldClassName,
  type InputSize,
} from "@workspace/ui/components/base/input/input";
import { Label } from "@workspace/ui/components/base/input/label";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { ChevronDownSmall } from "@workspace/ui/components/foundations/icons/chevrons";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { cx } from "@workspace/ui/utils/cx";

/**
 * A text field that filters a list as you type: pick an assignee, a country,
 * a timezone. React Aria's ComboBox gives a real listbox with arrow-key
 * navigation, typeahead filtering and screen-reader announcements.
 *
 *   <ComboBox label="Assignee" placeholder="Search people" defaultItems={people}>
 *     {(person) => <ComboBoxItem textValue={person.name}>…</ComboBoxItem>}
 *   </ComboBox>
 *
 * The field is Input's InputBase (same surface and states) with the toggle in
 * its trailing slot. The list is Select's compact dropdown at the field's
 * width, under the shared top fade.
 *
 * `selectionMode="multiple"` is the pick-several variant: every row leads with
 * a checkbox, the list stays open while picking, and each pick becomes a tag
 * in the field, which grows to wrap them. The input is then only a search and
 * clears after each pick. Tags remove on click, or with Backspace from an
 * empty input. `tagColor` gives them Chip colour pairs. Read picks through
 * `value` / `onChange` (an array of keys). It picks from the list only:
 * `allowsCustomValue` is ignored in this mode.
 */

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

export type ComboBoxSelectionMode = "single" | "multiple";

const SizeContext = createContext<InputSize>("medium");

export interface ComboBoxProps<T extends object, M extends ComboBoxSelectionMode = "single">
  extends Omit<AriaComboBoxProps<T, M>, "children" | "className"> {
  label?: ReactNode;
  hint?: ReactNode;
  placeholder?: string;
  leadingIcon?: IconComponent;
  /** `medium` (default, 36px) or `small` (32px), as Input. */
  size?: InputSize;
  emptyMessage?: ReactNode;
  /** Multiple only: tag content for rows coming from `items`/`defaultItems`. */
  renderTag?: (item: T, text: string) => ReactNode;
  /** Multiple only: Chip colour for the tags, or per row. */
  tagColor?: ChipColor | ((item: T) => ChipColor | undefined);
  /** Multiple only: names a tag's remove button. */
  removeTagLabel?: (text: string) => string;
  className?: string;
  popoverClassName?: string;
  children: ReactNode | ((item: T) => ReactNode);
  ref?: Ref<HTMLDivElement>;
}

export function ComboBox<T extends object, M extends ComboBoxSelectionMode = "single">({
  label,
  hint,
  placeholder,
  leadingIcon,
  size,
  emptyMessage = "No results",
  renderTag,
  tagColor,
  removeTagLabel = (text) => `Remove ${text}`,
  className,
  popoverClassName,
  children,
  ref,
  ...props
}: ComboBoxProps<T, M>) {
  const direction = useDirection();
  const fieldRef = useRef<HTMLDivElement>(null);
  const fade = useScrollFade();
  const [fieldWidth, setFieldWidth] = useState<number>();
  const isMultiple = props.selectionMode === "multiple";

  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    const observer = new ResizeObserver(() => setFieldWidth(field.offsetWidth));
    observer.observe(field);
    return () => observer.disconnect();
  }, []);

  return (
    <SizeContext.Provider value={size ?? "medium"}>
      <AriaComboBox
        ref={ref}
        allowsEmptyCollection
        {...props}
        // Free text has nowhere to go among tags, and React Aria would clear
        // the whole selection on blur with unmatched text.
        allowsCustomValue={isMultiple ? false : props.allowsCustomValue}
        className={cx("group flex flex-col gap-1", className)}
        onOpenChange={(isOpen, trigger) => {
          if (isOpen) fade.reset();
          props.onOpenChange?.(isOpen, trigger);
        }}
      >
        {({ isOpen, isRequired, isInvalid, isDisabled, isReadOnly }) => {
          const toggle = (
            <AriaButton
              className={({ isFocusVisible }) =>
                cx(
                  "-m-1 flex shrink-0 cursor-pointer items-center justify-center rounded-md p-1 text-text-secondary outline-none",
                  isFocusVisible && "ring-2 ring-border-focus-ring",
                )
              }
            >
              <ChevronDownSmall className={cx("size-4 transition-transform duration-200 ease", isOpen && "rotate-180")} />
            </AriaButton>
          );

          return (
            <>
              {label ? <Label isRequired={isRequired}>{label}</Label> : null}
              {isMultiple ? (
                <TagField
                  fieldRef={fieldRef}
                  size={size}
                  placeholder={placeholder}
                  leadingIcon={leadingIcon}
                  renderTag={renderTag}
                  tagColor={tagColor}
                  removeTagLabel={removeTagLabel}
                  isLocked={isDisabled || isReadOnly}
                  isDisabled={isDisabled}
                  toggle={toggle}
                />
              ) : (
                <InputBase
                  groupRef={fieldRef}
                  size={size}
                  placeholder={placeholder}
                  leadingIcon={leadingIcon}
                  trailingAddon={toggle}
                />
              )}
              {hint ? <HintText isInvalid={isInvalid}>{hint}</HintText> : null}
              <AriaPopover
                triggerRef={fieldRef}
                dir={direction}
                offset={4}
                style={{ width: fieldWidth }}
                className={cx(
                  MENU_POPOVER_SURFACE,
                  MENU_POPOVER_COMPACT,
                  "flex flex-col overflow-hidden p-0",
                  popoverClassName,
                )}
              >
                <div className="relative flex min-h-0 flex-col">
                  <AriaListBox
                    onScroll={fade.onScroll}
                    renderEmptyState={() => (
                      <div className={cx(MENU_ITEM_COMPACT, "text-body-medium text-text-tertiary")}>{emptyMessage}</div>
                    )}
                    className={cx(
                      MENU_ITEMS_CONTAINER,
                      // Six rows and a peek of the seventh read as scrollable;
                      // scroll padding keeps keyboard-selected rows clear of
                      // the top fade.
                      "max-h-[236px] min-h-0 overflow-y-auto overscroll-contain scroll-pt-6 scroll-pb-1 p-1",
                    )}
                  >
                    {children}
                  </AriaListBox>
                  <ScrollFade progress={fade.progress} />
                </div>
              </AriaPopover>
            </>
          );
        }}
      </AriaComboBox>
    </SizeContext.Provider>
  );
}

/* --------------------------------------------------------- multiple: field */

interface TagFieldProps<T extends object> {
  fieldRef: RefObject<HTMLDivElement | null>;
  size?: InputSize;
  placeholder?: string;
  leadingIcon?: IconComponent;
  renderTag?: (item: T, text: string) => ReactNode;
  tagColor?: ChipColor | ((item: T) => ChipColor | undefined);
  removeTagLabel: (text: string) => string;
  /** Disabled or read-only: tags stay, but cannot be removed. */
  isLocked: boolean;
  isDisabled: boolean;
  toggle: ReactNode;
}

interface TagSource<T> {
  key: Key;
  text: string;
  item: T | null;
}

/**
 * The multiple variant's field: Input's shell wrapping a tag per pick ahead of
 * the input. Tags are 24px, so the shell tightens its padding to keep an empty
 * or one-line field at Input's height.
 */
function TagField<T extends object>({
  fieldRef,
  size = "medium",
  placeholder,
  leadingIcon: Leading,
  renderTag,
  tagColor,
  removeTagLabel,
  isLocked,
  isDisabled,
  toggle,
}: TagFieldProps<T>) {
  const state = useContext(AriaComboBoxStateContext);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected: TagSource<T>[] = (state?.selectedItems ?? []).map((node) => ({
    key: node.key,
    text: node.textValue,
    item: (node.value as T | null | undefined) ?? null,
  }));

  const remove = (key: Key) => {
    if (!state || isLocked) return;
    state.setValue(selected.map((source) => source.key).filter((selectedKey) => selectedKey !== key));
  };

  const hasTags = selected.length > 0;

  return (
    <AriaGroup
      ref={fieldRef}
      className={(fieldState) =>
        cx(
          inputFieldClassName(fieldState, size),
          "cursor-text items-start gap-2",
          size === "small" ? "h-auto min-h-8 py-1" : "py-1.5",
          isDisabled && "cursor-not-allowed",
        )
      }
      // Gaps between and after tags are the field too: a press there should
      // reach the input, not disappear.
      onMouseDown={(event) => {
        if (event.target instanceof Element && event.target.closest("input, button")) return;
        event.preventDefault();
        inputRef.current?.focus();
      }}
    >
      <div className="flex min-w-0 flex-1 items-start gap-1.5">
        {Leading ? <Leading className="my-0.5 size-5 shrink-0" aria-hidden /> : null}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          {selected.map((source) => {
            const color = typeof tagColor === "function" ? (source.item != null ? tagColor(source.item) : undefined) : tagColor;
            return (
              <SelectedTag
                key={source.key}
                onRemove={isLocked ? undefined : remove}
                removeLabel={removeTagLabel(source.text)}
                color={color}
                isDisabled={isDisabled}
                tagKey={source.key}
              >
                {renderTag && source.item != null ? renderTag(source.item, source.text) : <span className="truncate">{source.text}</span>}
              </SelectedTag>
            );
          })}
          <AriaInput
            ref={inputRef}
            placeholder={hasTags ? undefined : placeholder}
            onKeyDown={(event) => {
              // Backspace in an empty input takes the last tag. Not on repeat,
              // so holding it to clear text stops at the tags.
              if (event.key !== "Backspace" || event.repeat || event.currentTarget.value !== "" || isLocked) return;
              const last = selected[selected.length - 1];
              if (last) remove(last.key);
            }}
            className={cx(inputElementClassName, "h-6 min-w-12 text-start", hasTags || !Leading ? "ps-1" : "ps-0")}
          />
        </div>
      </div>
      {/* The picks as one phrase, which React Aria uses to describe the input. */}
      <AriaComboBoxValue className="sr-only" />
      <div className="flex h-6 shrink-0 items-center">{toggle}</div>
    </AriaGroup>
  );
}

function SelectedTag({
  tagKey,
  onRemove,
  removeLabel,
  color,
  isDisabled,
  children,
}: {
  tagKey: Key;
  onRemove?: (key: Key) => void;
  removeLabel: string;
  color?: ChipColor;
  isDisabled: boolean;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex max-w-full shrink-0 overflow-hidden rounded-md">
      <span
        className={cx(
          "group/tag relative inline-flex h-6 max-w-full min-w-0 shrink-0 cursor-default items-center rounded-md px-1.5 text-body-2-medium",
          color ? CHIP_COLORS[color] : "bg-background-primary-default text-text-primary ring-1 ring-inset ring-border-button-default",
          onRemove && "pointer-coarse:pe-0.5",
          isDisabled && "opacity-50",
        )}
      >
        <span className="flex min-w-0 items-center gap-1 overflow-hidden">{children}</span>
        {onRemove ? (
          <button
            type="button"
            // Out of the tab order: by keyboard Backspace removes the last tag.
            tabIndex={-1}
            aria-label={removeLabel}
            // Keep focus in the input so the list stays open.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onRemove(tagKey)}
            className={cx(
              "absolute inset-y-0 end-0 flex cursor-pointer items-center pe-1 text-current/60 opacity-0 outline-none",
              "transition-[opacity,color] duration-150 ease-out group-hover/tag:opacity-100 hover:text-current",
              // No hover on touch: the button is always in the tag's flow there.
              "pointer-coarse:static pointer-coarse:pe-0 pointer-coarse:ps-0.5 pointer-coarse:opacity-100",
            )}
          >
            <RiCloseLine aria-hidden className="size-3.5" />
          </button>
        ) : null}
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------- rows */

export interface ComboBoxItemProps extends Omit<AriaListBoxItemProps, "children"> {
  children?: ReactNode;
}

/**
 * A row in the list; content is free-form (avatar + name, flag + country).
 * A single combobox marks the chosen row with a trailing check; a multiple one
 * leads every row with a checkbox.
 */
export function ComboBoxItem({ className, children, ...props }: ComboBoxItemProps) {
  const size = useContext(SizeContext);
  return (
    <AriaListBoxItem
      {...props}
      className={(state) =>
        cx(
          MENU_ITEM,
          MENU_ITEM_COMPACT,
          size === "small" ? "text-body-2-medium" : "text-body-medium",
          state.isFocused && MENU_ITEM_ACTIVE,
          state.isDisabled && "cursor-not-allowed text-text-disabled",
          typeof className === "function" ? className(state) : className,
        )
      }
    >
      {({ isSelected, selectionMode, isHovered, isFocused, isDisabled }) =>
        selectionMode === "multiple" ? (
          <>
            <CheckboxGlyph
              size={size === "small" ? "sm" : "md"}
              state={{
                isSelected,
                isIndeterminate: false,
                isFocusVisible: false,
                isDisabled,
                isHovered: isHovered || isFocused,
              }}
            />
            <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
          </>
        ) : (
          <>
            <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
            {isSelected ? <RiCheckLine className="size-4 shrink-0 text-accent-500" aria-hidden /> : null}
          </>
        )
      }
    </AriaListBoxItem>
  );
}

export interface ComboBoxSectionProps<T extends object>
  extends Omit<AriaListBoxSectionProps<T>, "className" | "children"> {
  /** Muted heading above the section's rows. */
  title?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function ComboBoxSection<T extends object>({ title, className, children, ...props }: ComboBoxSectionProps<T>) {
  return (
    <AriaListBoxSection {...props} className={cx("flex flex-col gap-1 [&:not(:first-child)]:pt-2", className)}>
      {title ? <AriaHeader className="px-2 pt-1 pb-0.5 text-body-2-medium text-text-tertiary">{title}</AriaHeader> : null}
      {children}
    </AriaListBoxSection>
  );
}
