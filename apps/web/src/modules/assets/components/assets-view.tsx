"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiComputerLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import type { AssetRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useAssets, useEmployees } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const STATUS_TONE: Record<AssetRow["status"], StatusTone> = {
  available: "success",
  assigned: "info",
  maintenance: "warning",
  retired: "neutral",
};

const CATEGORIES = ["laptop", "desktop", "monitor", "phone", "tablet", "network", "peripheral", "furniture", "vehicle", "other"];

/** "maintenance" -> "Maintenance". */
function humanize(value: string): string {
  const text = value.replaceAll("_", " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function AssetsView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.assetManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState("all");
  const assets = useAssets(statusFilter === "all" ? { page: 1, per_page: 100 } : { status: statusFilter, page: 1, per_page: 100 });
  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeName = useMemo(
    () => new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`])),
    [employees.data],
  );

  const [tag, setTag] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("laptop");
  const [serial, setSerial] = useState("");
  const [cost, setCost] = useState("");
  const [assignTarget, setAssignTarget] = useState<AssetRow | null>(null);
  const [assignEmployeeId, setAssignEmployeeId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["assets"] });
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const createAsset = useMutation({
    mutationFn: () =>
      api.createAsset({
        asset_tag: tag,
        name,
        category,
        serial_number: serial || undefined,
        purchase_cost: cost || undefined,
      }),
    onSuccess: () => {
      setTag(""); setName(""); setSerial(""); setCost(""); setError(null);
      toast.success("Asset registered.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to register asset"),
  });

  const assign = useMutation({
    mutationFn: () => api.assignAsset(assignTarget?.id as string, { employee_id: assignEmployeeId }),
    onSuccess: () => {
      setAssignTarget(null); setAssignEmployeeId(""); setError(null);
      toast.success("Asset assigned.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to assign asset"),
  });

  const act = useMutation({
    mutationFn: (input: { id: string; kind: "return" | "maintenance" | "retired" }) =>
      input.kind === "return"
        ? api.returnAsset(input.id)
        : api.setAssetStatus(input.id, { status: input.kind }),
    onSuccess: () => {
      setError(null);
      toast.success("Asset updated.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to update asset"),
  });

  const columns: DataTableColumn<AssetRow>[] = [
    { id: "tag", header: "Tag", isRowHeader: true, cell: (row) => row.asset_tag },
    { id: "name", header: "Asset", cell: (row) => row.name },
    { id: "category", header: "Category", cell: (row) => humanize(row.category) },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={STATUS_TONE[row.status]}>{humanize(row.status)}</StatusBadge>,
    },
    {
      id: "assigned",
      header: "Assigned to",
      cell: (row) =>
        row.assigned_employee_id
          ? (employeeName.get(row.assigned_employee_id) ?? row.assigned_employee_id.slice(0, 8))
          : "—",
    },
    {
      id: "cost",
      header: "Cost",
      cell: (row) => (row.purchase_cost ? `${row.currency} ${row.purchase_cost}` : "—"),
    },
    { id: "created", header: "Registered", cell: (row) => formatDateTime(row.created_at) },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            cell: (row: AssetRow) => (
              <div className="flex gap-1">
                {row.status === "available" && (
                  <Button variant="ghost" size="xs" onClick={() => { setAssignTarget(row); setAssignEmployeeId(""); }}>
                    Assign
                  </Button>
                )}
                {row.status === "assigned" && (
                  <Button variant="ghost" size="xs" disabled={act.isPending} onClick={() => act.mutate({ id: row.id, kind: "return" })}>
                    Return
                  </Button>
                )}
                {row.status !== "retired" && row.status !== "assigned" && (
                  <Button variant="ghost" size="xs" disabled={act.isPending} onClick={() => act.mutate({ id: row.id, kind: "maintenance" })}>
                    Maintenance
                  </Button>
                )}
                {row.status !== "retired" && (
                  <Button variant="ghost" size="xs" disabled={act.isPending} onClick={() => act.mutate({ id: row.id, kind: "retired" })}>
                    Retire
                  </Button>
                )}
              </div>
            ),
          } satisfies DataTableColumn<AssetRow>,
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Assets"
        description="IT and office asset register: assign equipment to employees and track its condition."
        actions={
          canManage ? (
            <ModalTrigger>
              <Button variant="primary" size="small" leadingIcon={RiAddLine}>
                Register asset
              </Button>
              <Modal size="md" aria-label="Register asset">
                <ModalHeader title="Register asset" description="One row per physical item, tagged for inventory." />
                <ModalBody className="flex flex-col gap-4 py-2">
                  <div className="grid grid-cols-2 gap-3">
                    <Input label="Asset tag" value={tag} onChange={setTag} placeholder="LT-001" />
                    <Input label="Name" value={name} onChange={setName} placeholder="ThinkPad X1" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Select label="Category" selectedKey={category} onSelectionChange={(key) => setCategory(String(key))}>
                      {CATEGORIES.map((c) => (
                        <SelectItem key={c} id={c}>{humanize(c)}</SelectItem>
                      ))}
                    </Select>
                    <Input label="Serial number" value={serial} onChange={setSerial} />
                  </div>
                  <Input label="Purchase cost" value={cost} onChange={setCost} inputMode="decimal" placeholder="120000.00" />
                  {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                </ModalBody>
                <ModalFooter>
                  <Button variant="primary" disabled={!tag.trim() || !name.trim() || createAsset.isPending} onClick={() => createAsset.mutate()}>
                    {createAsset.isPending ? "Registering…" : "Register"}
                  </Button>
                </ModalFooter>
              </Modal>
            </ModalTrigger>
          ) : undefined
        }
      />

      {error && !assignTarget && (
        <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>
      )}

      <DataTable
        aria-label="Assets"
        columns={columns}
        rows={assets.data?.data ?? []}
        rowId={(row) => row.id}
        isLoading={assets.isLoading}
        error={
          assets.isError ? (
            <ErrorState
              title="Unable to load assets"
              retry={
                <Button variant="secondary" size="small" onClick={() => void assets.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
        empty={<EmptyState icon={RiComputerLine} title="No assets" body={canManage ? "Register laptops, monitors and other equipment to track assignments." : "Equipment assigned to you will appear here."} />}
        toolbar={
          <Select label="Status" selectedKey={statusFilter} onSelectionChange={(key) => setStatusFilter(String(key))} className="w-44">
            <SelectItem id="all">All</SelectItem>
            <SelectItem id="available">Available</SelectItem>
            <SelectItem id="assigned">Assigned</SelectItem>
            <SelectItem id="maintenance">Maintenance</SelectItem>
            <SelectItem id="retired">Retired</SelectItem>
          </Select>
        }
        onResetFilters={() => setStatusFilter("all")}
        filtersActive={statusFilter !== "all"}
      />

      {assignTarget && (
        <Modal size="md" aria-label="Assign asset" isOpen onOpenChange={(open) => !open && setAssignTarget(null)}>
          <ModalHeader title={`Assign ${assignTarget.asset_tag}`} description="The asset becomes unavailable to everyone else until returned." />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Select
              label="Employee"
              selectedKey={assignEmployeeId || "none"}
              onSelectionChange={(key) => setAssignEmployeeId(String(key) === "none" ? "" : String(key))}
            >
              <SelectItem id="none">Select employee</SelectItem>
              {(employees.data?.data ?? []).map((employee) => (
                <SelectItem key={employee.id} id={employee.id}>
                  {employee.first_name} {employee.last_name}
                </SelectItem>
              ))}
            </Select>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => setAssignTarget(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={!assignEmployeeId || assign.isPending} onClick={() => assign.mutate()}>
              {assign.isPending ? "Assigning…" : "Assign"}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
