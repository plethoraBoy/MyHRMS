"use client";

import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useId,
  useLayoutEffect,
  useState,
} from "react";
import type { ComponentType, ReactElement, ReactNode } from "react";
import {
  Dialog as AriaDialog,
  DialogTrigger as AriaDialogTrigger,
  Heading as AriaHeading,
  Modal as AriaModal,
  ModalOverlay as AriaModalOverlay,
  OverlayTriggerStateContext,
  Pressable,
} from "react-aria-components";
import type { DialogRenderProps, DialogTriggerProps, ModalOverlayProps } from "react-aria-components";
import { RiErrorWarningLine } from "@remixicon/react";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { CloseButton } from "@workspace/ui/components/base/buttons/close-button";
import { SpinnerGlyph } from "@workspace/ui/components/base/spinner/spinner";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { cx } from "@workspace/ui/utils/cx";

/**
 * A centred dialog over a dimmed page, on React Aria's
 * ModalOverlay / Modal / Dialog: focus is trapped and returns to the trigger,
 * the page behind stops scrolling, and Escape or the backdrop dismisses.
 *
 *   <ModalTrigger>
 *     <Button>Invite</Button>
 *     <Modal>
 *       {({ close }) => (
 *         <>
 *           <ModalHeader title="Invite teammates" description="…" />
 *           <ModalBody>…</ModalBody>
 *           <ModalFooter>
 *             <Button variant="secondary" onClick={close}>Cancel</Button>
 *             <Button onClick={close}>Send</Button>
 *           </ModalFooter>
 *         </>
 *       )}
 *     </Modal>
 *   </ModalTrigger>
 *
 * Or drive it from your own state with `isOpen` / `onOpenChange`.
 * `AlertDialog` is the interrupting-confirm preset: role alertdialog, no
 * backdrop dismissal, focus starts on Cancel.
 *
 * The panel fades and settles from a slightly smaller scale on the iOS sheet
 * curve; reduced motion keeps the fade and drops the scale.
 */

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

export type ModalSize = "sm" | "md" | "lg" | "xl";

const overlayClass =
  "group/modal fixed inset-x-0 top-0 z-100 flex h-(--visual-viewport-height) items-center justify-center p-4 sm:p-6";

const backdropClass = [
  "absolute inset-0 bg-neutral-950/60 backdrop-blur-[2px]",
  "transition-opacity duration-300 ease-out",
  "group-data-[entering]/modal:opacity-0 group-data-[exiting]/modal:opacity-0",
].join(" ");

const modalClass = [
  "relative flex max-h-full w-full flex-col outline-none",
  "transform-gpu transition-[opacity,scale] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
  "data-[entering]:opacity-0 data-[exiting]:opacity-0",
  "motion-safe:data-[entering]:scale-[0.96] motion-safe:data-[exiting]:scale-[0.96]",
].join(" ");

const dialogClass = [
  // overflow-clip rather than hidden: a hidden box is still programmatically
  // scrollable, so focusing a clipped field could scroll the whole panel.
  "flex min-h-0 flex-col gap-2 overflow-clip rounded-3xl border border-border-button-default bg-background-primary-default py-4 shadow-xl outline-none",
].join(" ");

const sizeClass: Record<ModalSize, string> = {
  sm: "max-w-[400px]",
  md: "max-w-[480px]",
  lg: "max-w-[640px]",
  xl: "max-w-[800px]",
};

/* ---------------------------------------------------------------- context */

interface ModalContextValue {
  descriptionId: string;
  setDescribed: (described: boolean) => void;
}

const ModalContext = createContext<ModalContextValue | null>(null);

/** Closes the surrounding Modal, Drawer or AlertDialog. */
export function useModalClose() {
  const state = useContext(OverlayTriggerStateContext);
  return () => state?.close();
}

/* ---------------------------------------------------------------- trigger */

export interface ModalTriggerProps extends Omit<DialogTriggerProps, "children"> {
  /** The trigger element followed by the Modal (or AlertDialog). */
  children: ReactNode;
}

