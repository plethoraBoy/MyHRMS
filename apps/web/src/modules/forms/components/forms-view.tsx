"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiDeleteBinLine, RiInputField } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import type { DynamicFormRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useDynamicForms } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

interface FieldDraft {
  /** Stable list identity (the `key` below is the form field's own key). */
  id: string;
  key: string;
  label: string;
  type: string;
  required: boolean;
  options: string;
}

const FIELD_TYPES = ["text", "number", "date", "textarea", "select"];

const emptyField = (): FieldDraft => ({ id: crypto.randomUUID(), key: "", label: "", type: "text", required: false, options: "" });

export function FormsView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.documentsManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const forms = useDynamicForms();
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [fieldDrafts, setFieldDrafts] = useState<FieldDraft[]>([
    { id: crypto.randomUUID(), key: "asset_tag", label: "Asset tag", type: "text", required: true, options: "" },
    { id: crypto.randomUUID(), key: "quantity", label: "Quantity", type: "number", required: true, options: "" },
  ]);
  const [fillTarget, setFillTarget] = useState<DynamicFormRow | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [submissionsFor, setSubmissionsFor] = useState<string | null>(null);

  const submissions = useQuery({
    queryKey: ["forms", "submissions", submissionsFor],
    queryFn: () => api.formSubmissions(submissionsFor as string),
    enabled: submissionsFor !== null && canManage,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["forms"] });
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const updateField = (index: number, patch: Partial<FieldDraft>) =>
    setFieldDrafts((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));

  const fieldsValid =
    fieldDrafts.length > 0 &&
    fieldDrafts.every(
      (f) =>
        /^[A-Za-z0-9_]+$/.test(f.key) &&
        (f.type !== "select" || f.options.split(",").map((o) => o.trim()).some(Boolean)),
    );

  const create = useMutation({
    mutationFn: () => {
      const fields = fieldDrafts.map((f) => ({
        key: f.key.trim(),
        label: f.label.trim() || f.key.trim(),
        type: f.type,
        required: f.required,
        ...(f.type === "select"
          ? { options: f.options.split(",").map((o) => o.trim()).filter(Boolean) }
          : {}),
      }));
      return api.createDynamicForm({ title, description: description || undefined, fields });
    },
    onSuccess: () => { setTitle(""); setDescription(""); setError(null); toast.success("Form created."); refresh(); },
    onError: (err) => fail(err, "Unable to create form"),
  });

  const submit = useMutation({
    mutationFn: () => api.submitDynamicForm(fillTarget?.id as string, { data: values }),
    onSuccess: () => { setFillTarget(null); setValues({}); setError(null); toast.success("Response submitted."); refresh(); },
    onError: (err) => fail(err, "Unable to submit response"),
  });

  const columns: DataTableColumn<DynamicFormRow>[] = [
    { id: "title", header: "Form", isRowHeader: true, cell: (row) => row.title },
    { id: "fields", header: "Fields", cell: (row) => `${row.fields.length} field(s)` },
    { id: "active", header: "Active", cell: (row) => (row.is_active ? "Yes" : "No") },
    { id: "created", header: "Created", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex gap-1">
          <Button variant="ghost" size="xs" onClick={() => { setFillTarget(row); setValues({}); }}>Fill</Button>
          {canManage && (
            <Button variant="ghost" size="xs" onClick={() => setSubmissionsFor(submissionsFor === row.id ? null : row.id)}>
              Responses
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Dynamic forms"
        description="No-code HR forms: define fields once, collect tenant submissions."
        actions={
          canManage ? (
            <ModalTrigger>
              <Button variant="primary" size="small" leadingIcon={RiAddLine}>New form</Button>
              <Modal size="md" aria-label="New dynamic form">
                <ModalHeader title="New form" description="Add the fields employees will fill in." />
                <ModalBody className="flex flex-col gap-4 py-2">
                  <Input label="Title" value={title} onChange={setTitle} placeholder="IT asset request" />
                  <Input label="Description" value={description} onChange={setDescription} />
                  <div className="flex flex-col gap-3">
                    {fieldDrafts.map((field, index) => (
                      <div key={field.id} className="flex flex-col gap-2 rounded-2xl border border-border-button-default bg-background-secondary-default p-3">
                        <div className="grid grid-cols-2 gap-2">
                          <Input label="Key" value={field.key} onChange={(v) => updateField(index, { key: v })} placeholder="asset_tag" />
                          <Input label="Label" value={field.label} onChange={(v) => updateField(index, { label: v })} placeholder="Asset tag" />
                        </div>
                        <div className="flex items-end gap-2">
                          <Select label="Type" selectedKey={field.type} onSelectionChange={(key) => updateField(index, { type: String(key) })} className="w-36">
                            {FIELD_TYPES.map((t) => (
                              <SelectItem key={t} id={t}>{t}</SelectItem>
                            ))}
                          </Select>
                          <Checkbox isSelected={field.required} onChange={(v) => updateField(index, { required: v })}>
                            Required
                          </Checkbox>
                          <Button
                            variant="danger"
                            size="xs"
                            leadingIcon={RiDeleteBinLine}
                            disabled={fieldDrafts.length === 1}
                            onClick={() => setFieldDrafts((prev) => prev.filter((_, i) => i !== index))}
                          >
                            Remove
                          </Button>
                        </div>
                        {field.type === "select" && (
                          <Input
                            label="Options (comma separated)"
                            value={field.options}
                            onChange={(v) => updateField(index, { options: v })}
                            placeholder="Laptop, Monitor, Phone"
                          />
                        )}
                      </div>
                    ))}
                    <div>
                      <Button variant="secondary" size="small" leadingIcon={RiAddLine} onClick={() => setFieldDrafts((prev) => [...prev, emptyField()])}>
                        Add field
                      </Button>
                    </div>
                  </div>
                  {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                </ModalBody>
                <ModalFooter>
                  <Button variant="primary" disabled={!title.trim() || !fieldsValid || create.isPending} onClick={() => create.mutate()}>
                    {create.isPending ? "Creating…" : "Create form"}
                  </Button>
                </ModalFooter>
              </Modal>
            </ModalTrigger>
          ) : undefined
        }
      />
      {error && !fillTarget && (
        <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>
      )}

      <DataTable
        aria-label="Dynamic forms"
        columns={columns}
        rows={forms.data?.data ?? []}
        rowId={(row) => row.id}
        isLoading={forms.isLoading}
        empty={<EmptyState icon={RiInputField} title="No forms" body="HR forms you can fill will appear here." />}
      />

      {submissionsFor && submissions.data && (
        <div className="rounded-2xl border border-border-button-default bg-background-secondary-default p-4">
          <p className="mb-2 text-body-2-medium text-text-primary">
            Submissions ({submissions.data.data.length})
          </p>
          {submissions.data.data.length === 0 ? (
            <p className="text-body-2-regular text-text-secondary">No responses yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {submissions.data.data.map((s) => (
                <li key={s.id} className="text-body-2-regular text-text-secondary">
                  {formatDateTime(s.created_at)} · {JSON.stringify(s.data)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {fillTarget && (
        <Modal size="md" aria-label="Fill form" isOpen onOpenChange={(open) => !open && setFillTarget(null)}>
          <ModalHeader title={fillTarget.title} description={fillTarget.description || "Fill in the fields below."} />
          <ModalBody className="flex flex-col gap-4 py-2">
            {fillTarget.fields.map((field) => (
              <Input
                key={field.key}
                label={`${field.label ?? field.key}${field.required ? " *" : ""}`}
                value={values[field.key] ?? ""}
                onChange={(value) => setValues((prev) => ({ ...prev, [field.key]: value }))}
                inputMode={field.type === "number" ? "decimal" : undefined}
              />
            ))}
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => setFillTarget(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={submit.isPending} onClick={() => submit.mutate()}>
              {submit.isPending ? "Submitting…" : "Submit response"}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
