"use client";
import { useAuth } from "@/stores/auth-store";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiCapsuleLine,
  RiCheckLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiEditLine,
  RiEyeLine,
  RiUploadLine,
} from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Drawer, DrawerFooter, DrawerHeader } from "@workspace/ui/components/base/drawer/drawer";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import type { Medicine } from "@workspace/shared/types";
import { formatDate } from "@workspace/shared/format";
import {
  useInventoryLocations,
  useMedicineBatches,
  useMedicineCategories,
} from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import {
  PharmacyMetricGrid,
  PharmacyTableHeading,
  PharmacyWorkspace,
} from "./pharmacy-workspace";
import {
  ExpiryPill,
  FieldHint,
  FilterChips,
  StockMeter,
  downloadCsv,
  fetchAllBalances,
  fetchAllMedicines,
  formatQty,
} from "./pharmacy-utils";
import dynamic from "next/dynamic";

// The spreadsheet parser (xlsx) is heavy and only needed when the import
// dialog opens, so it is split out of the medicines page bundle.
const MedicineImportModal = dynamic(
  () => import("./medicine-import-modal").then((mod) => mod.MedicineImportModal),
  { ssr: false },
);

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

type StatusFilter = "all" | "active" | "low" | "inactive";
type SortMode = "name" | "lowest" | "reorder";