export function ModalTrigger({ children, ...props }: ModalTriggerProps) {
  const [trigger, ...rest] = Children.toArray(children);
  return (
    <AriaDialogTrigger {...props}>
      {isValidElement(trigger) ? (
        <Pressable>{trigger as ReactElement<Record<string, unknown>, string>}</Pressable>
      ) : (
        trigger
      )}
      {rest}
    </AriaDialogTrigger>
  );
}

/* ------------------------------------------------------------------ modal */

export interface ModalProps extends Omit<ModalOverlayProps, "children" | "className" | "style"> {
  size?: ModalSize;
  role?: "dialog" | "alertdialog";
  "aria-label"?: string;
  /** Classes for the panel surface. */
  className?: string;
  /** Classes for the full-screen overlay, e.g. to align the panel to the top. */
  overlayClassName?: string;
  children: ReactNode | ((renderProps: DialogRenderProps) => ReactNode);
}

export function Modal({
  size = "md",
  role,
  "aria-label": ariaLabel,
  className,
  overlayClassName,
  isDismissable = true,
  children,
  ...props
}: ModalProps) {
  const direction = useDirection();
  return (
    <AriaModalOverlay
      {...props}
      dir={direction}
      isDismissable={isDismissable}
      className={cx(overlayClass, overlayClassName)}
    >
      <div aria-hidden className={backdropClass} />
      <AriaModal className={cx(modalClass, sizeClass[size])}>
        <ModalDialog role={role} aria-label={ariaLabel} className={className}>
          {children}
        </ModalDialog>
      </AriaModal>
    </AriaModalOverlay>
  );
}

export interface ModalDialogProps {
  role?: "dialog" | "alertdialog";
  "aria-label"?: string;
  className?: string;
  children: ReactNode | ((renderProps: DialogRenderProps) => ReactNode);
}

/**
 * The panel surface and dialog element shared by Modal and Drawer. The
 * ModalHeader names it, and wires its description to `aria-describedby`.
 */
export function ModalDialog({ role, "aria-label": ariaLabel, className, children }: ModalDialogProps) {
  const descriptionId = useId();
  const [described, setDescribed] = useState(false);

  return (
    <AriaDialog
      role={role}
      aria-label={ariaLabel}
      aria-describedby={described ? descriptionId : undefined}
      className={cx(dialogClass, className)}
    >
      {(renderProps) => (
        <ModalContext.Provider value={{ descriptionId, setDescribed }}>
          {typeof children === "function" ? children(renderProps) : children}
        </ModalContext.Provider>
      )}
    </AriaDialog>
  );
}

/* ---------------------------------------------------------------- content */

export interface ModalHeaderProps {
  title: ReactNode;
  /** Supporting copy; announced as the dialog's description. */
  description?: ReactNode;
  icon?: IconComponent;
  tone?: "default" | "danger";
  showCloseButton?: boolean;
  closeLabel?: string;
  className?: string;
  /** Extra content under the description, e.g. tabs or a step indicator. */
  children?: ReactNode;
}

export function ModalHeader({
  title,
  description,
  icon: Icon,
  tone = "default",
  showCloseButton = true,
  closeLabel = "Close",
  className,
  children,
}: ModalHeaderProps) {
  const context = useContext(ModalContext);
  const close = useModalClose();
  const setDescribed = context?.setDescribed;
  const hasDescription = description != null && description !== false;

  useLayoutEffect(() => {
    if (!hasDescription || !setDescribed) return;
    setDescribed(true);
    return () => setDescribed(false);
  }, [hasDescription, setDescribed]);

  return (
    <div className={cx("flex shrink-0 items-start gap-3 px-4", className)}>
      <div className="flex min-w-0 flex-1 flex-col">
        {Icon ? (
          <span
            className={cx(
              "mb-3 flex size-10 shrink-0 items-center justify-center rounded-full",
              tone === "danger"
                ? "bg-notification-error-background text-notification-error-foreground"
                : "bg-background-tertiary-default text-foreground-icon-secondary",
            )}
          >
            <Icon className="size-5" aria-hidden />
          </span>
        ) : null}
        {/* A label, not a headline: the panel's content should lead. The row
         * also centres the 24px close button and spaces the description. */}
        <AriaHeading slot="title" className="py-1 text-body-medium text-text-primary">
          {title}
        </AriaHeading>
        {hasDescription ? (
          <p id={context?.descriptionId} className="text-body-regular text-text-secondary">
            {description}
          </p>
        ) : null}
        {children}
      </div>
      {showCloseButton ? (
        <CloseButton size="sm" aria-label={closeLabel} onClick={close} className="mt-0.5 -me-1 shrink-0" />
      ) : null}
    </div>
  );
}

