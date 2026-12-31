"use client";

import {
  createContext,
  useContext,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
} from "react";
import { RiEyeLine, RiEyeOffLine } from "@remixicon/react";
import {
  FieldError as AriaFieldError,
  Group as AriaGroup,
  Input as AriaInput,
  TextField as AriaTextField,
  useLocale,
} from "react-aria-components";
import type {
  FieldErrorProps as AriaFieldErrorProps,
  InputProps as AriaInputProps,
  TextFieldProps as AriaTextFieldProps,
} from "react-aria-components";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { cx } from "@workspace/ui/utils/cx";
import { Label } from "./label";
import { HintText, hintTextClassName } from "./hint-text";

/**
 * Text input family.
 *
 *   TextField   the React Aria field: label/input/hint wiring, validation i18n.
 *   InputBase   the visual shell: adornments, icons, editable input.
 *   Input       the composed, opinionated field most screens use.
 *
 * Keeping the shell separate from the field means other value editors
 * (textarea, combo boxes, time fields) can share the same surface and states
 * without re-implementing them.
 */

export type InputSize = "medium" | "small";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export interface TextFieldContextValue {
  size?: InputSize;
  fieldClassName?: string;
  inputClassName?: string;
}

export const TextFieldContext = createContext<TextFieldContextValue>({});

export interface TextFieldProps
  extends Omit<AriaTextFieldProps, "className">,
    TextFieldContextValue {
  className?: string;
  children?:
    | ReactNode
    | ((state: {
        isRequired: boolean;
        isInvalid: boolean;
        isDisabled: boolean;
        isReadOnly: boolean;
      }) => ReactNode);
}

export function TextField({
  size = "medium",
  fieldClassName,
  inputClassName,
  className,
  children,
  ...props
}: TextFieldProps) {
  return (
    <TextFieldContext.Provider value={{ size, fieldClassName, inputClassName }}>
      <AriaTextField
        {...props}
        data-input-size={size}
        className={cx("group flex h-max w-full flex-col items-start gap-1", className)}
      >
        {children as never}
      </AriaTextField>
    </TextFieldContext.Provider>
  );
}

TextField.displayName = "TextField";

/* -------------------------------------------------------------------------- */
/*  InputBase - the shared field shell                                        */
/* -------------------------------------------------------------------------- */

export interface InputBaseProps extends Omit<AriaInputProps, "size" | "className"> {
  size?: InputSize;
  className?: string;
  leadingIcon?: IconComponent;
  trailingIcon?: IconComponent;
  leadingAddon?: ReactNode;
  trailingAddon?: ReactNode;
  fieldClassName?: string;
  ref?: Ref<HTMLInputElement>;
  groupRef?: Ref<HTMLDivElement>;
}

const fieldBase = [
  "relative flex w-full items-center rounded-xl",
  "bg-background-primary-default text-foreground-icon-tertiary",
  "border border-border-button-default",
  "transition-[background-color,border-color,box-shadow,color] duration-[var(--input-transition-ms)] ease",
].join(" ");

const fieldSize: Record<InputSize, string> = {
  medium: "min-h-9 p-2",
  small: "h-8 px-1.5 py-2",
};

const fieldWithAddonSize: Record<InputSize, string> = {
  medium: "min-h-9 py-2 pe-2 ps-1",
  small: "h-8 py-2 pe-1.5 ps-1",
};

const inputElement = [
  "m-0 min-w-0 flex-1 border-0 bg-transparent p-0 outline-none",
  "font-sans text-body-regular text-text-primary",
  "placeholder:text-text-placeholder",
  "focus:placeholder:text-text-primary",
  "disabled:cursor-not-allowed disabled:text-input-disabled-text disabled:placeholder:text-input-disabled-text",
  "aria-invalid:placeholder:text-text-error-placeholder",
].join(" ");

export const inputElementClassName = inputElement;

export interface InputFieldState {
  isFocusWithin: boolean;
  isHovered: boolean;
  isDisabled: boolean;
  isInvalid: boolean;
}

