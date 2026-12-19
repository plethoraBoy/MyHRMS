"use client";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";

import type { Row } from "./studio-ui";

export interface StudioField {
  key: string;
  label: string;
  type?: string;
}

interface StudioFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  fields: StudioField[];
  form: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onSubmit: () => void;
  submitLabel: string;
  disabled: boolean;
}

/** One modal shell for every studio create/edit form. */
export function StudioFormModal({
  open,
  onOpenChange,
  title,
  description,
  fields,
  form,
  onChange,
  onSubmit,
  submitLabel,
  disabled,
}: StudioFormModalProps) {
  return (
    <Modal size="md" aria-label={title} isOpen={open} onOpenChange={onOpenChange}>
      <ModalHeader title={title} description={description} />
      <ModalBody className="flex flex-col gap-3 py-2">
        {fields.map((field) => (
          <Input
            key={field.key}
            label={field.label}
            type={field.type}
            value={form[field.key] ?? ""}
            onChange={(value) => onChange(field.key, value)}
          />
        ))}
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" size="small" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button variant="primary" size="small" disabled={disabled} onClick={onSubmit}>
          {submitLabel}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

interface StudioFormsProps {
  form: Record<string, string>;
  onChange: (key: string, value: string) => void;
  integrationOpen: boolean;
  setIntegrationOpen: (open: boolean) => void;
  entityOpen: boolean;
  setEntityOpen: (open: boolean) => void;
  columnOpen: boolean;
  setColumnOpen: (open: boolean) => void;
  planOpen: boolean;
  setPlanOpen: (open: boolean) => void;
  moduleOpen: boolean;
  setModuleOpen: (open: boolean) => void;
  apiOpen: boolean;
  setApiOpen: (open: boolean) => void;
  featureOpen: boolean;
  setFeatureOpen: (open: boolean) => void;
  onSubmitIntegration: () => void;
  onSubmitEntity: () => void;
  onSubmitColumn: () => void;
  onSubmitPlan: () => void;
  onSubmitModule: () => void;
  onSubmitApi: () => void;
  onSubmitFeature: () => void;
}

const fields = (...keys: string[]): StudioField[] =>
  keys.map((key) => ({
    key,
    label: key.replaceAll("_", " ").replace(/^./, (char) => char.toUpperCase()),
  }));

export function StudioForms(props: StudioFormsProps) {
  const { form, onChange } = props;
  const has = (...keys: string[]) => keys.every((key) => form[key]?.trim());

  return (
    <>
      <StudioFormModal
        open={props.integrationOpen}
        onOpenChange={props.setIntegrationOpen}
        title="New integration"
        description="Secrets are encrypted at rest and never returned to the browser."
        fields={[
          { key: "code", label: "Code" },
          { key: "name", label: "Name" },
          { key: "endpoint", label: "Endpoint" },
          { key: "secret", label: "Secret", type: "password" },
        ]}
        form={form}
        onChange={onChange}
        onSubmit={props.onSubmitIntegration}
        submitLabel="Register"
        disabled={!has("code", "name", "endpoint")}
      />
      <StudioFormModal
        open={props.entityOpen}
        onOpenChange={props.setEntityOpen}
        title="New entity"
        description="Tenant entities live in each tenant database; platform entities in admin_hrms."
        fields={fields("code", "name", "module_code", "owner", "target_schema")}
        form={form}
        onChange={onChange}
        onSubmit={props.onSubmitEntity}
        submitLabel="Create"
        disabled={!has("code", "name")}
      />
      <StudioFormModal
        open={props.columnOpen}
        onOpenChange={props.setColumnOpen}
        title="Add column"
        description="Identifier and type are validated before DDL generation."
        fields={fields("name", "data_type")}
        form={form}
        onChange={onChange}
        onSubmit={props.onSubmitColumn}
        submitLabel="Add"
        disabled={!has("name", "data_type")}
      />
      <StudioFormModal
        open={props.planOpen}
        onOpenChange={props.setPlanOpen}
        title="New plan"
        description="Assign modules to the plan, then sync tenant entitlements."
        fields={fields("code", "name", "description", "price_cents")}
        form={form}
        onChange={onChange}
        onSubmit={props.onSubmitPlan}
        submitLabel="Create"
        disabled={!has("code", "name")}
      />
      <StudioFormModal
        open={props.moduleOpen}
        onOpenChange={props.setModuleOpen}
        title="Create module"
        description="Starts as draft. Generate scaffolding, validate it, then publish."
        fields={fields(
          "code",
          "name",
          "description",
          "category",
          "icon",
          "frontend_route",
          "backend_service",
          "api_namespace",
        )}
        form={form}
        onChange={onChange}
        onSubmit={props.onSubmitModule}
        submitLabel="Create draft"
        disabled={!has("code", "name")}
      />
      <StudioFormModal
        open={props.apiOpen}
        onOpenChange={props.setApiOpen}
        title="Register API"
        description="Starts as draft. Generate compiles a tenant-scoped handler for the owning service; activation requires a successful test call."
        fields={fields(
          "identifier",
          "name",
          "method",
          "path",
          "service",
          "module_code",
          "permission",
          "description",
        )}
        form={form}
        onChange={onChange}
        onSubmit={props.onSubmitApi}
        submitLabel="Register"
        disabled={!has("identifier", "path", "service")}
      />
      <StudioFormModal
        open={props.featureOpen}
        onOpenChange={props.setFeatureOpen}
        title="Create feature"
        description="Feature flags are evaluated server-side per tenant."
        fields={fields("code", "module_code", "name", "description")}
        form={form}
        onChange={onChange}
        onSubmit={props.onSubmitFeature}
        submitLabel="Create"
        disabled={!has("code", "module_code", "name")}
      />
    </>
  );
}

export function ModuleDetailModal({
  detail,
  onClose,
}: {
  detail: { code: string; data: Row } | null;
  onClose: () => void;
}) {
  return (
    <Modal size="lg" isOpen={detail !== null} onOpenChange={(open) => !open && onClose()}>
      <ModalHeader
        title={`${detail?.code} module`}
        description="Dependencies, APIs, features and tenant assignments."
      />
      <ModalBody className="py-2">
        {detail && (
          <pre className="overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular text-text-primary">
            {JSON.stringify(detail.data, null, 2)}
          </pre>
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="primary" size="small" onClick={onClose}>
          Close
        </Button>
      </ModalFooter>
    </Modal>
  );
}
