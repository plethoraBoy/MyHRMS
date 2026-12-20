"use client";

import { createContext, useContext } from "react";
import type { ComponentType, ReactNode } from "react";
import {
  Button as AriaButton,
  Disclosure as AriaDisclosure,
  DisclosureGroup as AriaDisclosureGroup,
  DisclosurePanel as AriaDisclosurePanel,
  Heading as AriaHeading,
} from "react-aria-components";
import type {
  DisclosureGroupProps as AriaDisclosureGroupProps,
  DisclosureProps as AriaDisclosureProps,
} from "react-aria-components";
import { RiAddLine, RiArrowDownSLine } from "@remixicon/react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Stacked sections that expand in place: FAQs, settings groups, order details.
 * React Aria's DisclosureGroup gives each header real button semantics with
 * aria-expanded, and a collapsed panel stays `hidden="until-found"`, so
 * find-in-page still reaches its text and opens it.
 *
 *   <Accordion defaultExpandedKeys={["billing"]}>
 *     <AccordionItem id="billing" title="How does billing work?">…</AccordionItem>
 *   </Accordion>
 *
 * Variants: `divided` (hairlines between rows), `contained` (a tray of cards),
 * `separated` (one bordered card per item).
 *
 * The panel eases open on its measured height while the content fades, settles
 * from a 4px lift and sharpens; the indicator turns with it. Reduced motion
 * drops every transition.
 */

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

export type AccordionVariant = "divided" | "contained" | "separated";

const EASE = "ease-[cubic-bezier(0.22,1,0.36,1)]";

const groupClass: Record<AccordionVariant, string> = {
  divided: "flex flex-col divide-y divide-separator-border",
  contained: "flex flex-col gap-[3px] rounded-[26px] bg-background-secondary-default p-[3px] dark:bg-background-primary-default",
  separated: "flex flex-col gap-2",
};

const itemClass: Record<AccordionVariant, string> = {
  divided: "",
  contained: "rounded-[23px] bg-background-primary-default dark:bg-background-secondary-default",
  // Modal's ground, not the card surface: in dark mode the inputs and switch
  // tracks a settings group holds keep their edge against it.
  separated: "rounded-2xl border border-border-button-default bg-background-full shadow-xs",
};

const triggerClass: Record<AccordionVariant, string> = {
  divided: "rounded-lg py-4",
  contained: "rounded-[23px] px-5 py-4",
  separated: "rounded-2xl px-4 py-3.5",
};

const contentClass: Record<AccordionVariant, string> = {
  divided: "pb-4",
  contained: "px-5 pb-5",
  separated: "px-4 pb-4",
};

interface AccordionContextValue {
  variant: AccordionVariant;
  indicator: "chevron" | "plus";
}

const AccordionContext = createContext<AccordionContextValue>({ variant: "divided", indicator: "chevron" });

export interface AccordionProps extends Omit<AriaDisclosureGroupProps, "className" | "children"> {
  variant?: AccordionVariant;
  /** `chevron` flips up; `plus` turns into a close. Default `chevron`. */
  indicator?: "chevron" | "plus";
  className?: string;
  children: ReactNode;
}

export function Accordion({ variant = "divided", indicator = "chevron", className, children, ...props }: AccordionProps) {
  return (
    <AccordionContext.Provider value={{ variant, indicator }}>
      <AriaDisclosureGroup {...props} className={cx(groupClass[variant], className)}>
        {children}
      </AriaDisclosureGroup>
    </AccordionContext.Provider>
  );
}

export interface AccordionItemProps extends Omit<AriaDisclosureProps, "className" | "children"> {
  title: ReactNode;
  /** Supporting line under the title. */
  description?: ReactNode;
  icon?: IconComponent;
  /** Heading level of the title. Default 3. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  className?: string;
  children: ReactNode;
}

export function AccordionItem({
  title,
  description,
  icon: Icon,
  headingLevel = 3,
  className,
  children,
  ...props
}: AccordionItemProps) {
  const { variant, indicator } = useContext(AccordionContext);
  const Indicator = indicator === "plus" ? RiAddLine : RiArrowDownSLine;

  return (
    <AriaDisclosure {...props} className={cx("group/item data-[disabled]:opacity-50", itemClass[variant], className)}>
      <AriaHeading level={headingLevel} className="flex">
        <AriaButton
          slot="trigger"
          className={({ isFocusVisible }) =>
            cx(
              "group/trigger flex w-full cursor-pointer items-center gap-3 text-start outline-none",
              "disabled:cursor-not-allowed",
              isFocusVisible && "ring-2 ring-inset ring-border-focus-ring",
              triggerClass[variant],
            )
          }
        >
          {Icon ? <Icon className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden /> : null}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-headline-medium text-text-primary">{title}</span>
            {description ? <span className="text-body-regular text-text-secondary">{description}</span> : null}
          </span>
          <Indicator
            aria-hidden
            className={cx(
              "size-5 shrink-0 text-foreground-icon-tertiary transition-[rotate,color] duration-300 motion-reduce:transition-none",
              EASE,
              "group-hover/trigger:text-foreground-icon-secondary group-data-[expanded]/item:text-foreground-icon-primary",
              indicator === "plus" ? "group-data-[expanded]/item:rotate-45" : "group-data-[expanded]/item:rotate-180",
            )}
          />
        </AriaButton>
      </AriaHeading>
      <AriaDisclosurePanel
        className={cx(
          "h-(--disclosure-panel-height) overflow-clip transition-[height] duration-300 motion-reduce:transition-none",
          EASE,
        )}
      >
        <div
          className={cx(
            "text-body-regular text-text-secondary",
            "opacity-0 transition-[opacity,translate] duration-300 motion-reduce:transition-none",
            "motion-safe:-translate-y-1",
            "group-data-[expanded]/item:translate-y-0 group-data-[expanded]/item:opacity-100",
            EASE,
            contentClass[variant],
          )}
        >
          {children}
        </div>
      </AriaDisclosurePanel>
    </AriaDisclosure>
  );
}