export interface ModalBodyProps {
  className?: string;
  children: ReactNode;
}

/**
 * Content between header and footer. When the panel hits the viewport height
 * this region scrolls on its own: header and footer stay put, and the top
 * edge softens with the shared scroll fade.
 *
 * As the last child it absorbs the panel's bottom padding into the scroller,
 * so a long list can scroll right to the edge instead of stopping 16px short.
 */
export function ModalBody({ className, children }: ModalBodyProps) {
  const fade = useScrollFade();
  return (
    <div className="group/body relative flex min-h-0 flex-1 flex-col last:-mb-4">
      <div
        onScroll={fade.onScroll}
        className={cx(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-1 text-body-regular text-text-secondary group-last/body:pb-4",
          className,
        )}
      >
        {children}
      </div>
      <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
    </div>
  );
}

export function ModalFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cx(
        // Phones stack full-width with the primary action first; from sm up
        // the actions trail in one row.
        "mt-2 flex shrink-0 flex-col-reverse gap-2 px-4 sm:flex-row sm:items-center sm:justify-end",
        className,
      )}
    >
      {children}
    </div>
  );
}

/* ------------------------------------------------------------ alert dialog */

export interface AlertDialogProps
  extends Omit<ModalProps, "children" | "role" | "aria-label" | "isDismissable"> {
  title: ReactNode;
  description?: ReactNode;
  variant?: "danger" | "default";
  icon?: IconComponent | false;
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  /**
   * Runs on confirm. Return a promise to keep the dialog open until it
   * settles: Cancel disables and the confirm button turns busy. It closes on
   * success and stays open on failure.
   */
  onConfirm?: () => void | Promise<unknown>;
  onCancel?: () => void;
  pendingLabel?: ReactNode;
  isConfirmDisabled?: boolean;
  isDismissable?: boolean;
  children?: ReactNode;
}

function PendingGlyph({ className }: { className?: string }) {
  return <SpinnerGlyph size="sm" className={cx(className, "text-current")} />;
}

export function AlertDialog({
  title,
  description,
  variant = "danger",
  icon = RiErrorWarningLine,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  pendingLabel,
  isConfirmDisabled = false,
  isDismissable = false,
  size = "sm",
  children,
  ...props
}: AlertDialogProps) {
  const [pending, setPending] = useState(false);

  return (
    <Modal
      {...props}
      size={size}
      role="alertdialog"
      isDismissable={isDismissable && !pending}
      isKeyboardDismissDisabled={pending}
    >
      {({ close }) => {
        const confirm = async () => {
          if (pending) return;
          const result = onConfirm?.();
          if (!result || typeof result.then !== "function") return close();
          setPending(true);
          try {
            await result;
            close();
          } catch {
            // Stay open; the caller reports the failure.
          } finally {
            setPending(false);
          }
        };

        return (
          <>
            <ModalHeader
              title={title}
              description={description}
              icon={icon || undefined}
              tone={variant === "danger" ? "danger" : "default"}
              showCloseButton={false}
            />
            {children ? <ModalBody>{children}</ModalBody> : null}
            <ModalFooter>
              <Button
                variant="secondary"
                autoFocus
                disabled={pending}
                onClick={() => {
                  onCancel?.();
                  close();
                }}
              >
                {cancelLabel}
              </Button>
              <Button
                variant={variant === "danger" ? "danger" : "primary"}
                disabled={isConfirmDisabled}
                aria-busy={pending || undefined}
                leadingIcon={pending ? PendingGlyph : undefined}
                onClick={confirm}
              >
                {pending && pendingLabel ? pendingLabel : confirmLabel}
              </Button>
            </ModalFooter>
          </>
        );
      }}
    </Modal>
  );
}
