"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiDeleteBinLine, RiMoneyDollarCircleLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDate, formatDateTime } from "@workspace/shared/format";
import type { ExpenseCategoryRow, ExpenseClaimRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useExpenseCategories, useExpenseClaim, useExpenseClaims } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const CLAIM_TONE: Record<ExpenseClaimRow["status"], StatusTone> = {
  draft: "neutral",
  submitted: "warning",
  approved: "info",
  rejected: "danger",
  reimbursed: "success",
  cancelled: "neutral",
};

interface DraftItem {
  /** Stable list identity: removing a row must not shift the others' state. */
  key: string;
  category_id: string;
  expense_date: string;
  amount: string;
  description: string;
}

const emptyItem = (): DraftItem => ({
  key: crypto.randomUUID(),
  category_id: "",
  expense_date: new Date().toISOString().slice(0, 10),
  amount: "",
  description: "",
});

export function ExpensesView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canApprove = permissions.includes(PERMISSIONS.expenseApprove) || permissions.includes("*");
  const canManage = permissions.includes(PERMISSIONS.expenseManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const claims = useExpenseClaims({ page: 1, per_page: 100 });
  const categories = useExpenseCategories();
  const [viewClaimId, setViewClaimId] = useState<string | null>(null);
  const claimDetail = useExpenseClaim(viewClaimId);

  const [title, setTitle] = useState("");
  const [items, setItems] = useState<DraftItem[]>([emptyItem()]);
  const [categoryName, setCategoryName] = useState("");
  const [categoryCap, setCategoryCap] = useState("");
  const [statusClaim, setStatusClaim] = useState<ExpenseClaimRow | null>(null);
  const [targetStatus, setTargetStatus] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["expenses"] });

  const createClaim = useMutation({
    mutationFn: () =>
      api.createExpenseClaim({
        title,
        items: items.map((item) => ({
          category_id: item.category_id,
          expense_date: item.expense_date,
          amount: item.amount,
          description: item.description || undefined,
        })),
      }),
    onSuccess: () => {
      setTitle("");
      setItems([emptyItem()]);
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create claim"),
  });

  const changeStatus = useMutation({
    mutationFn: () =>
      api.setExpenseClaimStatus(statusClaim?.id as string, {
        status: targetStatus,
        note: note || undefined,
      }),
    onSuccess: () => {
      setStatusClaim(null);
      setTargetStatus("");
      setNote("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to change status"),
  });

  const createCategory = useMutation({
    mutationFn: () => api.createExpenseCategory({ name: categoryName, max_amount_per_item: categoryCap || undefined }),
    onSuccess: () => {
      setCategoryName("");
      setCategoryCap("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create category"),
  });

  const categoryName_ = (id: string) =>
    (categories.data?.data ?? []).find((category) => category.id === id)?.name ?? id.slice(0, 8);

  const allowedTargets = (claim: ExpenseClaimRow): string[] => {
    switch (claim.status) {
      case "draft":
        return ["submitted", "cancelled"];
      case "submitted":
        return [...(canApprove ? ["approved", "rejected"] : []), "cancelled"];
      case "approved":
        return canApprove ? ["reimbursed"] : [];
      default:
        return [];
    }
  };

  const claimColumns: DataTableColumn<ExpenseClaimRow>[] = [
    { id: "title", header: "Claim", isRowHeader: true, cell: (row) => row.title },
    { id: "total", header: "Amount", cell: (row) => `${row.currency} ${Number(row.total_amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}` },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={CLAIM_TONE[row.status]}>{row.status}</StatusBadge> },
    { id: "created", header: "Created", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex gap-1">
          <Button variant="ghost" size="xs" onClick={() => setViewClaimId(row.id)}>View</Button>
          {allowedTargets(row).length > 0 && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setStatusClaim(row);
                setTargetStatus(allowedTargets(row)[0] ?? "");
                setNote("");
                setError(null);
              }}
            >
              Change
            </Button>
          )}
        </div>
      ),
    },
  ];

  const categoryColumns: DataTableColumn<ExpenseCategoryRow>[] = [
    { id: "name", header: "Category", isRowHeader: true, cell: (row) => row.name },
    { id: "cap", header: "Per-item cap", cell: (row) => (row.max_amount_per_item ? Number(row.max_amount_per_item).toLocaleString() : "No cap") },
    { id: "created", header: "Created", cell: (row) => formatDate(row.created_at) },
  ];

  const setItem = (index: number, patch: Partial<DraftItem>) => {
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const addItem = () => setItems((current) => [...current, emptyItem()]);
  const removeItem = (index: number) =>
    setItems((current) => (current.length === 1 ? current : current.filter((_, i) => i !== index)));

  const draftTotal = items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Expenses"
        description="Claims, approvals and reimbursement."
        actions={
          <ModalTrigger>
            <Button variant="primary" size="small" leadingIcon={RiAddLine}>New claim</Button>
            <Modal size="md" aria-label="New expense claim">
              <ModalHeader title="New expense claim" description="Add one or more expense items." />
              <ModalBody className="flex flex-col gap-4 py-2">
                <Input label="Title" value={title} onChange={setTitle} placeholder="Client visit" />
                <div className="flex flex-col gap-3">
                  {items.map((item, index) => (
                    <div key={item.key} className="flex flex-col gap-2 rounded-2xl border border-separator-border p-3">
                      <div className="flex items-center justify-between">
                        <p className="text-caption-1-semibold text-text-tertiary">Item {index + 1}</p>
                        <Button variant="danger" size="xs" iconOnly aria-label="Remove item" leadingIcon={RiDeleteBinLine} onClick={() => removeItem(index)} disabled={items.length === 1} />
                      </div>
                      <Select label="Category" selectedKey={item.category_id || null} onSelectionChange={(key) => setItem(index, { category_id: String(key ?? "") })}>
                        {(categories.data?.data ?? []).map((category) => (
                          <SelectItem key={category.id} id={category.id}>{category.name}</SelectItem>
                        ))}
                      </Select>
                      <div className="grid grid-cols-2 gap-2">
                        <Input label="Date" type="date" value={item.expense_date} onChange={(value) => setItem(index, { expense_date: value })} />
                        <Input label="Amount" value={item.amount} onChange={(value) => setItem(index, { amount: value })} inputMode="decimal" placeholder="1200.50" />
                      </div>
                      <Input label="Description" value={item.description} onChange={(value) => setItem(index, { description: value })} />
                    </div>
                  ))}
                  <Button variant="secondary" size="small" leadingIcon={RiAddLine} onClick={addItem}>Add item</Button>
                </div>
                <p className="text-body-2-medium text-text-secondary">
                  Total: {draftTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </p>
                {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
              </ModalBody>
              <ModalFooter>
                <Button
                  variant="primary"
                  disabled={!title.trim() || items.some((item) => !item.category_id || !item.amount) || createClaim.isPending}
                  onClick={() => createClaim.mutate()}
                >
                  {createClaim.isPending ? "Creating…" : "Create draft claim"}
                </Button>
              </ModalFooter>
            </Modal>
          </ModalTrigger>
        }
      />

      <Tabs aria-label="Expense views">
        <TabList>
          <Tab id="claims">Claims</Tab>
          {canManage && <Tab id="categories">Categories</Tab>}
        </TabList>

        <TabPanel id="claims" className="mt-4">
          <DataTable
            aria-label="Expense claims"
            columns={claimColumns}
            rows={claims.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={claims.isLoading}
            empty={<EmptyState icon={RiMoneyDollarCircleLine} title="No expense claims" body="Create a claim with your expenses to get reimbursed." />}
          />
        </TabPanel>

        {canManage && (
          <TabPanel id="categories" className="mt-4">
            <DataTable
              aria-label="Expense categories"
              columns={categoryColumns}
              rows={categories.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={categories.isLoading}
              empty={<EmptyState icon={RiMoneyDollarCircleLine} title="No categories" body="Categories cap what a single item may cost." />}
              toolbar={
                <div className="flex flex-wrap items-end gap-2">
                  <Input label="Category name" value={categoryName} onChange={setCategoryName} className="w-52" />
                  <Input label="Per-item cap (optional)" value={categoryCap} onChange={setCategoryCap} inputMode="decimal" className="w-44" />
                  <Button variant="primary" size="small" disabled={!categoryName.trim() || createCategory.isPending} onClick={() => createCategory.mutate()}>
                    Add category
                  </Button>
                </div>
              }
            />
          </TabPanel>
        )}
      </Tabs>

      {/* Claim detail */}
      <ModalTrigger isOpen={viewClaimId !== null} onOpenChange={(isOpen) => !isOpen && setViewClaimId(null)}>
        <span className="hidden" aria-hidden />
        <Modal size="sm" aria-label="Expense claim detail">
          <ModalHeader
            title={claimDetail.data?.data.claim.title ?? "Expense claim"}
            description={claimDetail.data ? `${claimDetail.data.data.claim.status} · ${claimDetail.data.data.claim.currency} ${Number(claimDetail.data.data.claim.total_amount).toLocaleString()}` : undefined}
          />
          <ModalBody className="py-2">
            {claimDetail.isLoading ? (
              <p className="text-body-2-regular text-text-secondary">Loading…</p>
            ) : (
              <ul className="divide-y divide-separator-border">
                {(claimDetail.data?.data.items ?? []).map((item) => (
                  <li key={item.id} className="flex items-center gap-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-body-2-medium text-text-primary">{categoryName_(item.category_id)}</span>
                      <span className="block text-caption-1-regular text-text-tertiary">{item.expense_date} · {item.description || "No description"}</span>
                    </span>
                    <span className="text-body-2-medium text-text-primary">{Number(item.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </li>
                ))}
              </ul>
            )}
          </ModalBody>
        </Modal>
      </ModalTrigger>

      {/* Status change */}
      <ModalTrigger isOpen={statusClaim !== null} onOpenChange={(isOpen) => !isOpen && setStatusClaim(null)}>
        <span className="hidden" aria-hidden />
        <Modal size="sm" aria-label="Change claim status">
          <ModalHeader title="Change claim status" description={statusClaim?.title} />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Select label="New status" selectedKey={targetStatus || null} onSelectionChange={(key) => setTargetStatus(String(key ?? ""))}>
              {statusClaim ? allowedTargets(statusClaim).map((status) => (
                <SelectItem key={status} id={status}>{status}</SelectItem>
              )) : null}
            </Select>
            {(targetStatus === "approved" || targetStatus === "rejected") && (
              <Input label="Decision note" value={note} onChange={setNote} />
            )}
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="primary" disabled={!targetStatus || changeStatus.isPending} onClick={() => changeStatus.mutate()}>
              {changeStatus.isPending ? "Saving…" : "Apply"}
            </Button>
          </ModalFooter>
        </Modal>
      </ModalTrigger>
    </div>
  );
}
