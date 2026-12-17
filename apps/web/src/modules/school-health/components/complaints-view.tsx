"use client";
import { useAuth } from "@/stores/auth-store";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { RiAddLine, RiDeleteBinLine, RiEditLine, RiListOrdered } from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { Modal, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useComplaints } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { useDebouncedValue } from "@/lib/use-debounced-value";

export function ComplaintsView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(50);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);

  const { data, isLoading } = useComplaints({
    page,
    per_page: perPage,
    search: debouncedSearch.trim() || undefined,
  });

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState("active");

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["complaints"] });

  const saveMutate = useMutation({
    mutationFn: () => {
      const slug =
        code.trim() ||
        name
          .trim()
          .toUpperCase()
          .replaceAll(/[^A-Z0-9]+/g, "_")
          .replaceAll(/^_+|_+$/g, "");
      if (editingId) {
        return api.updateComplaint(editingId, {
          name: name.trim(),
          code: slug,
          description: description.trim() || undefined,
          is_active: status === "active",
        });
      }
      return api.createComplaint({
        name: name.trim(),
        code: slug,
        description: description.trim() || undefined,
      });
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingId ? "Complaint updated" : "Complaint created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save complaint"),
  });

  const deactivateMutate = useMutation({
    mutationFn: (id: string) => api.updateComplaint(id, { is_active: false }),
    onSuccess: () => {
      invalidate();
      toast.success("Complaint deactivated");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to deactivate complaint"),
  });

  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? rows.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const openCreate = () => {
    setEditingId(null);
    setName("");
    setCode("");
    setDescription("");
    setStatus("active");
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setName(row.name ?? "");
    setCode(row.code ?? "");
    setDescription(row.description ?? "");
    setStatus(row.is_active ? "active" : "inactive");
    setOpen(true);
  };

  const columns: DataTableColumn<any>[] = [
    { id: "name", isRowHeader: true, header: "Name", cell: (row: any) => row.name },
    {
      id: "status",
      header: "Status",
      cell: (row: any) => (
        <StatusBadge tone={row.is_active ? "success" : "neutral"}>
          {row.is_active ? "Active" : "Inactive"}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolComplaintsManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolComplaintsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Deactivate ${row.name}`}
              title={`Deactivate ${row.name}`}
              className="text-text-error-primary"
              onClick={() => {
                if (window.confirm("Deactivate this complaint?")) deactivateMutate.mutate(row.id);
              }}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const pageButtonClass = (active: boolean, disabled: boolean) =>
    cx(
      "flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-body-2-medium outline-none transition-colors",
      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
      active
        ? "border-accent-600 bg-accent-600 text-text-white"
        : "border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      disabled && "cursor-not-allowed opacity-40 hover:bg-background-primary-default",
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiListOrdered className="size-6 text-accent-600" aria-hidden />
          Complaint Master
        </h1>
        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolComplaintsManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            Add Complaint
          </Button>
        </PermissionGate>
      </div>

      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Select
                aria-label="Entries per page"
                selectedKey={String(perPage)}
                onSelectionChange={(key) => {
                  setPerPage(Number(key));
                  setPage(1);
                }}
                className="w-20"
              >
                {[5, 10, 25, 50, 100].map((count) => (
                  <SelectItem key={count} id={String(count)}>
                    {count}
                  </SelectItem>
                ))}
              </Select>
              <span className="text-body-2-regular text-text-secondary">entries per page</span>
            </div>
            <div className="w-full sm:w-64">
              <Input
                value={search}
                onChange={(value: string) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder="Search complaints..."
                aria-label="Search complaints"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Complaints"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No complaint categories" body="Create your first complaint category." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <nav aria-label="Complaints pages" className="flex items-center gap-1.5">
              <button type="button" aria-label="First page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage(1)}>«</button>
              <button type="button" aria-label="Previous page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage((c) => Math.max(c - 1, 1))}>‹</button>
              <span aria-current="page" className={pageButtonClass(true, false)}>{page}</span>
              <button type="button" aria-label="Next page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage((c) => Math.min(c + 1, totalPages))}>›</button>
              <button type="button" aria-label="Last page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage(totalPages)}>»</button>
            </nav>
          </div>
        </div>
      </SectionCard>

      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader title={editingId ? "Edit Complaint" : "Add Complaint"}>
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Name *</label>
              <Input value={name} onChange={(v: string) => setName(v)} placeholder="e.g. Fever" />
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Code</label>
              <Input value={code} onChange={(v: string) => setCode(v)} placeholder="Auto-generated if blank" />
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Description</label>
              <Input value={description} onChange={(v: string) => setDescription(v)} />
            </div>
            {editingId && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
                <Select selectedKey={status} onSelectionChange={(key) => setStatus(key ? String(key) : "active")} className="w-full">
                  <SelectItem id="active">Active</SelectItem>
                  <SelectItem id="inactive">Inactive</SelectItem>
                </Select>
              </div>
            )}
          </div>
        </ModalHeader>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={!name.trim() || saveMutate.isPending}
            onClick={() => saveMutate.mutate()}
          >
            {editingId ? "Save Changes" : "Add Complaint"}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