/** The shell's state-dependent classes, shared by every field that reuses it. */
export function inputFieldClassName(
  { isFocusWithin, isHovered, isDisabled, isInvalid }: InputFieldState,
  size: InputSize = "medium",
  hasAddon = false,
) {
  return cx(
    fieldBase,
    hasAddon ? fieldWithAddonSize[size] : fieldSize[size],
    isHovered && !isFocusWithin && !isDisabled && !isInvalid && "border-border-button-hover",
    isFocusWithin && !isDisabled && !isInvalid &&
      "border-accent-500 ring-2 ring-accent-500/20",
    isDisabled && "bg-input-disabled-background text-input-disabled-foreground",
    isInvalid && "border-border-error-default bg-background-tertiary-error text-foreground-icon-error",
  );
}

export function InputBase({
  size: sizeProp,
  leadingIcon: Leading,
  trailingIcon: Trailing,
  leadingAddon,
  trailingAddon,
  fieldClassName,
  className,
  ref,
  groupRef,
  ...inputProps
}: InputBaseProps) {
  const { direction } = useLocale();
  const ctx = useContext(TextFieldContext);
  const size = sizeProp ?? ctx.size ?? "medium";
  const hasAddon = leadingAddon !== undefined && leadingAddon !== null;

  return (
    <AriaGroup
      ref={groupRef}
      className={(state) =>
        cx(inputFieldClassName(state, size, hasAddon), ctx.fieldClassName, fieldClassName)
      }
    >
      <div className="flex min-w-0 w-full items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-0.5">
          {hasAddon ? (
            leadingAddon
          ) : Leading ? (
            <Leading className="size-5 shrink-0" aria-hidden />
          ) : null}
          <AriaInput
            ref={ref}
            {...inputProps}
            className={cx(
              inputElement,
              direction === "rtl" ? "pr-1 text-right" : "pl-1 text-left",
              ctx.inputClassName,
              className,
            )}
          />
        </div>
        {trailingAddon ?? (Trailing ? <Trailing className="size-5 shrink-0" aria-hidden /> : null)}
      </div>
    </AriaGroup>
  );
}

InputBase.displayName = "InputBase";

/* -------------------------------------------------------------------------- */
/*  Input - the composed field                                                */
/* -------------------------------------------------------------------------- */

export interface InputProps
  extends Omit<TextFieldProps, "children">,
    Pick<
      InputBaseProps,
      | "leadingIcon"
      | "trailingIcon"
      | "leadingAddon"
      | "trailingAddon"
      | "fieldClassName"
      | "groupRef"
      | "ref"
    > {
  label?: ReactNode;
  hint?: ReactNode;
  /** Rendered in the hint slot while the field is invalid. */
  errorMessage?: AriaFieldErrorProps["children"];
  tooltip?: boolean | string;
  placeholder?: string;
  /** Direction of the value itself, independent of the surrounding layout. */
  inputDir?: "ltr" | "rtl" | "auto";
}

export function Input({
  label,
  hint,
  errorMessage,
  tooltip,
  placeholder,
  inputDir,
  leadingIcon,
  trailingIcon,
  leadingAddon,
  trailingAddon,
  fieldClassName,
  ref,
  groupRef,
  className,
  autoComplete = "off",
  ...textFieldProps
}: InputProps) {
  const { type, ...fieldProps } = textFieldProps;
  const isPassword = type === "password";
  const [showPassword, setShowPassword] = useState(false);

  return (
    <TextField
      {...fieldProps}
      className={className}
      // Keep an explicit aria-label; only fall back to the placeholder for an
      // unlabelled field that has no other accessible name.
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
          <InputBase
            dir={inputDir ?? (["email", "url", "tel"].includes(type ?? "") ? "ltr" : undefined)}
            ref={ref}
            groupRef={groupRef}
            autoComplete={autoComplete}
            type={isPassword ? (showPassword ? "text" : "password") : type}
            placeholder={placeholder}
            leadingIcon={leadingIcon}
            trailingIcon={trailingIcon}
            leadingAddon={leadingAddon}
            trailingAddon={
              isPassword ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  iconOnly
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  leadingIcon={showPassword ? RiEyeOffLine : RiEyeLine}
                  onClick={() => setShowPassword((value) => !value)}
                />
              ) : (
                trailingAddon
              )
            }
            fieldClassName={fieldClassName}
          />
          {isInvalid && errorMessage != null ? (
            <AriaFieldError className={hintTextClassName(true)}>{errorMessage}</AriaFieldError>
          ) : (
            hint && <HintText isInvalid={isInvalid}>{hint}</HintText>
          )}
        </>
      )}
    </TextField>
  );
}

Input.displayName = "Input";
