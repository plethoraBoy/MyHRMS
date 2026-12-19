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

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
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
  const { data, isLoading, isError, refetch } = useAcademicYears({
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

  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.schoolAcademicYearsManage);

  const columns: DataTableColumn<any>[] = [
    {
      id: "name",
      isRowHeader: true,
      header: "Academic year",
      cell: (row: any) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-text-primary">{row.name}</p>
          {row.code ? (
            <p className="truncate font-mono text-caption-1-regular text-text-tertiary">{row.code}</p>
          ) : null}
        </div>
      ),
    },
    { id: "start_date", header: "Starts", cell: (row: any) => formatDate(row.start_date) },
    { id: "end_date", header: "Ends", cell: (row: any) => formatDate(row.end_date) },
    {
      id: "current",
      header: "Current",
      cell: (row: any) =>
        row.is_active ? <StatusBadge tone="success">Current</StatusBadge> : <span className="text-text-tertiary">–</span>,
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
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicYearsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiEditLine}
              aria-label={`Edit ${row.name}`}
              title={`Edit ${row.name}`}
              onClick={() => openEdit(row)}
            />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicYearsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Archive ${row.name}`}
              title={`Archive ${row.name}`}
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

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Academic years"
        description="Year ranges for each institution. Only one year per institution is current at a time."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicYearsManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              Add academic year
            </Button>
          </PermissionGate>
        }
      />

      <DataTable
        aria-label="Academic years"
        columns={columns}
        rows={rows}
        rowId={(row: any) => row.id}
        isLoading={isLoading}
        onResetFilters={search ? () => setSearch("") : undefined}
        filtersActive={search.trim() !== ""}
        toolbar={
          <>
            <Select
              aria-label="Institution"
              selectedKey={institutionId ?? ""}
              onSelectionChange={(key) => {
                setInstitutionId(key ? String(key) : undefined);
                setPage(1);
              }}
              className="w-52"
            >
              {schools.map((school) => (
                <SelectItem key={school.id} id={school.id}>
                  {school.name}
                </SelectItem>
              ))}
            </Select>
            <div className="w-full sm:w-56">
              <Input
                value={search}
                onChange={(value: string) => setSearch(value)}
                placeholder="Search academic years"
                aria-label="Search academic years"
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
              title="Could not load academic years"
              message="The academic years request failed. Check your connection and try again."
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
            icon={RiCalendarLine}
            title={search ? "No academic years match your search" : "No academic years yet"}
            body={
              search
                ? "Try a different search term, or clear the search."
                : "Add the first academic year for this institution so classes and students can be grouped by year."
            }
            action={
              search ? (
                <Button variant="secondary" size="small" onClick={() => setSearch("")}>
                  Clear search
                </Button>
              ) : canManage ? (
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
                  Add academic year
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
            <Pagination aria-label="Academic years pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
          </div>
        }
      />

      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader
          title={editingId ? "Edit academic year" : "Add academic year"}
          description={editingId ? "Update the dates or status." : "Give the year a name and date range."}
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Select
            label="Institution"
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Name" value={name} onChange={(value: string) => setName(value)} placeholder="2026-2027" />
            <Input label="Code" value={code} onChange={(value: string) => setCode(value)} placeholder="AY-2026" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Start date" value={startDate} onChange={(value: string) => setStartDate(value)} type="date" />
            <Input label="End date" value={endDate} onChange={(value: string) => setEndDate(value)} type="date" />
          </div>
          <Select label="Status" selectedKey={status} onSelectionChange={(key) => setStatus(key as string)} className="w-full">
            <SelectItem id="planned">Planned</SelectItem>
            <SelectItem id="active">Active</SelectItem>
            <SelectItem id="completed">Completed</SelectItem>
            <SelectItem id="archived">Archived</SelectItem>
          </Select>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={createMutate.isPending || updateMutate.isPending}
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
            {editingId ? "Save changes" : "Add academic year"}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
