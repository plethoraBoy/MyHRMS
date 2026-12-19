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
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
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
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { PharmacyMetricGrid, PharmacyTableHeading, PharmacyWorkspace } from "./pharmacy-workspace";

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

  const { data, isLoading, isError, refetch } = useMedicines({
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
      cell: (row: any) => (
        <div className="min-w-0">
          <div className="font-medium text-text-primary">{row.name}</div>
          <div className="mt-0.5 text-caption-1-regular text-text-tertiary">
            {[row.generic_name, row.brand_name, row.strength].filter(Boolean).join(" · ") || "No additional details"}
          </div>
        </div>
      ),
    },
    {
      id: "unit",
      header: "Dosage form",
      cell: (row: any) => row.dosage_form || <span className="text-text-tertiary">—</span>,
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

  return (
    <PharmacyWorkspace
      title="Medicine catalogue"
      description="Maintain medicine details, dosage information and reorder thresholds for every stock location."
      actions={
        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolMedicinesManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            Add medicine
          </Button>
        </PermissionGate>
      }
    >
      <PharmacyMetricGrid
        items={[
          { label: "Medicine records", value: total, detail: "Registered in the medicine catalogue" },
          { label: "Visible records", value: rows.length, detail: `Page ${page} of ${totalPages}` },
          { label: "Reorder rules", value: rows.filter((row: any) => Number(row.min_stock_threshold) > 0).length, detail: "Visible medicines with a minimum level" },
          { label: "Inactive records", value: rows.filter((row: any) => !row.is_active).length, detail: "Visible inactive medicines" },
        ]}
      />

      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <PharmacyTableHeading
            title="Medicine register"
            description="Search, review and maintain the medicines available to your institution."
          />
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
              error={isError ? (
                <ErrorState
                  title="Could not load medicines"
                  message="The medicines request failed. Try again."
                  retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
                />
              ) : undefined}
              empty={<EmptyState title="No medicines" body="Create your first medicine." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <Pagination
              aria-label="Medicines pages"
              page={page}
              totalPages={totalPages}
              onChange={setPage}
              className="w-auto"
            />
          </div>
        </div>
      </SectionCard>

      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader title={editingId ? "Edit Medicine" : "Add Medicine"}>
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Name *</label>
              <Input aria-label="Name" value={form.name} onChange={(v: string) => setField("name", v)} placeholder="e.g. Cough Syrup" />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Category</label>
                <Select aria-label="Category" selectedKey={form.categoryId} onSelectionChange={(key) => setField("categoryId", key ? String(key) : "")} className="w-full">
                  <SelectItem id="">—</SelectItem>
                  {(categories?.data ?? []).map((category) => (
                    <SelectItem key={category.id} id={category.id}>{category.name}</SelectItem>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Unit / Dosage Form</label>
                <Input aria-label="Unit / Dosage Form" value={form.dosageForm} onChange={(v: string) => setField("dosageForm", v)} placeholder="e.g. ml, No., Tablet" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Generic Name</label>
                <Input aria-label="Generic Name" value={form.genericName} onChange={(v: string) => setField("genericName", v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Brand Name</label>
                <Input aria-label="Brand Name" value={form.brandName} onChange={(v: string) => setField("brandName", v)} />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Strength</label>
                <Input aria-label="Strength" value={form.strength} onChange={(v: string) => setField("strength", v)} placeholder="e.g. 500mg" />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Min Stock Alert</label>
                <Input aria-label="Min Stock Alert" value={form.minStock} onChange={(v: string) => setField("minStock", v)} type="number" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Manufacturer</label>
                <Input aria-label="Manufacturer" value={form.manufacturer} onChange={(v: string) => setField("manufacturer", v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Supplier</label>
                <Input aria-label="Supplier" value={form.supplier} onChange={(v: string) => setField("supplier", v)} />
              </div>
            </div>
            {editingId && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
                <Select aria-label="Status" selectedKey={form.status} onSelectionChange={(key) => setField("status", key ? String(key) : "active")} className="w-full">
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
    </PharmacyWorkspace>
  );
}
