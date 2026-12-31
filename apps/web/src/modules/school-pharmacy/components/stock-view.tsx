"use client";
import { useAuth } from "@/stores/auth-store";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiArrowRightLine,
  RiDownloadLine,
  RiEditLine,
  RiFlaskLine,
  RiHistoryLine,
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
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { formatDate, formatDateTime } from "@workspace/shared/format";
import type { MedicineBatch, StockTransaction } from "@workspace/shared/types";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useInventoryLocations, useStockTransactions } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { useSchoolOptions } from "@/lib/use-school-options";
import { PharmacyMetricGrid, PharmacyTableHeading, PharmacyWorkspace } from "./pharmacy-workspace";
import {
  ExpiryPill,
  FieldError,
  FieldHint,
  FilterChips,
  StockMeter,
  daysUntil,
  downloadCsv,
  fetchAllBalances,
  fetchAllMedicines,
  formatQty,
  todayISO,
} from "./pharmacy-utils";

type StockTab = "receive" | "issue" | "adjust";
type HealthFilter = "all" | "low" | "expiring" | "expired";

const TAB_HINTS: Record<StockTab, string> = {
  receive: "Add stock that has just arrived, into a batch.",
  issue: "Give stock out, for example to a student or a school event.",
  adjust: "Fix a count after a stocktake, damage or expiry.",
};

const ADJUST_REASONS = ["Stocktake correction", "Damaged", "Expired", "Lost"];

type StockRow = {
  id: string;
  medicineId: string;
  medicineName: string;
  medicineDetail: string;
  schoolId: string | null;
  schoolName: string;
  locationId: string | null;
  locationName: string;
  batchNumber: string;
  batchQty: number;
  onHandAtLocation: number;
  onHandTotal: number;
  threshold: number;
  expiry: string;
  received: string;
  days: number | null;
};

