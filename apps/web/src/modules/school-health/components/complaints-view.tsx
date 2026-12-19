"use client";
import { useAuth } from "@/stores/auth-store";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { RiAddLine, RiDeleteBinLine, RiEditLine, RiListOrdered } from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useComplaints } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { useDebouncedValue } from "@/lib/use-debounced-value";

export function ComplaintsView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(50);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);

  const { data, isLoading, isError, refetch } = useComplaints({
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

  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.schoolComplaintsManage);

  const columns: DataTableColumn<any>[] = [
    {
      id: "name",
      isRowHeader: true,
      header: "Complaint",
      cell: (row: any) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-text-primary">{row.name}</p>
          {row.description ? (
            <p className="truncate text-caption-1-regular text-text-tertiary">{row.description}</p>
          ) : null}
        </div>
      ),
    },
    {
      id: "code",
      header: "Code",
      cell: (row: any) =>
        row.code ? (
          <span className="font-mono text-caption-1-medium text-text-secondary">{row.code}</span>
        ) : (
          <span className="text-text-tertiary">–</span>
        ),
    },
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
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolComplaintsManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolComplaintsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Deactivate ${row.name}`}
              title={`Deactivate ${row.name}`}
              className="text-text-error-primary"
              disabled={!row.is_active}
              onClick={() => {
                if (window.confirm("Deactivate this complaint?")) deactivateMutate.mutate(row.id);
              }}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Complaints"
        description="The complaint categories health staff can pick when logging an OP case."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolComplaintsManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              Add complaint
            </Button>
          </PermissionGate>
        }
      />

      <DataTable
        aria-label="Complaints"
        columns={columns}
        rows={rows}
        rowId={(row: any) => row.id}
        isLoading={isLoading}
        onResetFilters={search ? () => setSearch("") : undefined}
        filtersActive={search.trim() !== ""}
        toolbar={
          <>
            <div className="w-full sm:w-64">
              <Input
                value={search}
                onChange={(value: string) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder="Search complaints"
                aria-label="Search complaints"
              />
            </div>
            <span className="ms-auto flex items-center gap-2">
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
              <span className="hidden text-body-2-regular text-text-secondary sm:inline">per page</span>
            </span>
          </>
        }
        error={
          isError ? (
            <ErrorState
              title="Could not load complaints"
              message="The complaints request failed. Check your connection and try again."
              retry={
                <Button variant="secondary" size="small" onClick={() => void refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
        empty={
          <EmptyState
            icon={RiListOrdered}
            title={search ? "No complaints match your search" : "No complaint categories yet"}
            body={
              search
                ? "Try a different search term, or clear the search."
                : "Add the conditions staff see most often so OP cases can be categorised."
            }
            action={
              search ? (
                <Button variant="secondary" size="small" onClick={() => setSearch("")}>
                  Clear search
                </Button>
              ) : canManage ? (
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
                  Add complaint
                </Button>
              ) : undefined
            }
          />
        }
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total}`}
            </p>
            <Pagination aria-label="Complaints pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
          </div>
        }
      />

      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader
          title={editingId ? "Edit complaint" : "Add complaint"}
          description={editingId ? "Update the label, code or status." : "Give the complaint a clear, short name."}
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Input label="Name" isRequired value={name} onChange={(v: string) => setName(v)} placeholder="e.g. Fever" />
          <Input label="Code" value={code} onChange={(v: string) => setCode(v)} placeholder="Auto-generated if blank" hint="A short stable key, like FEVER." />
          <Textarea label="Description" value={description} onChange={(v: string) => setDescription(v)} rows={3} placeholder="When should staff pick this complaint?" />
          {editingId && (
            <Select label="Status" selectedKey={status} onSelectionChange={(key) => setStatus(key ? String(key) : "active")} className="w-full">
              <SelectItem id="active">Active</SelectItem>
              <SelectItem id="inactive">Inactive</SelectItem>
            </Select>
          )}
        </ModalBody>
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
            {editingId ? "Save changes" : "Add complaint"}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
