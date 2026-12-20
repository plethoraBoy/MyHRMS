"use client";

import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { Group as AriaGroup, TextArea as AriaTextArea } from "react-aria-components";
import type { TextAreaProps as AriaTextAreaProps } from "react-aria-components";
import { HintText } from "@workspace/ui/components/base/input/hint-text";
import { Label } from "@workspace/ui/components/base/input/label";
import {
  TextField,
  TextFieldContext,
  type InputSize,
  type TextFieldProps,
} from "@workspace/ui/components/base/input/input";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Multiline sibling of Input: same TextField, Label and HintText plumbing and
 * the same field shell, so a textarea and an input in one form line up.
 *
 *   TextareaBase   the shell around React Aria's TextArea
 *   Textarea       TextField → Label → TextareaBase → hint / counter
 *
 * Extras over the single-line field:
 *   - `rows` sets the resting height
 *   - `autoResize` grows line by line up to `maxRows`, then scrolls
 *   - `resize` exposes the native handle (forced off while auto-resizing)
 *   - `showCount` pairs with `maxLength` for a live counter
 */

type TextareaSize = InputSize;

export type TextareaResize = "none" | "vertical";

export interface TextareaBaseProps
  extends Omit<AriaTextAreaProps, "size" | "className" | "rows"> {
  size?: TextareaSize;
  className?: string;
  rows?: number;
  autoResize?: boolean;
  maxRows?: number;
  resize?: TextareaResize;
  fieldClassName?: string;
  ref?: Ref<HTMLTextAreaElement>;
  groupRef?: Ref<HTMLDivElement>;
}

/** Fallback line box for text-body-regular (14/20) before styles resolve. */
const FALLBACK_LINE_HEIGHT = 20;

export function TextareaBase({
  size: sizeProp,
  rows = 3,
  autoResize = false,
  maxRows,
  resize = "vertical",
  fieldClassName,
  className,
  ref,
  groupRef,
  onInput,
  ...textareaProps
}: TextareaBaseProps) {
  const ctx = useContext(TextFieldContext);
  const size: TextareaSize = sizeProp ?? ctx.size ?? "medium";
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);

  const attachRef = (node: HTMLTextAreaElement | null) => {
    innerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as { current: HTMLTextAreaElement | null }).current = node;
  };

  // Measure from zero so the field shrinks as well as grows. The computed line
  // box keeps floor and ceiling honest when a consumer overrides the type.
  const fit = () => {
    const field = innerRef.current;
    if (!field) return;
    if (!autoResize) {
      field.style.height = "";
      field.style.maxHeight = "";
      field.style.overflowY = "";
      setOverflowing(false);
      return;
    }
    const line = parseFloat(window.getComputedStyle(field).lineHeight) || FALLBACK_LINE_HEIGHT;
    const ceiling = maxRows ? maxRows * line : Infinity;
    field.style.height = "0px";
    const next = Math.max(field.scrollHeight, rows * line);
    field.style.height = `${Math.min(next, ceiling)}px`;
    field.style.maxHeight = maxRows ? `${ceiling}px` : "";
    field.style.overflowY = next > ceiling ? "auto" : "hidden";
    setOverflowing(next > ceiling);
  };

  // No dependency list: an uncontrolled field re-renders nothing while typing,
  // so onInput handles keystrokes and this catches every other value change
  // (controlled parent, form reset, autofill).
  useLayoutEffect(fit);

  return (
    <AriaGroup
      ref={groupRef}
      className={({ isFocusWithin, isHovered, isDisabled, isInvalid }) =>
        cx(
          "relative flex w-full flex-col rounded-xl border border-border-button-default bg-background-primary-default text-foreground-icon-tertiary",
          "transition-[background-color,border-color,box-shadow,color] duration-[var(--input-transition-ms)] ease",
          size === "small" ? "px-1.5 py-2" : "p-2",
          isHovered && !isFocusWithin && !isDisabled && !isInvalid && "border-border-button-hover",
          isFocusWithin && !isDisabled && !isInvalid && "border-accent-500 ring-2 ring-accent-500/20",
          isDisabled && "bg-input-disabled-background text-input-disabled-foreground",
          isInvalid && "border-border-error-default bg-background-tertiary-error text-foreground-icon-error",
          ctx.fieldClassName,
          fieldClassName,
        )
      }
    >
      <AriaTextArea
        ref={attachRef}
        rows={rows}
        {...textareaProps}
        onInput={(event) => {
          fit();
          onInput?.(event);
        }}
        className={cx(
          "m-0 block w-full min-w-0 border-0 bg-transparent p-0 px-1 outline-none",
          "font-sans text-body-regular text-text-primary",
          "placeholder:text-text-placeholder focus:placeholder:text-text-primary",
          "disabled:cursor-not-allowed disabled:text-input-disabled-text disabled:placeholder:text-input-disabled-text",
          "aria-invalid:placeholder:text-text-error-placeholder",
          autoResize ? "resize-none" : resize === "vertical" ? "resize-y" : "resize-none",
          ctx.inputClassName,
          className,
        )}
      />
      {overflowing && <span aria-hidden className="pointer-events-none absolute inset-x-2 bottom-0 h-px bg-separator-border" />}
    </AriaGroup>
  );
}