export function MedicinesView() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.schoolMedicinesManage);

  const { data: categoriesData } = useMedicineCategories();
  const categories = categoriesData?.data ?? [];
  const categoryNameById = useMemo(
    () => new Map(categories.map((category) => [category.id, category.name])),
    [categories],
  );

  const { data: locationsData } = useInventoryLocations();
  const locationNameById = useMemo(
    () => new Map((locationsData?.data ?? []).map((location) => [location.id, location.name])),
    [locationsData],
  );

  const medicinesQuery = useQuery({
    queryKey: ["medicines", "all"],
    queryFn: fetchAllMedicines,
  });
  const balancesQuery = useQuery({
    queryKey: ["stock-balances", "all"],
    queryFn: fetchAllBalances,
  });
  const medicines = medicinesQuery.data ?? [];
  const isLoading = medicinesQuery.isLoading || balancesQuery.isLoading;
  const isError = medicinesQuery.isError || balancesQuery.isError;

  const onHandByMedicine = useMemo(() => {
    const map = new Map<string, number>();
    for (const balance of balancesQuery.data ?? []) {
      map.set(balance.medicine_id, (map.get(balance.medicine_id) ?? 0) + Number(balance.quantity));
    }
    return map;
  }, [balancesQuery.data]);

  const isLow = (row: Medicine) =>
    Number(row.min_stock_threshold) > 0 &&
    (onHandByMedicine.get(row.id) ?? 0) <= Number(row.min_stock_threshold);

  /* Filters — applied instantly, no Apply button to remember. */
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryId, setCategoryId] = useState("all");
  const [sort, setSort] = useState<SortMode>("name");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, categoryId, sort, perPage]);

  const counts = useMemo(
    () => ({
      all: medicines.length,
      active: medicines.filter((row) => row.is_active).length,
      low: medicines.filter((row) => row.is_active && isLow(row)).length,
      inactive: medicines.filter((row) => !row.is_active).length,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [medicines, onHandByMedicine],
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = medicines.filter((row) => {
      if (statusFilter === "active" && !row.is_active) return false;
      if (statusFilter === "inactive" && row.is_active) return false;
      if (statusFilter === "low" && !(row.is_active && isLow(row))) return false;
      if (categoryId !== "all" && row.category_id !== categoryId) return false;
      if (needle) {
        const haystack = [
          row.name,
          row.generic_name,
          row.brand_name,
          row.strength,
          row.manufacturer,
          row.supplier,
          row.category_id ? categoryNameById.get(row.category_id) : "",
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
    rows.sort((a, b) => {
      if (sort === "lowest") {
        return (onHandByMedicine.get(a.id) ?? 0) - (onHandByMedicine.get(b.id) ?? 0);
      }
      if (sort === "reorder") {
        return Number(isLow(b)) - Number(isLow(a)) || a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name);
    });
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [medicines, search, statusFilter, categoryId, sort, onHandByMedicine, categoryNameById]);

  const total = filtered.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);
  const rows = filtered.slice((page - 1) * perPage, page * perPage);
  const filtersActive =
    search.trim() !== "" || statusFilter !== "all" || categoryId !== "all" || sort !== "name";

  const clearFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setCategoryId("all");
    setSort("name");
  };

  /* Bulk import modal */
  const [importOpen, setImportOpen] = useState(false);

  /* Create / edit modal */
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const setField = (key: keyof typeof emptyForm, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["medicines"] });
    queryClient.invalidateQueries({ queryKey: ["stock-balances"] });
  };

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
        min_stock_threshold: Math.max(0, Number.parseInt(form.minStock) || 0),
      };
      return editingId
        ? api.updateMedicine(editingId, { ...body, is_active: form.status === "active" })
        : api.createMedicine(body);
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingId ? "Medicine updated" : "Medicine added");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save medicine"),
  });

  const toggleActiveMutate = useMutation({
    mutationFn: (row: Medicine) => api.updateMedicine(row.id, { is_active: !row.is_active }),
    onSuccess: (_data, row) => {
      invalidate();
      toast.success(row.is_active ? `${row.name} deactivated` : `${row.name} is active again`);
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to update medicine"),
  });

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm);
    setShowNewCategory(false);
    setNewCategoryName("");
    setOpen(true);
  };

  const openEdit = (row: Medicine) => {
    setEditingId(row.id);
    setShowNewCategory(false);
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

  /* Inline new category, so a missing category never blocks adding a medicine. */
  const [showNewCategory, setShowNewCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const createCategoryMutate = useMutation({
    mutationFn: () => {
      const name = newCategoryName.trim();
      const code = name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "GENERAL";
      return api.createMedicineCategory({ name, code });
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["medicine-categories"] });
      if (result.data?.id) setField("categoryId", result.data.id);
      setShowNewCategory(false);
      setNewCategoryName("");
      toast.success("Category added");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to add category"),
  });

  /* Detail drawer (modal): everything known about one medicine, plus its batches. */
  const [detail, setDetail] = useState<Medicine | null>(null);
  const detailBatches = useMedicineBatches(detail?.id ?? null);
  const detailOnHand = detail ? (onHandByMedicine.get(detail.id) ?? 0) : 0;

  const goReceive = (medicineId: string) => {
    setDetail(null);
    router.push(`/my-work/stock?medicine=${medicineId}&action=receive`);
  };

  const exportCsv = () =>
    downloadCsv(
      "medicines.csv",
      ["Name", "Generic name", "Brand", "Strength", "Form", "Category", "Maker", "Supplier", "On hand", "Minimum level", "Status"],
      filtered.map((row) => [
        row.name,
        row.generic_name ?? "",
        row.brand_name ?? "",
        row.strength ?? "",
        row.dosage_form ?? "",
        row.category_id ? (categoryNameById.get(row.category_id) ?? "") : "",
        row.manufacturer ?? "",
        row.supplier ?? "",
        formatQty(onHandByMedicine.get(row.id) ?? 0),
        formatQty(row.min_stock_threshold),
        row.is_active ? "Active" : "Inactive",
      ]),
    );

  const columns: DataTableColumn<Medicine>[] = [
    {
      id: "name",
      isRowHeader: true,
      header: "Medicine",
      cell: (row) => (
        <div className="min-w-0">
          <div className="font-medium text-text-primary">{row.name}</div>
          <div className="mt-0.5 text-caption-1-regular text-text-tertiary">
            {[row.generic_name, row.brand_name, row.strength, row.dosage_form]
              .filter(Boolean)
              .join(" · ") || "No details added yet"}
          </div>
        </div>
      ),
    },
    {
      id: "category",
      header: "Category",
      cell: (row) =>
        row.category_id ? (
          (categoryNameById.get(row.category_id) ?? <span className="text-text-tertiary">—</span>)
        ) : (
          <span className="text-text-tertiary">—</span>
        ),
    },
    {
      id: "on_hand",
      header: "On hand",
      cell: (row) => (
        <div className="flex flex-col gap-1">
          <span className="font-medium tabular-nums text-text-primary">
            {formatQty(onHandByMedicine.get(row.id) ?? 0)}
            {row.dosage_form ? (
              <span className="ms-1 text-caption-1-regular font-normal text-text-tertiary">{row.dosage_form}</span>
            ) : null}
          </span>
          <StockMeter onHand={onHandByMedicine.get(row.id) ?? 0} threshold={Number(row.min_stock_threshold)} />
        </div>
      ),
    },
    {
      id: "maker",
      header: "Maker / supplier",
      cell: (row) =>
        row.manufacturer || row.supplier ? (
          <div className="min-w-0">
            <div>{row.manufacturer || "—"}</div>
            {row.supplier ? <div className="mt-0.5 text-caption-1-regular text-text-tertiary">{row.supplier}</div> : null}
          </div>
        ) : (
          <span className="text-text-tertiary">—</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) =>
        row.is_active ? (
          isLow(row) ? (
            <StatusBadge tone="danger">Low stock</StatusBadge>
          ) : (
            <StatusBadge tone="success">Active</StatusBadge>
          )
        ) : (
          <StatusBadge tone="neutral">Inactive</StatusBadge>
        ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolMedicinesView} fallback={null}>
            <Button
              variant="danger"
              size="xs"
              iconOnly
              leadingIcon={RiEyeLine}
              aria-label={`View ${row.name}`}
              title={`View ${row.name}`}
              onClick={() => setDetail(row)}
            />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolStockManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiAddLine}
              aria-label={`Receive stock of ${row.name}`}
              title={`Receive stock of ${row.name}`}
              disabled={!row.is_active}
              onClick={() => goReceive(row.id)}
            />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolMedicinesManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolMedicinesManage} fallback={null}>
            {row.is_active ? (
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={RiDeleteBinLine}
                aria-label={`Deactivate ${row.name}`}
                title={`Deactivate ${row.name}`}
                onClick={() => {
                  if (
                    window.confirm(
                      `Deactivate ${row.name}? It stays in this list as inactive and you can reactivate it any time.`,
                    )
                  ) {
                    toggleActiveMutate.mutate(row);
                  }
                }}
              />
            ) : (
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={RiCheckLine}
                aria-label={`Reactivate ${row.name}`}
                title={`Reactivate ${row.name}`}
                onClick={() => toggleActiveMutate.mutate(row)}
              />
            )}
          </PermissionGate>
        </div>
      ),
    },
  ];

  return (
    <PharmacyWorkspace
      title="Medicines"
      description="Every medicine you stock, with how much you have on hand. Set a minimum level and anything at or below it is flagged low."
      actions={
        <PermissionGate permissions={permissions} require={PERMISSIONS.schoolMedicinesManage} fallback={null}>
          <Button variant="secondary" size="small" leadingIcon={RiUploadLine} onClick={() => setImportOpen(true)}>
            Import list
          </Button>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            Add medicine
          </Button>
        </PermissionGate>
      }
    >
      <PharmacyMetricGrid
        items={[
          {
            label: "All medicines",
            value: counts.all.toLocaleString(),
            detail: "In the catalogue",
          },
          {
            label: "Active",
            value: counts.active.toLocaleString(),
            detail: `${counts.inactive.toLocaleString()} inactive`,
          },
          {
            label: "Low on stock",
            value: counts.low.toLocaleString(),
            detail: "Active medicines at or below their minimum",
            tone: counts.low > 0 ? "danger" : "success",
          },
          {
            label: "Inactive",
            value: counts.inactive.toLocaleString(),
            detail: "Kept in the list, out of stock counts",
          },
        ]}
      />

      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <PharmacyTableHeading
            title="Medicine list"
            description="Search by name, generic, brand or maker, or narrow the list with the filters."
            trailing={
              <span className="text-caption-1-medium tabular-nums text-text-tertiary">
                {total.toLocaleString()} {total === 1 ? "medicine" : "medicines"}
              </span>
            }
          />

          <DataTable
            flush
            aria-label="Medicines"
            columns={columns}
            rows={rows}
            rowId={(row) => row.id}
            isLoading={isLoading}
            onResetFilters={filtersActive ? clearFilters : undefined}
            filtersActive={filtersActive}
            toolbar={
              <>
                <div className="w-full sm:w-64">
                  <Input
                    value={search}
                    onChange={(value: string) => setSearch(value)}
                    placeholder="Search medicines"
                    aria-label="Search medicines"
                  />
                </div>
                <FilterChips<StatusFilter>
                  ariaLabel="Filter medicines by status"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { value: "all", label: "All", count: counts.all },
                    { value: "active", label: "Active", count: counts.active },
                    { value: "low", label: "Low", count: counts.low },
                    { value: "inactive", label: "Inactive", count: counts.inactive },
                  ]}
                />
                <Select
                  aria-label="Category"
                  selectedKey={categoryId}
                  onSelectionChange={(key) => setCategoryId(key ? String(key) : "all")}
                  className="w-44"
                >
                  <SelectItem id="all">All categories</SelectItem>
                  {categories.map((category) => (
                    <SelectItem key={category.id} id={category.id}>
                      {category.name}
                    </SelectItem>
                  ))}
                </Select>
                <Select
                  aria-label="Sort medicines"
                  selectedKey={sort}
                  onSelectionChange={(key) => setSort((key ? String(key) : "name") as SortMode)}
                  className="w-44"
                >
                  <SelectItem id="name">Name A to Z</SelectItem>
                  <SelectItem id="reorder">Needs reorder first</SelectItem>
                  <SelectItem id="lowest">Lowest stock first</SelectItem>
                </Select>
                <span className="ms-auto flex items-center gap-2">
                  <Select
                    aria-label="Entries per page"
                    selectedKey={String(perPage)}
                    onSelectionChange={(key) => {
                      if (key) setPerPage(Number(key));
                    }}
                    className="w-20"
                  >
                    {[10, 25, 50, 100].map((count) => (
                      <SelectItem key={count} id={String(count)}>
                        {count}
                      </SelectItem>
                    ))}
                  </Select>
                  <Button
                    variant="secondary"
                    size="small"
                    leadingIcon={RiDownloadLine}
                    disabled={filtered.length === 0}
                    onClick={exportCsv}
                  >
                    Export
                  </Button>
                </span>
              </>
            }
            error={
              isError ? (
                <ErrorState
                  title="Could not load medicines"
                  message="The medicine list did not load. Check your connection and try again."
                  retry={
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => {
                        void medicinesQuery.refetch();
                        void balancesQuery.refetch();
                      }}
                    >
                      Try again
                    </Button>
                  }
                />
              ) : undefined
            }
            empty={
              medicines.length === 0 ? (
                <EmptyState
                  icon={RiCapsuleLine}
                  title="No medicines yet"
                  body="Add the medicines your school keeps in stock. After that, quantities, batches and low-stock alerts fill themselves in."
                  action={
                    canManage ? (
                      <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
                        Add your first medicine
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <EmptyState
                  title="No medicines match these filters"
                  body="Try a different search, or clear the filters to see the full list."
                  action={
                    <Button variant="secondary" size="small" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  }
                />
              )
            }
            footer={
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-body-2-regular text-text-secondary">
                  {total === 0
                    ? "Showing 0 of 0"
                    : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total}`}
                </p>
                <Pagination aria-label="Medicines pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
              </div>
            }
          />
        </div>
      </SectionCard>

      <MedicineImportModal
        isOpen={importOpen}
        onOpenChange={setImportOpen}
        existingMedicines={medicines}
      />

      {/* Detail modal */}
      <Drawer placement="end" size="lg" isOpen={detail !== null} onOpenChange={(open) => !open && setDetail(null)}>
        <DrawerHeader title={detail?.name ?? "Medicine"}>
          {detail ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                {detail.is_active ? (
                  isLow(detail) ? (
                    <StatusBadge tone="danger">Low stock</StatusBadge>
                  ) : (
                    <StatusBadge tone="success">Active</StatusBadge>
                  )
                ) : (
                  <StatusBadge tone="neutral">Inactive</StatusBadge>
                )}
                <span className="text-body-2-regular text-text-secondary">
                  {formatQty(detailOnHand)} on hand
                  {Number(detail.min_stock_threshold) > 0
                    ? ` · minimum ${formatQty(detail.min_stock_threshold)}`
                    : " · no minimum set"}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-body-2-regular sm:grid-cols-3">
                {[
                  ["Generic name", detail.generic_name],
                  ["Brand", detail.brand_name],
                  ["Strength", detail.strength],
                  ["Form", detail.dosage_form],
                  ["Category", detail.category_id ? categoryNameById.get(detail.category_id) : null],
                  ["Maker", detail.manufacturer],
                  ["Supplier", detail.supplier],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-caption-1-semibold text-text-tertiary">{label}</dt>
                    <dd className="text-text-primary">{value || "—"}</dd>
                  </div>
                ))}
              </dl>

              <div>
                <p className="mb-2 text-body-2-semibold text-text-primary">Batches</p>
                {detailBatches.isLoading ? (
                  <p className="text-body-2-regular text-text-tertiary">Loading batches…</p>
                ) : (detailBatches.data?.data ?? []).length === 0 ? (
                  <p className="text-body-2-regular text-text-tertiary">
                    No batches yet. Receive stock to add the first batch with its expiry date.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {(detailBatches.data?.data ?? []).map((batch) => (
                      <li
                        key={batch.id}
                        className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border-button-default px-3 py-2 text-body-2-regular"
                      >
                        <span className="font-medium text-text-primary">{batch.batch_number}</span>
                        <span className="tabular-nums text-text-secondary">{formatQty(batch.quantity)} pcs</span>
                        <span className="text-text-secondary">
                          {batch.location_id ? (locationNameById.get(batch.location_id) ?? "—") : "Unassigned"}
                        </span>
                        <span className="text-text-tertiary">Received {formatDate(batch.received_date)}</span>
                        <span className="ms-auto">
                          <ExpiryPill date={batch.expiry_date} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}
        </DrawerHeader>
        <DrawerFooter>
          <Button variant="ghost" size="small" onClick={() => setDetail(null)}>
            Close
          </Button>
          {detail ? (
            <>
              <PermissionGate permissions={permissions} require={PERMISSIONS.schoolMedicinesManage} fallback={null}>
                <Button
                  variant="secondary"
                  size="small"
                  onClick={() => {
                    const row = detail;
                    setDetail(null);
                    openEdit(row);
                  }}
                >
                  Edit details
                </Button>
              </PermissionGate>
              <PermissionGate permissions={permissions} require={PERMISSIONS.schoolStockManage} fallback={null}>
                <Button variant="primary" size="small" leadingIcon={RiAddLine} disabled={!detail.is_active} onClick={() => goReceive(detail.id)}>
                  Receive stock
                </Button>
              </PermissionGate>
            </>
          ) : null}
        </DrawerFooter>
      </Drawer>

      {/* Create / edit modal */}
      <Drawer placement="end" size="lg" isOpen={open} onOpenChange={setOpen}>
        <DrawerHeader title={editingId ? "Edit medicine" : "Add medicine"}>
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Name *</label>
              <Input aria-label="Name" value={form.name} onChange={(v: string) => setField("name", v)} placeholder="e.g. Paracetamol syrup" />
              <FieldHint>Write it the way staff look for it on the shelf.</FieldHint>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Category</label>
                <Select aria-label="Category" selectedKey={form.categoryId} onSelectionChange={(key) => setField("categoryId", key ? String(key) : "")} className="w-full">
                  <SelectItem id="">No category</SelectItem>
                  {categories.map((category) => (
                    <SelectItem key={category.id} id={category.id}>
                      {category.name}
                    </SelectItem>
                  ))}
                </Select>
                {canManage && !showNewCategory ? (
                  <button
                    type="button"
                    className="mt-1 text-caption-1-medium text-text-secondary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                    onClick={() => setShowNewCategory(true)}
                  >
                    Category missing? Add a new one
                  </button>
                ) : null}
                {canManage && showNewCategory ? (
                  <div className="mt-2 flex items-center gap-2">
                    <Input
                      aria-label="New category name"
                      value={newCategoryName}
                      onChange={(v: string) => setNewCategoryName(v)}
                      placeholder="e.g. First aid"
                    />
                    <Button
                      variant="secondary"
                      size="small"
                      disabled={!newCategoryName.trim() || createCategoryMutate.isPending}
                      onClick={() => createCategoryMutate.mutate()}
                    >
                      Add
                    </Button>
                  </div>
                ) : null}
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Form</label>
                <Input aria-label="Form" value={form.dosageForm} onChange={(v: string) => setField("dosageForm", v)} placeholder="Tablet, syrup, cream…" />
                <FieldHint>How it is packed: tablet, capsule, syrup, drops, cream.</FieldHint>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Generic name</label>
                <Input aria-label="Generic name" value={form.genericName} onChange={(v: string) => setField("genericName", v)} placeholder="e.g. Paracetamol" />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Brand name</label>
                <Input aria-label="Brand name" value={form.brandName} onChange={(v: string) => setField("brandName", v)} />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Strength</label>
                <Input aria-label="Strength" value={form.strength} onChange={(v: string) => setField("strength", v)} placeholder="e.g. 500 mg, 120 mg/5 ml" />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Minimum level (alert below this)</label>
                <Input aria-label="Minimum level" value={form.minStock} onChange={(v: string) => setField("minStock", v)} type="number" />
                <FieldHint>Flag as low when stock reaches this amount. Put 0 for no alerts.</FieldHint>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Maker</label>
                <Input aria-label="Maker" value={form.manufacturer} onChange={(v: string) => setField("manufacturer", v)} />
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
                  <SelectItem id="inactive">Inactive: kept in the list, not counted as stocked</SelectItem>
                </Select>
              </div>
            )}
          </div>
        </DrawerHeader>
        <DrawerFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={!form.name.trim() || saveMutate.isPending}
            onClick={() => saveMutate.mutate()}
          >
            {editingId ? "Save changes" : "Add medicine"}
          </Button>
        </DrawerFooter>
      </Drawer>
    </PharmacyWorkspace>
  );
}
