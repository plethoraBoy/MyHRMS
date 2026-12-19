"use client";
import { useAuth } from "@/stores/auth-store";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiAlertLine,
  RiEditLine,
  RiFilter3Line,
  RiHourglassLine,
  RiStackLine,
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
import { formatDate } from "@workspace/shared/format";
import type { MedicineBatch } from "@workspace/shared/types";
import { PERMISSIONS } from "@workspace/shared/permissions";
import {
  useInventoryLocations,
  useMedicines,
  useStockBalances,
} from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { useSchoolOptions } from "@/lib/use-school-options";
import { PharmacyMetricGrid, PharmacyTableHeading, PharmacyWorkspace } from "./pharmacy-workspace";

type StockTab = "receive" | "issue" | "adjust";

export function StockView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data: medicinesData, isLoading: medicinesLoading, isError: medicinesError, refetch: refetchMedicines } = useMedicines({ per_page: 100 });
  const { data: balancesData } = useStockBalances({ per_page: 200 });
  const { data: locationsData } = useInventoryLocations();
  const { data: schoolsData } = useSchoolOptions();

  const medicines = medicinesData?.data ?? [];
  const balances = balancesData?.data ?? [];
  const locations = locationsData?.data ?? [];
  const schools = schoolsData?.data ?? [];

  // One request for every medicine's batches instead of one request per
  // medicine (the screen used to fire up to 100 parallel calls).
  const medicineIds = useMemo(() => medicines.map((medicine) => medicine.id), [medicines]);
  const batchesQuery = useQuery({
    queryKey: ["medicine-batches", "bulk", medicineIds],
    queryFn: () => api.medicineBatchesBulk(medicineIds),
    enabled: medicineIds.length > 0,
  });
  const batchesLoading = batchesQuery.isLoading;
  const batchesByMedicine = useMemo(() => {
    const map = new Map<string, MedicineBatch[]>();
    for (const batch of batchesQuery.data?.data ?? []) {
      const list = map.get(batch.medicine_id) ?? [];
      list.push(batch);
      map.set(batch.medicine_id, list);
    }
    return map;
  }, [batchesQuery.data]);

  const schoolNameById = useMemo(
    () => new Map(schools.map((school) => [school.id, school.name])),
    [schools],
  );
  const locationById = useMemo(
    () => new Map(locations.map((location) => [location.id, location])),
    [locations],
  );
  const balanceByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const balance of balances) {
      map.set(`${balance.medicine_id}|${balance.location_id ?? ""}`, Number(balance.quantity));
    }
    return map;
  }, [balances]);

  const [draftSchoolId, setDraftSchoolId] = useState<string | undefined>(undefined);
  const [draftMedicineId, setDraftMedicineId] = useState<string | undefined>(undefined);
  const [appliedSchoolId, setAppliedSchoolId] = useState<string | undefined>(undefined);
  const [appliedMedicineId, setAppliedMedicineId] = useState<string | undefined>(undefined);
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [expiringOnly, setExpiringOnly] = useState(false);

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");

  const todayISO = new Date().toISOString().slice(0, 10);
  const expiryCutoff = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  const allRows = useMemo(() => {
    const rows: any[] = [];
    medicines.forEach((medicine) => {
      const batches = batchesByMedicine.get(medicine.id) ?? [];
      for (const batch of batches) {
        const location = batch.location_id ? locationById.get(batch.location_id) : undefined;
        rows.push({
          id: batch.id,
          medicineId: medicine.id,
          medicineName: medicine.name,
          schoolId: location?.institution_id ?? null,
          schoolName: location?.institution_id
            ? (schoolNameById.get(location.institution_id) ?? "-")
            : "-",
          batchNumber: batch.batch_number,
          totalQty: Number(batch.quantity),
          available:
            balanceByKey.get(`${medicine.id}|${batch.location_id ?? ""}`) ??
            Number(batch.quantity),
          unit: medicine.dosage_form ?? "-",
          expiry: batch.expiry_date,
          purchased: batch.received_date,
          locationId: batch.location_id ?? null,
          threshold: Number(medicine.min_stock_threshold ?? 0),
        });
      }
    });
    return rows;
  }, [medicines, batchesByMedicine, balanceByKey, locationById, schoolNameById]);

  const filtered = allRows.filter((row) => {
    if (appliedSchoolId && row.schoolId !== appliedSchoolId) return false;
    if (appliedMedicineId && row.medicineId !== appliedMedicineId) return false;
    if (lowStockOnly && row.available > row.threshold) return false;
    if (expiringOnly && (row.expiry < todayISO || row.expiry > expiryCutoff)) return false;
    return true;
  });
  const needle = search.trim().toLowerCase();
  const searched = needle
    ? filtered.filter(
        (row) =>
          row.medicineName.toLowerCase().includes(needle) ||
          row.batchNumber.toLowerCase().includes(needle) ||
          row.schoolName.toLowerCase().includes(needle),
      )
    : filtered;
  const total = searched.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);
  const rows = searched.slice((page - 1) * perPage, page * perPage);
  const totalUnits = balances.reduce((sum, balance) => sum + Number(balance.quantity), 0);
  const lowStockMedicineCount = new Set(
    allRows.filter((row) => row.available <= row.threshold).map((row) => row.medicineId),
  ).size;
  const expiringBatchCount = allRows.filter(
    (row) => Boolean(row.expiry) && row.expiry >= todayISO && row.expiry <= expiryCutoff,
  ).length;

  const applyFilters = () => {
    setAppliedSchoolId(draftSchoolId);
    setAppliedMedicineId(draftMedicineId);
    setPage(1);
  };
  const clearFilters = () => {
    setDraftSchoolId(undefined);
    setDraftMedicineId(undefined);
    setAppliedSchoolId(undefined);
    setAppliedMedicineId(undefined);
    setLowStockOnly(false);
    setExpiringOnly(false);
    setSearch("");
    setPage(1);
  };

  // Add / adjust modal
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<StockTab>("receive");
  const [medicineId, setMedicineId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [notes, setNotes] = useState("");

  const formBatches = batchesByMedicine.get(medicineId) ?? [];

  const openAdd = (
    mode: StockTab = "receive",
    preset?: { medicineId: string; locationId: string | null },
  ) => {
    setTab(mode);
    setMedicineId(preset?.medicineId ?? "");
    setLocationId(preset?.locationId ?? "");
    setBatchId("");
    setQuantity("");
    setReason("");
    setInvoiceRef("");
    setNotes("");
    setOpen(true);
  };

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["stock-balances"] });
    queryClient.invalidateQueries({ queryKey: ["medicine-batches"] });
  };

  const saveMutate = useMutation({
    mutationFn: async (): Promise<void> => {
      const qty = parseInt(quantity) || 0;
      if (tab === "receive") {
        await api.receiveStock({
          medicine_id: medicineId,
          batch_id: batchId || undefined,
          location_id: locationId || undefined,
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
          location_id: locationId || undefined,
          quantity: qty,
          notes: notes.trim() || undefined,
        });
        return;
      }
      await api.adjustStock({
        medicine_id: medicineId,
        location_id: locationId || undefined,
        quantity_delta: qty,
        reason: reason.trim() || "Adjustment",
        notes: notes.trim() || undefined,
      });
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(
        tab === "receive" ? "Stock received" : tab === "issue" ? "Stock issued" : "Stock adjusted",
      );
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to update stock"),
  });

  const columns: DataTableColumn<any>[] = [
    {
      id: "medicine", isRowHeader: true,
      header: "Medicine",
      cell: (row: any) => <span className="font-medium text-text-primary">{row.medicineName}</span>,
    },
    { id: "school", header: "School", cell: (row: any) => row.schoolName },
    { id: "batch", header: "Batch", cell: (row: any) => row.batchNumber },
    { id: "total_qty", header: "Total Qty", cell: (row: any) => Number(row.totalQty).toFixed(2) },
    {
      id: "available",
      header: "Available",
      cell: (row: any) => (
        <span className="font-medium text-text-primary">{Number(row.available).toFixed(2)}</span>
      ),
    },
    { id: "unit", header: "Unit", cell: (row: any) => row.unit },
    { id: "expiry", header: "Expiry", cell: (row: any) => formatDate(row.expiry) },
    { id: "purchased", header: "Purchased", cell: (row: any) => formatDate(row.purchased) },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolStockManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiEditLine}
              aria-label={`Adjust ${row.medicineName}`}
              title={`Adjust ${row.medicineName}`}
              onClick={() =>
                openAdd("adjust", { medicineId: row.medicineId, locationId: row.locationId })
              }
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  return (
    <PharmacyWorkspace
      title="Stock overview"
      description="Track on-hand quantities by medicine, batch and school. Receive deliveries, issue stock and reconcile adjustments from one workspace."
      actions={
        <>
          <Button
            variant={lowStockOnly ? "primary" : "secondary"}
            size="small"
            leadingIcon={RiAlertLine}
            aria-pressed={lowStockOnly}
            onClick={() => {
              setLowStockOnly((current) => !current);
              setPage(1);
            }}
          >
            Low stock
          </Button>
          <Button
            variant={expiringOnly ? "primary" : "secondary"}
            size="small"
            leadingIcon={RiHourglassLine}
            aria-pressed={expiringOnly}
            onClick={() => {
              setExpiringOnly((current) => !current);
              setPage(1);
            }}
          >
            Expiry
          </Button>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolStockManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={() => openAdd("receive")}>
              Receive stock
            </Button>
          </PermissionGate>
        </>
      }
    >
      <PharmacyMetricGrid
        items={[
          { label: "Stock batches", value: allRows.length, detail: "Batch and location records loaded" },
          { label: "Units on hand", value: totalUnits.toLocaleString(), detail: "Across the selected inventory balances" },
          { label: "Medicines to review", value: lowStockMedicineCount, detail: "At or below their reorder threshold" },
          { label: "Expiring in 30 days", value: expiringBatchCount, detail: "Batches requiring a rotation check" },
        ]}
      />

      {/* Filters */}
      <SectionCard className="p-4 sm:p-5">
        <div className="mb-4">
          <PharmacyTableHeading
            title="Filter inventory"
            description="Narrow stock by institution, medicine, availability or expiry window."
          />
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_1fr_auto]">
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">School</label>
            <Select
              aria-label="School"
              selectedKey={draftSchoolId ?? "all"}
              onSelectionChange={(key) =>
                setDraftSchoolId(key && String(key) !== "all" ? String(key) : undefined)
              }
              className="w-full"
            >
              <SelectItem id="all">All Schools</SelectItem>
              {schools.map((school) => (
                <SelectItem key={school.id} id={school.id}>{school.name}</SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Medicine</label>
            <Select
              aria-label="Medicine"
              selectedKey={draftMedicineId ?? "all"}
              onSelectionChange={(key) =>
                setDraftMedicineId(key && String(key) !== "all" ? String(key) : undefined)
              }
              className="w-full"
            >
              <SelectItem id="all">All Medicines</SelectItem>
              {medicines.map((medicine) => (
                <SelectItem key={medicine.id} id={medicine.id}>{medicine.name}</SelectItem>
              ))}
            </Select>
          </div>
          <div className="flex items-end gap-2">
            <Button variant="primary" size="small" leadingIcon={RiFilter3Line} onClick={applyFilters}>
              Filter
            </Button>
            <Button variant="secondary" size="small" onClick={clearFilters}>
              Clear
            </Button>
          </div>
        </div>
      </SectionCard>

      {/* Batch inventory */}
      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <PharmacyTableHeading
            title="Batch inventory"
            description={`${total.toLocaleString()} matching batch records across your selected filters.`}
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
                  <SelectItem key={count} id={String(count)}>{count}</SelectItem>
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
                placeholder="Search stock..."
                aria-label="Search stock"
              />
            </div>
          </div>

          {medicinesLoading || batchesLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Medicine Stock"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.id}
              error={medicinesError || batchesQuery.isError ? (
                <ErrorState
                  title="Could not load stock"
                  message="The stock request failed. Try again."
                  retry={
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => {
                        void refetchMedicines();
                        void batchesQuery.refetch();
                      }}
                    >
                      Try again
                    </Button>
                  }
                />
              ) : undefined}
              empty={<EmptyState title="No stock batches" body="Receive stock to begin tracking inventory." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <Pagination
              aria-label="Medicine stock pages"
              page={page}
              totalPages={totalPages}
              onChange={setPage}
              className="w-auto"
            />
          </div>
        </div>
      </SectionCard>

      {/* Receive / issue / adjust modal */}
      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader title={tab === "receive" ? "Add Stock (Receive)" : tab === "issue" ? "Issue Stock" : "Adjust Stock"}>
          <div className="space-y-4">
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
                      ? "bg-accent-800 text-text-white"
                      : "border border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
                  )}
                >
                  {mode}
                </button>
              ))}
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
                <SelectItem id="">Select medicine</SelectItem>
                {medicines.map((medicine) => (
                  <SelectItem key={medicine.id} id={medicine.id}>{medicine.name}</SelectItem>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Location</label>
                <Select aria-label="Location" selectedKey={locationId} onSelectionChange={(key) => setLocationId(key ? String(key) : "")} className="w-full">
                  <SelectItem id="">—</SelectItem>
                  {locations.map((location) => (
                    <SelectItem key={location.id} id={location.id}>{location.name}</SelectItem>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Batch</label>
                <Select aria-label="Batch" selectedKey={batchId} onSelectionChange={(key) => setBatchId(key ? String(key) : "")} className="w-full">
                  <SelectItem id="">—</SelectItem>
                  {formBatches.map((batch) => (
                    <SelectItem key={batch.id} id={batch.id}>
                      {batch.batch_number} (exp {batch.expiry_date})
                    </SelectItem>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">
                {tab === "adjust" ? "Quantity Delta (+/-) *" : "Quantity *"}
              </label>
              <Input aria-label="Quantity" value={quantity} onChange={(v: string) => setQuantity(v)} type="number" />
            </div>
            {tab === "adjust" && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Reason *</label>
                <Input aria-label="Reason" value={reason} onChange={(v: string) => setReason(v)} placeholder="e.g. Damaged stock" />
              </div>
            )}
            {tab === "receive" && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Invoice Ref</label>
                <Input aria-label="Invoice Ref" value={invoiceRef} onChange={(v: string) => setInvoiceRef(v)} />
              </div>
            )}
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Notes</label>
              <Input aria-label="Notes" value={notes} onChange={(v: string) => setNotes(v)} />
            </div>
          </div>
        </ModalHeader>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={!medicineId || !quantity || saveMutate.isPending}
            onClick={() => saveMutate.mutate()}
          >
            {tab === "receive" ? "Receive Stock" : tab === "issue" ? "Issue Stock" : "Adjust Stock"}
          </Button>
        </ModalFooter>
      </Modal>
    </PharmacyWorkspace>
  );
}
