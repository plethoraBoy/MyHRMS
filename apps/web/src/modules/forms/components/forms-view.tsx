"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiDeleteBinLine, RiInputField } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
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
    { id: "fields", header: "Fields", cell: (row) => `${row.fields.length} field${row.fields.length === 1 ? "" : "s"}` },
    {
      id: "active",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={row.is_active ? "success" : "neutral"}>
          {row.is_active ? "Active" : "Inactive"}
        </StatusBadge>
      ),
    },
    { id: "created", header: "Created", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex gap-1">
          <Button variant="ghost" size="xs" onClick={() => { setFillTarget(row); setValues({}); }}>
            Fill
          </Button>
          {canManage && (
            <Button variant="ghost" size="xs" onClick={() => setSubmissionsFor(submissionsFor === row.id ? null : row.id)}>
              Responses
            </Button>
          )}
        </div>
      ),
    },
  ];

  const submissionsTarget = (forms.data?.data ?? []).find((form) => form.id === submissionsFor) ?? null;
  const submissionRows = submissions.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Dynamic forms"
        description="No-code HR forms: define fields once, collect tenant submissions."
        actions={
          canManage ? (
            <DrawerTrigger>
              <Button variant="primary" size="small" leadingIcon={RiAddLine}>New form</Button>
              <Drawer placement="end" size="lg" aria-label="New dynamic form">
                <DrawerHeader title="New form" description="Add the fields employees will fill in." />
                <DrawerBody className="flex flex-col gap-4 py-2">
                  <Input label="Title" value={title} onChange={setTitle} placeholder="IT asset request" />
                  <Input label="Description" value={description} onChange={setDescription} />
                  <div className="flex flex-col gap-3">
                    {fieldDrafts.map((field, index) => (
                      <div key={field.id} className="flex flex-col gap-2 rounded-2xl border border-border-button-default bg-background-secondary-default p-3">
                        <div className="grid grid-cols-2 gap-2">
                          <Input label="Key" value={field.key} onChange={(v) => updateField(index, { key: v })} placeholder="asset_tag" />
                          <Input label="Label" value={field.label} onChange={(v) => updateField(index, { label: v })} placeholder="Asset tag" />
                        </div>
                        <div className="flex flex-wrap items-end gap-2">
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
                </DrawerBody>
                <DrawerFooter>
                  <Button variant="primary" disabled={!title.trim() || !fieldsValid || create.isPending} onClick={() => create.mutate()}>
                    {create.isPending ? "Creating…" : "Create form"}
                  </Button>
                </DrawerFooter>
              </Drawer>
            </DrawerTrigger>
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
        error={
          forms.isError ? (
            <ErrorState
              title="Unable to load forms"
              retry={
                <Button variant="secondary" size="small" onClick={() => void forms.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
        empty={
          <EmptyState
            icon={RiInputField}
            title="No forms yet"
            body={canManage ? "Create a form with New form to start collecting responses." : "Forms HR publishes will appear here."}
          />
        }
      />

      {submissionsFor && (
        <SectionCard
          title={`Responses${submissionsTarget ? ` · ${submissionsTarget.title}` : ""}`}
          description="Everything submitted through this form."
          action={
            <Button variant="ghost" size="xs" onClick={() => setSubmissionsFor(null)}>
              Close
            </Button>
          }
        >
          {submissions.isLoading ? (
            <div className="flex flex-col gap-3 p-5">
              <Skeleton shape="text" className="w-2/3" />
              <Skeleton shape="text" className="w-1/2" />
            </div>
          ) : submissions.isError ? (
            <ErrorState
              title="Unable to load responses"
              retry={
                <Button variant="secondary" size="small" onClick={() => void submissions.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : submissionRows.length === 0 ? (
            <EmptyState
              icon={RiInputField}
              title="No responses yet"
              body="Responses appear here as soon as employees submit the form."
            />
          ) : (
            <ul className="flex flex-col divide-y divide-separator-border">
              {submissionRows.map((submission) => (
                <li key={submission.id} className="flex flex-col gap-2 px-5 py-3">
                  <p className="text-caption-1-regular text-text-tertiary">
                    Submitted {formatDateTime(submission.created_at)}
                  </p>
                  <dl className="flex flex-wrap gap-x-6 gap-y-1">
                    {Object.entries(submission.data).map(([key, value]) => (
                      <div key={key} className="flex items-baseline gap-1.5">
                        <dt className="text-caption-1-medium text-text-tertiary">{key}</dt>
                        <dd className="text-body-2-medium text-text-primary">{String(value)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      )}

      {fillTarget && (
        <Drawer placement="end" size="lg" aria-label="Fill form" isOpen onOpenChange={(open) => !open && setFillTarget(null)}>
          <DrawerHeader title={fillTarget.title} description={fillTarget.description || "Fill in the fields below."} />
          <DrawerBody className="flex flex-col gap-4 py-2">
            {fillTarget.fields.map((field) => {
              const label = `${field.label ?? field.key}${field.required ? " *" : ""}`;
              const value = values[field.key] ?? "";
              const setValue = (next: string) => setValues((prev) => ({ ...prev, [field.key]: next }));
              if (field.type === "select" && (field.options ?? []).length > 0) {
                return (
                  <Select key={field.key} label={label} selectedKey={value || null} onSelectionChange={(key) => setValue(String(key ?? ""))}>
                    {(field.options ?? []).map((option) => (
                      <SelectItem key={option} id={option}>{option}</SelectItem>
                    ))}
                  </Select>
                );
              }
              if (field.type === "textarea") {
                return <Textarea key={field.key} label={label} value={value} onChange={setValue} rows={3} />;
              }
              return (
                <Input
                  key={field.key}
                  label={label}
                  value={value}
                  onChange={setValue}
                  type={field.type === "date" ? "date" : undefined}
                  inputMode={field.type === "number" ? "decimal" : undefined}
                />
              );
            })}
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </DrawerBody>
          <DrawerFooter>
            <Button variant="secondary" size="small" onClick={() => setFillTarget(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={submit.isPending} onClick={() => submit.mutate()}>
              {submit.isPending ? "Submitting…" : "Submit response"}
            </Button>
          </DrawerFooter>
        </Drawer>
      )}
    </div>
  );
}