TextareaBase.displayName = "TextareaBase";

export interface TextareaProps
  extends Omit<TextFieldProps, "children">,
    Pick<
      TextareaBaseProps,
      "rows" | "autoResize" | "maxRows" | "resize" | "fieldClassName" | "groupRef" | "ref"
    > {
  label?: ReactNode;
  hint?: ReactNode;
  tooltip?: boolean | string;
  placeholder?: string;
  maxLength?: number;
  showCount?: boolean;
}

export function Textarea({
  label,
  hint,
  tooltip,
  placeholder,
  rows,
  autoResize,
  maxRows,
  resize,
  maxLength,
  showCount = false,
  fieldClassName,
  ref,
  groupRef,
  className,
  value,
  defaultValue,
  onChange,
  ...textFieldProps
}: TextareaProps) {
  // The counter needs the value, which React Aria's render props don't carry:
  // controlled fields read the prop, uncontrolled ones track the length here.
  const [typedLength, setTypedLength] = useState(() => (defaultValue ?? "").length);
  const count = value !== undefined ? value.length : typedLength;

  return (
    <TextField
      {...textFieldProps}
      value={value}
      defaultValue={defaultValue}
      onChange={(next) => {
        if (showCount && value === undefined) setTypedLength(next.length);
        onChange?.(next);
      }}
      className={className}
      aria-label={
        textFieldProps["aria-label"] ??
        (!label && typeof placeholder === "string" ? placeholder : undefined)
      }
    >
      {({ isRequired, isInvalid }) => (
        <>
          {label && (
            <Label isRequired={isRequired} isInvalid={isInvalid} tooltip={tooltip}>
              {label}
            </Label>
          )}
          <TextareaBase
            ref={ref}
            groupRef={groupRef}
            placeholder={placeholder}
            rows={rows}
            autoResize={autoResize}
            maxRows={maxRows}
            resize={resize}
            maxLength={maxLength}
            fieldClassName={fieldClassName}
          />
          {(hint || showCount) && (
            <div className="flex w-full items-start justify-between gap-3">
              {hint && <HintText isInvalid={isInvalid}>{hint}</HintText>}
              {showCount && (
                <span
                  className={cx(
                    "ms-auto shrink-0 pt-px text-caption-1-medium tabular-nums text-text-tertiary",
                    isInvalid && "text-text-error-primary",
                  )}
                >
                  {maxLength ? `${count}/${maxLength}` : count}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </TextField>
  );
}

Textarea.displayName = "Textarea";
