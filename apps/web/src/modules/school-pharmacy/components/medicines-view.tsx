"use client";
import { useAuth } from "@/stores/auth-store";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiCapsuleLine,
  RiDeleteBinLine,
  RiEditLine,
} from "@/lib/icons";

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
import { useMedicines, useMedicineCategories } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { useDebouncedValue } from "@/lib/use-debounced-value";

const emptyForm = {
  name: "",
  categoryId: "",
  genericName: "",
  brandName: "",
  strength: "",
  dosageForm: "",
  manufacturer: "",
  supplier: "",
  minStock: "0",
  status: "active",
};

export function MedicinesView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data: categories } = useMedicineCategories();

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);

  const { data, isLoading } = useMedicines({
    page,
    per_page: perPage,
    search: debouncedSearch.trim() || undefined,
  });

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const setField = (key: keyof typeof emptyForm, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["medicines"] });

  const saveMutate = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name.trim(),
        category_id: form.categoryId || undefined,
        generic_name: form.genericName.trim() || undefined,
        brand_name: form.brandName.trim() || undefined,
        strength: form.strength.trim() || undefined,
        dosage_form: form.dosageForm.trim() || undefined,
        manufacturer: form.manufacturer.trim() || undefined,
        supplier: form.supplier.trim() || undefined,
        min_stock_threshold: parseInt(form.minStock) || 0,
      };
      return editingId
        ? api.updateMedicine(editingId, { ...body, is_active: form.status === "active" })
        : api.createMedicine(body);
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingId ? "Medicine updated" : "Medicine created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save medicine"),
  });

  const deactivateMutate = useMutation({
    mutationFn: (id: string) => api.updateMedicine(id, { is_active: false }),
    onSuccess: () => {
      invalidate();
      toast.success("Medicine deactivated");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to deactivate medicine"),
  });

  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? rows.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm);
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setForm({
      name: row.name ?? "",
      categoryId: row.category_id ?? "",
      genericName: row.generic_name ?? "",
      brandName: row.brand_name ?? "",
      strength: row.strength ?? "",
      dosageForm: row.dosage_form ?? "",
      manufacturer: row.manufacturer ?? "",
      supplier: row.supplier ?? "",
      minStock: String(row.min_stock_threshold ?? 0),
      status: row.is_active ? "active" : "inactive",
    });
    setOpen(true);
  };

  const columns: DataTableColumn<any>[] = [
    {
      id: "name", isRowHeader: true,
      header: "Name",
      cell: (row: any) => <span className="font-medium text-text-primary">{row.name}</span>,
    },
    {
      id: "unit",
      header: "Unit",
      cell: (row: any) => row.dosage_form || <span className="text-text-tertiary">-</span>,
    },
    {
      id: "min_stock",
      header: "Min Stock Alert",
      cell: (row: any) =>
        Number(row.min_stock_threshold) > 0 ? (
          row.min_stock_threshold
        ) : (
          <span className="text-text-tertiary">-</span>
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
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolMedicinesManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolMedicinesManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Deactivate ${row.name}`}
              title={`Deactivate ${row.name}`}
              className="text-text-error-primary"
              onClick={() => {
                if (window.confirm("Deactivate this medicine?")) deactivateMutate.mutate(row.id);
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
        ? "border-accent-600 bg-accent-800 text-text-white"
        : "border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      disabled && "cursor-not-allowed opacity-40 hover:bg-background-primary-default",
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiCapsuleLine className="size-6 text-accent-600" aria-hidden />
          Medicine Master
        </h1>
        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolMedicinesManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            Add Medicine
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
                placeholder="Search medicines..."
                aria-label="Search medicines"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Medicines"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No medicines" body="Create your first medicine." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <nav aria-label="Medicines pages" className="flex items-center gap-1.5">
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
        <ModalHeader title={editingId ? "Edit Medicine" : "Add Medicine"}>
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Name *</label>
              <Input value={form.name} onChange={(v: string) => setField("name", v)} placeholder="e.g. Cough Syrup" />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Category</label>
                <Select selectedKey={form.categoryId} onSelectionChange={(key) => setField("categoryId", key ? String(key) : "")} className="w-full">
                  <SelectItem id="">—</SelectItem>
                  {(categories?.data ?? []).map((category) => (
                    <SelectItem key={category.id} id={category.id}>{category.name}</SelectItem>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Unit / Dosage Form</label>
                <Input value={form.dosageForm} onChange={(v: string) => setField("dosageForm", v)} placeholder="e.g. ml, No., Tablet" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Generic Name</label>
                <Input value={form.genericName} onChange={(v: string) => setField("genericName", v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Brand Name</label>
                <Input value={form.brandName} onChange={(v: string) => setField("brandName", v)} />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Strength</label>
                <Input value={form.strength} onChange={(v: string) => setField("strength", v)} placeholder="e.g. 500mg" />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Min Stock Alert</label>
                <Input value={form.minStock} onChange={(v: string) => setField("minStock", v)} type="number" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Manufacturer</label>
                <Input value={form.manufacturer} onChange={(v: string) => setField("manufacturer", v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Supplier</label>
                <Input value={form.supplier} onChange={(v: string) => setField("supplier", v)} />
              </div>
            </div>
            {editingId && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
                <Select selectedKey={form.status} onSelectionChange={(key) => setField("status", key ? String(key) : "active")} className="w-full">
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
            disabled={!form.name.trim() || saveMutate.isPending}
            onClick={() => saveMutate.mutate()}
          >
            {editingId ? "Save Changes" : "Add Medicine"}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
