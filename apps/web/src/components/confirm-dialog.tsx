"use client";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";

/**
 * Central destructive-action confirmation. Replaces window.confirm so the
 * question is a styled, accessible dialog with semantic warning copy.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  danger = true,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal isOpen={open} role="alertdialog" onOpenChange={(next) => (!next ? onCancel() : undefined)}>
      <ModalHeader title={title} description={description} />
      <ModalBody>
        {description ? <p className="text-body-2-regular text-text-secondary">{description}</p> : null}
      </ModalBody>
      <ModalFooter>        <Button variant="secondary" size="small" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant={danger ? "danger" : "primary"} size="small" onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
