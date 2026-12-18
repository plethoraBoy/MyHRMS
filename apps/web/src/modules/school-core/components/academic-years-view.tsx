"use client";
import { useAuth } from "@/stores/auth-store";

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiCalendarLine,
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
import { formatDate } from "@workspace/shared/format";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useAcademicYears } from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  planned: "neutral",
  active: "success",
  completed: "neutral",
  archived: "neutral",
};

export function AcademicYearsView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data: schoolsData } = useSchoolOptions();
  const schools = schoolsData?.data ?? [];

  const [institutionId, setInstitutionId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!institutionId && schools.length > 0) {
      setInstitutionId(schools[0].id);
    }
  }, [institutionId, schools]);

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const { data, isLoading } = useAcademicYears({
    institution_id: institutionId,
    page,
    per_page: perPage,
  });
  const total = data?.meta?.total ?? 0;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formInstitutionId, setFormInstitutionId] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [status, setStatus] = useState("planned");

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["academic-years"] });

  const createMutate = useMutation({
    mutationFn: () =>
      api.createAcademicYear(formInstitutionId, {
        name,
        code,
        start_date: startDate,
        end_date: endDate,
        status,
      }),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success("Academic year created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to create academic year"),
  });

  const updateMutate = useMutation({
    mutationFn: (variables: {
      id: string;
      body: Parameters<typeof api.updateAcademicYear>[1];
    }) => api.updateAcademicYear(variables.id, variables.body),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success("Academic year updated");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to update academic year"),
  });

  const openCreate = () => {
    setEditingId(null);
    setFormInstitutionId(institutionId ?? "");
    setName("");
    setCode("");
    setStartDate("");
    setEndDate("");
    setStatus("planned");
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setFormInstitutionId(row.institution_id ?? institutionId ?? "");
    setName(row.name ?? "");
    setCode(row.code ?? "");
    setStartDate(row.start_date ?? "");
    setEndDate(row.end_date ?? "");
    setStatus(row.status ?? "planned");
    setOpen(true);
  };

  const allRows = data?.data ?? [];
  const needle = search.trim().toLowerCase();
  const rows = (
    needle
      ? allRows.filter(
          (year) =>
            year.name.toLowerCase().includes(needle) ||
            year.code.toLowerCase().includes(needle),
        )
      : allRows
  ).map((y) => ({ ...y }));

  const columns: DataTableColumn<any>[] = [
    { id: "name", isRowHeader: true, header: "Name", cell: (row: any) => row.name },
    { id: "start_date", header: "Start Date", cell: (row: any) => formatDate(row.start_date) },
    { id: "end_date", header: "End Date", cell: (row: any) => formatDate(row.end_date) },
    {
      id: "current",
      header: "Current",
      cell: (row: any) =>
        row.is_active ? (
          <span className="inline-flex items-center rounded-full bg-accent-800 px-2 py-0.5 text-caption-1-medium text-text-white">
            Current
          </span>
        ) : (
          <span className="text-text-tertiary">—</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row: any) => (
        <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>
          {row.status.charAt(0).toUpperCase() + row.status.slice(1)}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicYearsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiEditLine}
              aria-label={`Edit ${row.name}`}
              onClick={() => openEdit(row)}
            />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicYearsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Archive ${row.name}`}
              className="text-text-error-primary"
              onClick={() => {
                if (window.confirm("Archive this academic year?")) {
                  updateMutate.mutate({
                    id: row.id,
                    body: { status: "archived", is_active: false },
                  });
                }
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
    <SectionCard className="p-5">
      <div className="flex flex-col gap-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-title-3-semibold text-text-primary">
            <RiCalendarLine className="size-5 text-accent-600" aria-hidden />
            Academic Years
          </h2>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicYearsManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              Add Academic Year
            </Button>
          </PermissionGate>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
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
            <Select
              aria-label="Institution"
              selectedKey={institutionId ?? ""}
              onSelectionChange={(key) => {
                setInstitutionId(key ? String(key) : undefined);
                setPage(1);
              }}
              className="w-56"
            >
              {schools.map((school) => (
                <SelectItem key={school.id} id={school.id}>
                  {school.name}
                </SelectItem>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-64">
            <Input
              value={search}
              onChange={(value: string) => setSearch(value)}
              placeholder="Search..."
              aria-label="Search academic years"
            />
          </div>
        </div>

        {/* Table */}
        {isLoading ? (
          <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
            Loading…
          </div>
        ) : (
          <DataTable flush
            aria-label="Academic Years"
            columns={columns}
            rows={rows}
            rowId={(row: any) => row.id}
            empty={<EmptyState title="No academic years" body="Create your first academic year." />}
          />
        )}

        {/* Footer pagination */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-2-regular text-text-secondary">
            {total === 0
              ? "Showing 0 of 0 entries"
              : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
          </p>
          <nav aria-label="Academic years pages" className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="First page"
              className={pageButtonClass(false, page <= 1)}
              disabled={page <= 1}
              onClick={() => setPage(1)}
            >
              «
            </button>
            <button
              type="button"
              aria-label="Previous page"
              className={pageButtonClass(false, page <= 1)}
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(current - 1, 1))}
            >
              ‹
            </button>
            <span aria-current="page" className={pageButtonClass(true, false)}>
              {page}
            </span>
            <button
              type="button"
              aria-label="Next page"
              className={pageButtonClass(false, page >= totalPages)}
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(current + 1, totalPages))}
            >
              ›
            </button>
            <button
              type="button"
              aria-label="Last page"
              className={pageButtonClass(false, page >= totalPages)}
              disabled={page >= totalPages}
              onClick={() => setPage(totalPages)}
            >
              »
            </button>
          </nav>
        </div>
      </div>

      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader title={editingId ? "Edit Academic Year" : "Add Academic Year"}>
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Institution</label>
              <Select
                selectedKey={formInstitutionId}
                onSelectionChange={(key) => setFormInstitutionId(key ? String(key) : "")}
                className="w-full"
                isDisabled={Boolean(editingId)}
              >
                {schools.map((school) => (
                  <SelectItem key={school.id} id={school.id}>
                    {school.name}
                  </SelectItem>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Name</label>
                <Input value={name} onChange={(value: string) => setName(value)} placeholder="2026-2027" />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Code</label>
                <Input value={code} onChange={(value: string) => setCode(value)} placeholder="AY-2026" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Start Date</label>
                <Input
                  value={startDate}
                  onChange={(value: string) => setStartDate(value)}
                  type="date"
                />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">End Date</label>
                <Input value={endDate} onChange={(value: string) => setEndDate(value)} type="date" />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
              <Select
                selectedKey={status}
                onSelectionChange={(key) => setStatus(key as string)}
                className="w-full"
              >
                <SelectItem id="planned">Planned</SelectItem>
                <SelectItem id="active">Active</SelectItem>
                <SelectItem id="completed">Completed</SelectItem>
                <SelectItem id="archived">Archived</SelectItem>
              </Select>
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
            onClick={() => {
              if (editingId) {
                updateMutate.mutate({
                  id: editingId,
                  body: {
                    name,
                    code,
                    start_date: startDate,
                    end_date: endDate,
                    status,
                    is_active: status === "active",
                  },
                });
              } else {
                createMutate.mutate();
              }
            }}
          >
            {editingId ? "Save Changes" : "Add Academic Year"}
          </Button>
        </ModalFooter>
      </Modal>
    </SectionCard>
  );
}
