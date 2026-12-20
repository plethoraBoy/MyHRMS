"use client";

import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form";

import { Input, type InputProps } from "@workspace/ui/components/base/input/input";

/**
 * React Hook Form bound Input: label, hint and error wiring stay identical on
 * every HRMS form instead of being re-assembled per screen.
 */
export interface FormFieldProps<T extends FieldValues>
  extends Omit<InputProps, "name" | "value" | "onChange" | "onBlur"> {
  control: Control<T>;
  name: FieldPath<T>;
}

export function FormField<T extends FieldValues>({ control, name, ...props }: FormFieldProps<T>) {
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <Input
          {...props}
          name={field.name}
          value={String(field.value ?? "")}
          onChange={field.onChange}
          onBlur={field.onBlur}
          isInvalid={fieldState.invalid}
          errorMessage={fieldState.error?.message}
        />
      )}
    />
  );
}