export function StockView() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canCreateBatch = permissions.includes(PERMISSIONS.schoolMedicinesManage);

  const medicinesQuery = useQuery({ queryKey: ["medicines", "all"], queryFn: fetchAllMedicines });
  const balancesQuery = useQuery({ queryKey: ["stock-balances", "all"], queryFn: fetchAllBalances });
  const { data: locationsData } = useInventoryLocations();
  const { data: schoolsData } = useSchoolOptions();

  const medicines = medicinesQuery.data ?? [];
  const balances = balancesQuery.data ?? [];
  const locations = locationsData?.data ?? [];
  const schools = schoolsData?.data ?? [];
  const isLoading = medicinesQuery.isLoading || balancesQuery.isLoading;
  const isError = medicinesQuery.isError;

  const medicineById = useMemo(() => new Map(medicines.map((m) => [m.id, m])), [medicines]);
  const schoolNameById = useMemo(() => new Map(schools.map((s) => [s.id, s.name])), [schools]);
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const balanceAt = useMemo(() => {
    const map = new Map<string, number>();
    for (const balance of balances) {
      map.set(`${balance.medicine_id}|${balance.location_id ?? ""}`, Number(balance.quantity));
    }
    return map;
  }, [balances]);
  const onHandTotalByMedicine = useMemo(() => {
    const map = new Map<string, number>();
    for (const balance of balances) {
      map.set(balance.medicine_id, (map.get(balance.medicine_id) ?? 0) + Number(balance.quantity));
    }
    return map;
  }, [balances]);

  // One bulk request for every medicine's batches (not one call per medicine).
  const medicineIds = useMemo(() => medicines.map((m) => m.id), [medicines]);
  const batchesQuery = useQuery({
    queryKey: ["medicine-batches", "bulk", medicineIds],
    queryFn: () => api.medicineBatchesBulk(medicineIds),
    enabled: medicineIds.length > 0,
  });
  const batchesByMedicine = useMemo(() => {
    const map = new Map<string, MedicineBatch[]>();
    for (const batch of batchesQuery.data?.data ?? []) {
      const list = map.get(batch.medicine_id) ?? [];
      list.push(batch);
      map.set(batch.medicine_id, list);
    }
    return map;
  }, [batchesQuery.data]);

  /* Filters — instant, no Apply button. */
  const [schoolId, setSchoolId] = useState("all");
  const [medicineIdFilter, setMedicineIdFilter] = useState("all");
  const [locationIdFilter, setLocationIdFilter] = useState("all");
  const [health, setHealth] = useState<HealthFilter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  useEffect(() => {
    setPage(1);
  }, [schoolId, medicineIdFilter, locationIdFilter, health, search, perPage]);

  const allRows = useMemo<StockRow[]>(() => {
    const rows: StockRow[] = [];
    for (const medicine of medicines) {
      for (const batch of batchesByMedicine.get(medicine.id) ?? []) {
        const location = batch.location_id ? locationById.get(batch.location_id) : undefined;
        rows.push({
          id: batch.id,
          medicineId: medicine.id,
          medicineName: medicine.name,
          medicineDetail: [medicine.generic_name, medicine.strength, medicine.dosage_form]
            .filter(Boolean)
            .join(" · "),
          schoolId: location?.institution_id ?? null,
          schoolName: location?.institution_id
            ? (schoolNameById.get(location.institution_id) ?? "—")
            : "—",
          locationId: batch.location_id ?? null,
          locationName: location?.name ?? "Unassigned",
          batchNumber: batch.batch_number,
          batchQty: Number(batch.quantity),
          onHandAtLocation:
            balanceAt.get(`${medicine.id}|${batch.location_id ?? ""}`) ?? Number(batch.quantity),
          onHandTotal: onHandTotalByMedicine.get(medicine.id) ?? 0,
          threshold: Number(medicine.min_stock_threshold ?? 0),
          expiry: batch.expiry_date,
          received: batch.received_date,
          days: daysUntil(batch.expiry_date),
        });
      }
    }
    // Soonest expiry first: what needs attention sits at the top.
    rows.sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999) || a.medicineName.localeCompare(b.medicineName));
    return rows;
  }, [medicines, batchesByMedicine, balanceAt, locationById, schoolNameById, onHandTotalByMedicine]);

  const isLowRow = (row: StockRow) => row.threshold > 0 && row.onHandAtLocation <= row.threshold;

  const baseFiltered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allRows.filter((row) => {
      if (schoolId !== "all" && row.schoolId !== schoolId) return false;
      if (medicineIdFilter !== "all" && row.medicineId !== medicineIdFilter) return false;
      if (locationIdFilter === "__none__" && row.locationId !== null) return false;
      if (locationIdFilter !== "all" && locationIdFilter !== "__none__" && row.locationId !== locationIdFilter)
        return false;
      if (needle) {
        const haystack = `${row.medicineName} ${row.medicineDetail} ${row.batchNumber} ${row.locationName} ${row.schoolName}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [allRows, schoolId, medicineIdFilter, locationIdFilter, search]);

  const healthCounts = useMemo(
    () => ({
      all: baseFiltered.length,
      low: baseFiltered.filter(isLowRow).length,
      expiring: baseFiltered.filter((row) => row.days !== null && row.days >= 0 && row.days <= 30).length,
      expired: baseFiltered.filter((row) => row.days !== null && row.days < 0).length,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseFiltered],
  );

  const filtered = baseFiltered.filter((row) => {
    if (health === "low") return isLowRow(row);
    if (health === "expiring") return row.days !== null && row.days >= 0 && row.days <= 30;
    if (health === "expired") return row.days !== null && row.days < 0;
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);
  const rows = filtered.slice((page - 1) * perPage, page * perPage);

  const totalUnits = balances.reduce((sum, b) => sum + Number(b.quantity), 0);
  const lowMedicineCount = new Set(
    balances
      .filter((b) => {
        const threshold = Number(medicineById.get(b.medicine_id)?.min_stock_threshold ?? 0);
        return threshold > 0 && Number(b.quantity) <= threshold;
      })
      .map((b) => b.medicine_id),
  ).size;
  const expiringCount = allRows.filter((row) => row.days !== null && row.days >= 0 && row.days <= 30).length;
  const expiredCount = allRows.filter((row) => row.days !== null && row.days < 0).length;

  const filtersActive =
    search.trim() !== "" ||
    schoolId !== "all" ||
    medicineIdFilter !== "all" ||
    locationIdFilter !== "all" ||
    health !== "all";

  const clearFilters = () => {
    setSearch("");
    setSchoolId("all");
    setMedicineIdFilter("all");
    setLocationIdFilter("all");
    setHealth("all");
  };

  /* Recent movements — follows the medicine filter above. */
  const transactionsQuery = useStockTransactions({
    per_page: 8,
    medicine_id: medicineIdFilter !== "all" ? medicineIdFilter : undefined,
  });
  const transactions: StockTransaction[] = transactionsQuery.data?.data ?? [];

  const TX_META: Record<string, { label: string; tone: StatusTone }> = {
    receipt: { label: "Received", tone: "success" },
    issue: { label: "Issued", tone: "info" },
    adjustment: { label: "Adjusted", tone: "neutral" },
  };

  /* Receive / issue / adjust modal */
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<StockTab>("receive");
  const [medicineId, setMedicineId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [notes, setNotes] = useState("");
  const [newBatchNumber, setNewBatchNumber] = useState("");
  const [newBatchExpiry, setNewBatchExpiry] = useState("");
  const [newBatchReceived, setNewBatchReceived] = useState(todayISO());

  const isNewBatch = tab === "receive" && batchId === "__new__";
  const formBatches = batchesByMedicine.get(medicineId) ?? [];
  // Adjust is location-total based, so a batch picked on another tab must not
  // leak into it (it would disable the location select for no reason).
  const selectedBatch = tab === "adjust" ? undefined : formBatches.find((b) => b.id === batchId);
  const selectedMedicine = medicineId ? medicineById.get(medicineId) : undefined;
  /** Stock where the operation will actually land: the chosen location (or unassigned). */
  const scopedOnHand = medicineId ? (balanceAt.get(`${medicineId}|${locationId}`) ?? 0) : 0;

  const openAdd = (
    mode: StockTab = "receive",
    preset?: { medicineId?: string; locationId?: string | null; batchId?: string },
  ) => {
    setTab(mode);
    setMedicineId(preset?.medicineId ?? "");
    setLocationId(preset?.locationId ?? "");
    setBatchId(preset?.batchId ?? "");
    setQuantity("");
    setReason("");
    setInvoiceRef("");
    setNotes("");
    setNewBatchNumber("");
    setNewBatchExpiry("");
    setNewBatchReceived(todayISO());
    setOpen(true);
  };

  /* Deep link from Medicines / Low stock: /my-work/stock?medicine=…&action=receive */
  const deepLinkMedicine = searchParams.get("medicine");
  const deepLinkAction = searchParams.get("action");
  useEffect(() => {
    if (!deepLinkMedicine || medicinesQuery.isLoading) return;
    const mode: StockTab =
      deepLinkAction === "issue" || deepLinkAction === "adjust" ? deepLinkAction : "receive";
    openAdd(mode, { medicineId: deepLinkMedicine });
    router.replace("/my-work/stock");
    // openAdd only resets local form state; it is intentionally not a dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkMedicine, deepLinkAction, medicinesQuery.isLoading]);

  const qty = Number(quantity);
  const qtyValid = quantity.trim() !== "" && Number.isFinite(qty);
  const selectedBatchDays = selectedBatch ? daysUntil(selectedBatch.expiry_date) : null;

  const formError = (() => {
    if (!medicineId) return null;
    if (!qtyValid) return "Enter a number.";
    if (!Number.isInteger(qty)) return "Use whole numbers only.";
    if (qty === 0) return tab === "adjust" ? "The change cannot be zero." : "Enter a quantity greater than 0.";
    if (tab === "receive") {
      if (qty < 0) return "Received quantity cannot be negative.";
      if (isNewBatch) {
        if (!newBatchNumber.trim()) return "Give the new batch a batch number.";
        if (!newBatchExpiry) return "Give the new batch an expiry date.";
      } else if (!batchId) {
        return "Choose the batch this stock belongs to, or add a new batch.";
      }
    }
    if (tab === "issue") {
      if (qty < 0) return "Issued quantity cannot be negative.";
      if (selectedBatch && selectedBatchDays !== null && selectedBatchDays < 0) {
        return "This batch has expired. Issue from another batch, or adjust it out of stock.";
      }
      const limit = selectedBatch ? Number(selectedBatch.quantity) : scopedOnHand;
      if (qty > limit) {
        return selectedBatch
          ? `Only ${formatQty(limit)} left in this batch.`
          : `Only ${formatQty(limit)} on hand ${locationId ? "at this location" : "(unassigned: choose a location or a batch)"}.`;
      }
    }
    if (tab === "adjust") {
      if (!reason.trim()) return "Say why the count is changing. It stays in the history.";
      if (scopedOnHand + qty < 0) return "This change would take stock below zero.";
    }
    return null;
  })();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["stock-balances"] });
    queryClient.invalidateQueries({ queryKey: ["medicine-batches"] });
    queryClient.invalidateQueries({ queryKey: ["stock-transactions"] });
    queryClient.invalidateQueries({ queryKey: ["medicines"] });
  };

  const saveMutate = useMutation({
    mutationFn: async (): Promise<void> => {
      if (tab === "receive" && isNewBatch) {
        await api.createMedicineBatch(medicineId, {
          batch_number: newBatchNumber.trim(),
          manufacturer: selectedMedicine?.manufacturer ?? undefined,
          supplier: selectedMedicine?.supplier ?? undefined,
          quantity: qty,
          received_date: newBatchReceived || todayISO(),
          expiry_date: newBatchExpiry,
          location_id: locationId || undefined,
        });
        return;
      }
      if (tab === "receive") {
        await api.receiveStock({
          medicine_id: medicineId,
          batch_id: batchId || undefined,
          quantity: qty,
          invoice_ref: invoiceRef.trim() || undefined,
          notes: notes.trim() || undefined,
        });
        return;
      }
      if (tab === "issue") {
        await api.issueStock({
          medicine_id: medicineId,
          batch_id: batchId || undefined,
          location_id: batchId ? undefined : locationId || undefined,
          quantity: qty,
          notes: notes.trim() || undefined,
        });
        return;
      }
      await api.adjustStock({
        medicine_id: medicineId,
        location_id: locationId || undefined,
        quantity_delta: qty,
        reason: reason.trim(),
        notes: notes.trim() || undefined,
      });
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(
        tab === "receive"
          ? isNewBatch
            ? `Batch ${newBatchNumber.trim()} added`
            : "Stock received"
          : tab === "issue"
            ? "Stock issued"
            : "Stock adjusted",
      );
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to update stock"),
  });

  const exportCsv = () =>
    downloadCsv(
      "stock-batches.csv",
      ["Medicine", "Detail", "Location", "School", "Batch", "Qty in batch", "On hand at location", "Minimum level", "Expiry", "Days left", "Received"],
      filtered.map((row) => [
        row.medicineName,
        row.medicineDetail,
        row.locationName,
        row.schoolName,
        row.batchNumber,
        formatQty(row.batchQty),
        formatQty(row.onHandAtLocation),
        formatQty(row.threshold),
        row.expiry,
        row.days === null ? "" : String(row.days),
        row.received,
      ]),
    );

  const columns: DataTableColumn<StockRow>[] = [
    {
      id: "medicine",
      isRowHeader: true,
      header: "Medicine",
      cell: (row) => (
        <div className="min-w-0">
          <div className="font-medium text-text-primary">{row.medicineName}</div>
          {row.medicineDetail ? (
            <div className="mt-0.5 text-caption-1-regular text-text-tertiary">{row.medicineDetail}</div>
          ) : null}
        </div>
      ),
    },
    {
      id: "location",
      header: "Location",
      cell: (row) => (
        <div className="min-w-0">
          <div>{row.locationName === "Unassigned" ? <span className="text-text-tertiary">Unassigned</span> : row.locationName}</div>
          {row.locationName !== "Unassigned" && row.schoolName !== "—" ? (
            <div className="mt-0.5 text-caption-1-regular text-text-tertiary">{row.schoolName}</div>
          ) : null}
        </div>
      ),
    },
    {
      id: "batch",
      header: "Batch",
      cell: (row) => <span className="tabular-nums">{row.batchNumber}</span>,
    },
    {
      id: "batch_qty",
      header: "Qty in batch",
      cell: (row) => <span className="tabular-nums text-text-primary">{formatQty(row.batchQty)}</span>,
    },
    {
      id: "on_hand",
      header: "On hand here",
      cell: (row) => (
        <div className="flex flex-col gap-1">
          <span className="font-medium tabular-nums text-text-primary">{formatQty(row.onHandAtLocation)}</span>
          <StockMeter onHand={row.onHandAtLocation} threshold={row.threshold} />
        </div>
      ),
    },
    {
      id: "expiry",
      header: "Expiry",
      cell: (row) => (
        <div className="flex flex-col gap-1">
          <span className="tabular-nums text-text-primary">{formatDate(row.expiry)}</span>
          <ExpiryPill date={row.expiry} />
        </div>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolStockManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiArrowRightLine}
              aria-label={`Issue ${row.medicineName}`}
              title={`Issue ${row.medicineName} (batch ${row.batchNumber})`}
              onClick={() =>
                openAdd("issue", { medicineId: row.medicineId, locationId: row.locationId, batchId: row.id })
              }
            />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolStockManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiEditLine}
              aria-label={`Adjust ${row.medicineName}`}
              title={`Adjust ${row.medicineName}`}
              onClick={() => openAdd("adjust", { medicineId: row.medicineId, locationId: row.locationId })}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  return (
    <PharmacyWorkspace
      title="Stock overview"
      description="What you have, batch by batch, and what's about to run out or expire. Soonest-expiring batches sit at the top."
      actions={
        <PermissionGate permissions={permissions} require={PERMISSIONS.schoolStockManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={() => openAdd("receive")}>
            Receive stock
          </Button>
        </PermissionGate>
      }
    >
      <PharmacyMetricGrid
        items={[
          {
            label: "Batches tracked",
            value: allRows.length.toLocaleString(),
            detail: "Across all locations",
          },
          {
            label: "Units on hand",
            value: totalUnits.toLocaleString(),
            detail: "Total stock right now",
          },
          {
            label: "Medicines low",
            value: lowMedicineCount.toLocaleString(),
            detail: "At or below their minimum level",
            tone: lowMedicineCount > 0 ? "danger" : "success",
          },
          {
            label: "Expiring within 30 days",
            value: expiringCount.toLocaleString(),
            detail: expiredCount > 0 ? `${expiredCount} already expired` : "Use these batches first",
            tone: expiredCount > 0 ? "danger" : expiringCount > 0 ? "warning" : "success",
          },
        ]}
      />

      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <PharmacyTableHeading
            title="Batch inventory"
            description="Filter instantly by typing, or pick a stock-health filter to jump to a problem list."
            trailing={
              <span className="text-caption-1-medium tabular-nums text-text-tertiary">
                {total.toLocaleString()} {total === 1 ? "batch" : "batches"}
              </span>
            }
          />

          <DataTable
            flush
            aria-label="Medicine stock"
            columns={columns}
            rows={rows}
            rowId={(row) => row.id}
            isLoading={isLoading || batchesQuery.isLoading}
            onResetFilters={filtersActive ? clearFilters : undefined}
            filtersActive={filtersActive}
            toolbar={
              <>
                <div className="w-full sm:w-56">
                  <Input value={search} onChange={(v: string) => setSearch(v)} placeholder="Search medicine or batch" aria-label="Search stock" />
                </div>
                <FilterChips<HealthFilter>
                  ariaLabel="Filter batches by stock health"
                  value={health}
                  onChange={setHealth}
                  options={[
                    { value: "all", label: "All batches", count: healthCounts.all },
                    { value: "low", label: "Low stock", count: healthCounts.low },
                    { value: "expiring", label: "Expiring ≤30 days", count: healthCounts.expiring },
                    { value: "expired", label: "Expired", count: healthCounts.expired },
                  ]}
                />
                <Select aria-label="School" selectedKey={schoolId} onSelectionChange={(key) => setSchoolId(key ? String(key) : "all")} className="w-44">
                  <SelectItem id="all">All schools</SelectItem>
                  {schools.map((school) => (
                    <SelectItem key={school.id} id={school.id}>
                      {school.name}
                    </SelectItem>
                  ))}
                </Select>
                <Select aria-label="Medicine" selectedKey={medicineIdFilter} onSelectionChange={(key) => setMedicineIdFilter(key ? String(key) : "all")} className="w-48">
                  <SelectItem id="all">All medicines</SelectItem>
                  {medicines.map((medicine) => (
                    <SelectItem key={medicine.id} id={medicine.id}>
                      {medicine.name}
                    </SelectItem>
                  ))}
                </Select>
                <Select aria-label="Location" selectedKey={locationIdFilter} onSelectionChange={(key) => setLocationIdFilter(key ? String(key) : "all")} className="w-44">
                  <SelectItem id="all">All locations</SelectItem>
                  <SelectItem id="__none__">Unassigned</SelectItem>
                  {locations.map((location) => (
                    <SelectItem key={location.id} id={location.id}>
                      {location.name}
                    </SelectItem>
                  ))}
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
                  <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} disabled={filtered.length === 0} onClick={exportCsv}>
                    Export
                  </Button>
                </span>
              </>
            }
            error={
              isError || batchesQuery.isError ? (
                <ErrorState
                  title="Could not load stock"
                  message="The stock list did not load. Check your connection and try again."
                  retry={
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => {
                        void medicinesQuery.refetch();
                        void batchesQuery.refetch();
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
              allRows.length === 0 && !isLoading ? (
                <EmptyState
                  icon={RiFlaskLine}
                  title="No stock yet"
                  body="Receive your first delivery to start tracking batches, quantities and expiry dates."
                  action={
                    <PermissionGate permissions={permissions} require={PERMISSIONS.schoolStockManage} fallback={null}>
                      <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={() => openAdd("receive")}>
                        Receive stock
                      </Button>
                    </PermissionGate>
                  }
                />
              ) : (
                <EmptyState
                  title="No batches match these filters"
                  body="Try a different search or quality filter, or clear everything to see all stock."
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
                  {total === 0 ? "Showing 0 of 0" : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total}`}
                </p>
                <Pagination aria-label="Medicine stock pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
              </div>
            }
          />
        </div>
      </SectionCard>

      {/* Recent movements */}
      <SectionCard className="p-5">
        <PharmacyTableHeading
          title="Recent movements"
          description={
            medicineIdFilter !== "all"
              ? `Latest stock changes for ${medicineById.get(medicineIdFilter)?.name ?? "the selected medicine"}.`
              : "The last things received, issued or adjusted across all medicines."
          }
          trailing={<RiHistoryLine className="size-5 text-foreground-icon-tertiary" aria-hidden />}
        />
        <div className="mt-4">
          {transactionsQuery.isLoading ? (
            <p className="text-body-2-regular text-text-tertiary">Loading recent movements…</p>
          ) : transactions.length === 0 ? (
            <p className="text-body-2-regular text-text-tertiary">No movements recorded yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-separator-border">
              {transactions.map((tx) => {
                const meta = TX_META[tx.transaction_type] ?? { label: tx.transaction_type, tone: "neutral" as StatusTone };
                const medicine = medicineById.get(tx.medicine_id);
                return (
                  <li key={tx.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-body-2-regular">
                    <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                    <span className="font-medium text-text-primary">{medicine?.name ?? "Medicine"}</span>
                    <span className={cx("tabular-nums font-medium", tx.quantity < 0 ? "text-text-error-primary" : "text-text-primary")}>
                      {tx.quantity > 0 ? `+${formatQty(tx.quantity)}` : formatQty(tx.quantity)}
                    </span>
                    <span className="tabular-nums text-text-tertiary">balance now {formatQty(tx.balance_after)}</span>
                    {tx.notes ? <span className="text-text-secondary">{tx.notes}</span> : null}
                    <span className="ms-auto text-caption-1-regular text-text-tertiary">{formatDateTime(tx.performed_at)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SectionCard>

      {/* Receive / issue / adjust modal */}
      <Drawer placement="end" size="lg" isOpen={open} onOpenChange={setOpen}>
        <DrawerHeader
          title={tab === "receive" ? "Receive stock" : tab === "issue" ? "Issue stock" : "Adjust stock"}
        >
          <div className="space-y-4">
            <div>
              <div className="flex gap-2" role="tablist" aria-label="Stock operation">
                {(["receive", "issue", "adjust"] as StockTab[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={tab === mode}
                    onClick={() => setTab(mode)}
                    className={cx(
                      "rounded-lg px-3 py-1.5 text-body-2-medium capitalize outline-none transition-colors",
                      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      tab === mode
                        ? "bg-text-primary text-background-primary-default"
                        : "border border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
                    )}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              <FieldHint>{TAB_HINTS[tab]}</FieldHint>
            </div>

            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Medicine *</label>
              <Select
                aria-label="Medicine"
                selectedKey={medicineId}
                onSelectionChange={(key) => {
                  setMedicineId(key ? String(key) : "");
                  setBatchId("");
                }}
                className="w-full"
              >
                <SelectItem id="">Choose a medicine</SelectItem>
                {medicines.map((medicine) => (
                  <SelectItem key={medicine.id} id={medicine.id}>
                    {medicine.name}
                    {medicine.strength ? ` · ${medicine.strength}` : ""}
                  </SelectItem>
                ))}
              </Select>
              {medicineId ? (
                <FieldHint>
                  On hand now: <strong className="font-medium text-text-primary">{formatQty(onHandTotalByMedicine.get(medicineId) ?? 0)}</strong> total
                  {` · ${formatQty(scopedOnHand)} ${locationId ? "at the chosen location" : "unassigned"} · `}
                  {selectedMedicine && Number(selectedMedicine.min_stock_threshold) > 0
                    ? `minimum level ${formatQty(selectedMedicine.min_stock_threshold)}`
                    : "no minimum set"}
                </FieldHint>
              ) : null}
            </div>

            {tab !== "adjust" ? (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">
                  {tab === "receive" ? "Batch *" : "Batch"}
                </label>
                <Select
                  aria-label="Batch"
                  selectedKey={batchId}
                  onSelectionChange={(key) => setBatchId(key ? String(key) : "")}
                  className="w-full"
                >
                  <SelectItem id="">
                    {tab === "receive" ? "Choose a batch" : "Earliest-expiring first (recommended)"}
                  </SelectItem>
                  {tab === "receive" && canCreateBatch ? <SelectItem id="__new__">New batch, arriving now</SelectItem> : null}
                  {formBatches.map((batch) => (
                    <SelectItem key={batch.id} id={batch.id}>
                      {batch.batch_number} · {formatQty(batch.quantity)} left · exp {formatDate(batch.expiry_date)}
                    </SelectItem>
                  ))}
                </Select>
                {tab === "issue" && !batchId ? (
                  <FieldHint>
                    {locationId
                      ? "Leave blank and we take from this location's batch that expires soonest."
                      : "Leave blank and we take from unassigned stock, soonest-expiring first. Pick a location or a batch to issue from a shelf."}
                  </FieldHint>
                ) : null}
                {tab === "receive" && !batchId ? (
                  <FieldHint>Every delivery belongs to a batch, so expiry tracking stays honest.</FieldHint>
                ) : null}
                {tab === "receive" && !canCreateBatch && !batchId ? (
                  <FieldHint>
                    New batches are created by pharmacy admins. Pick an existing batch, or ask an admin to add the new one first.
                  </FieldHint>
                ) : null}
              </div>
            ) : null}

            {isNewBatch ? (
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-border-button-default p-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Batch number *</label>
                  <Input aria-label="Batch number" value={newBatchNumber} onChange={(v: string) => setNewBatchNumber(v)} placeholder="e.g. B-4821" />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Expiry date *</label>
                  <Input aria-label="Expiry date" value={newBatchExpiry} onChange={(v: string) => setNewBatchExpiry(v)} type="date" />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Received on</label>
                  <Input aria-label="Received on" value={newBatchReceived} onChange={(v: string) => setNewBatchReceived(v)} type="date" />
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Location</label>
                <Select
                  aria-label="Location"
                  selectedKey={locationId}
                  onSelectionChange={(key) => setLocationId(key ? String(key) : "")}
                  className="w-full"
                  isDisabled={Boolean(selectedBatch)}
                >
                  <SelectItem id="">{tab === "adjust" ? "All locations combined" : "Choose a location"}</SelectItem>
                  {locations.map((location) => (
                    <SelectItem key={location.id} id={location.id}>
                      {location.name}
                    </SelectItem>
                  ))}
                </Select>
                {selectedBatch ? (
                  <FieldHint>Comes from the batch. It is already stored there.</FieldHint>
                ) : tab === "adjust" ? (
                  <FieldHint>Leave blank to adjust the total across every location.</FieldHint>
                ) : null}
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">
                  {tab === "adjust" ? "Change in quantity (+ or −) *" : tab === "receive" ? "Quantity received *" : "Quantity to issue *"}
                </label>
                <Input aria-label="Quantity" value={quantity} onChange={(v: string) => setQuantity(v)} type="number" />
                {tab === "adjust" ? (
                  <FieldHint>Negative removes stock, e.g. −5 for damaged items.</FieldHint>
                ) : null}
                {formError ? <FieldError>{formError}</FieldError> : null}
              </div>
            </div>

            {tab === "receive" && !isNewBatch ? (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Invoice reference</label>
                <Input aria-label="Invoice reference" value={invoiceRef} onChange={(v: string) => setInvoiceRef(v)} placeholder="Optional, from the delivery note" />
              </div>
            ) : null}

            {tab === "adjust" ? (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Reason *</label>
                <Input aria-label="Reason" value={reason} onChange={(v: string) => setReason(v)} placeholder="Why is the count changing?" />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {ADJUST_REASONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setReason(preset)}
                      aria-pressed={reason === preset}
                      className={cx(
                        "rounded-full border px-2.5 py-1 text-caption-1-medium outline-none transition-colors",
                        "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                        reason === preset
                          ? "border-text-primary bg-text-primary text-background-primary-default"
                          : "border-border-button-default text-text-secondary hover:bg-background-secondary-hover",
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Notes</label>
              <Input aria-label="Notes" value={notes} onChange={(v: string) => setNotes(v)} placeholder="Optional" />
            </div>
          </div>
        </DrawerHeader>
        <DrawerFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={!medicineId || Boolean(formError) || saveMutate.isPending}
            onClick={() => saveMutate.mutate()}
          >
            {tab === "receive" ? (isNewBatch ? "Add batch & stock" : "Receive stock") : tab === "issue" ? "Issue stock" : "Adjust stock"}
          </Button>
        </DrawerFooter>
      </Drawer>
    </PharmacyWorkspace>
  );
}