"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiFlagLine, RiUserStarLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDate, formatDateTime } from "@workspace/shared/format";
import type { GoalRow, PerformanceCycleRow, ReviewRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  useCompetencies,
  useGoals,
  usePerformanceCycles,
  usePerformanceMe,
  useReviewFeedback,
  useReviews,
} from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";
import { PerformanceAnalytics } from "@/modules/analytics/components/performance-analytics";

const CYCLE_TONE: Record<PerformanceCycleRow["status"], StatusTone> = {
  draft: "neutral",
  active: "info",
  review: "warning",
  calibration: "warning",
  closed: "neutral",
};

const REVIEW_TONE: Record<ReviewRow["status"], StatusTone> = {
  pending: "warning",
  self_submitted: "info",
  completed: "success",
};

function cycleName(cycles: PerformanceCycleRow[] | undefined, id: string): string {
  return cycles?.find((cycle) => cycle.id === id)?.name ?? id.slice(0, 8);
}

export function PerformanceView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.performanceManage) || permissions.includes("*");
  const canReview = permissions.includes(PERMISSIONS.performanceReview) || permissions.includes("*");
  const queryClient = useQueryClient();

  const me = usePerformanceMe();
  const cycles = usePerformanceCycles();
  const goals = useGoals({ page: 1, per_page: 100 });
  const reviews = useReviews({ page: 1, per_page: 100 });
  const competencies = useCompetencies();

  const [goalTitle, setGoalTitle] = useState("");
  const [goalWeight, setGoalWeight] = useState("");
  const [goalCycle, setGoalCycle] = useState("");
  const [progressGoal, setProgressGoal] = useState<GoalRow | null>(null);
  const [progress, setProgress] = useState("");
  const [goalStatus, setGoalStatus] = useState("active");
  const [openReview, setOpenReview] = useState<ReviewRow | null>(null);
  const [cycleNameInput, setCycleNameInput] = useState("");
  const [cycleStart, setCycleStart] = useState(new Date().toISOString().slice(0, 10));
  const [cycleEnd, setCycleEnd] = useState(`${new Date().getFullYear()}-12-31`);
  const [competencyName, setCompetencyName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["performance"] });

  const createGoal = useMutation({
    mutationFn: () =>
      api.createGoal({
        title: goalTitle,
        weight: goalWeight || undefined,
        cycle_id: goalCycle || undefined,
      }),
    onSuccess: () => {
      setGoalTitle("");
      setGoalWeight("");
      toast.success("Goal created successfully.");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create goal"),
  });

  const updateGoal = useMutation({
    mutationFn: () => api.updateGoal(progressGoal?.id as string, { progress, status: goalStatus }),
    onSuccess: () => {
      setProgressGoal(null);
      setProgress("");
      toast.success("Goal updated successfully.");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to update goal"),
  });

  const createCycle = useMutation({
    mutationFn: () => api.createPerformanceCycle({ name: cycleNameInput, period_start: cycleStart, period_end: cycleEnd }),
    onSuccess: () => {
      setCycleNameInput("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create cycle"),
  });

  const createCompetency = useMutation({
    mutationFn: () => api.createCompetency({ name: competencyName }),
    onSuccess: () => {
      setCompetencyName("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create competency"),
  });

  const myEmployeeId = me.data?.data.employee_id;
  const goalColumns: DataTableColumn<GoalRow>[] = [
    { id: "title", header: "Goal", isRowHeader: true, cell: (row) => row.title },
    { id: "cycle", header: "Cycle", cell: (row) => (row.cycle_id ? cycleName(cycles.data?.data, row.cycle_id) : "Ongoing") },
    { id: "weight", header: "Weight", cell: (row) => `${Number(row.weight)}%` },
    {
      id: "progress",
      header: "Progress",
      cell: (row) => (
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-background-secondary-default">
            <div className="h-full rounded-full bg-accent-500" style={{ width: `${Number(row.progress)}%` }} />
          </div>
          <span className="text-caption-1-regular text-text-tertiary">{Number(row.progress)}%</span>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={row.status === "achieved" ? "success" : row.status === "missed" ? "danger" : "info"}>{row.status}</StatusBadge>,
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            setProgressGoal(row);
            setProgress(row.progress);
            setGoalStatus(row.status);
          }}
        >
          Update
        </Button>
      ),
    },
  ];

  const reviewColumns: DataTableColumn<ReviewRow>[] = [
    {
      id: "who",
      header: "Employee",
      isRowHeader: true,
      cell: (row) => (row.employee_id === myEmployeeId ? "You" : row.employee_id.slice(0, 8)),
    },
    { id: "cycle", header: "Cycle", cell: (row) => cycleName(cycles.data?.data, row.cycle_id) },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={REVIEW_TONE[row.status]}>{row.status.replaceAll("_", " ")}</StatusBadge> },
    { id: "rating", header: "Rating", cell: (row) => (row.rating ? `${row.rating} / 5` : "—") },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button variant="ghost" size="xs" onClick={() => setOpenReview(row)}>
          Open
        </Button>
      ),
    },
  ];

  const cycleColumns: DataTableColumn<PerformanceCycleRow>[] = [
    { id: "name", header: "Cycle", isRowHeader: true, cell: (row) => row.name },
    { id: "dates", header: "Period", cell: (row) => `${formatDate(row.period_start)} – ${formatDate(row.period_end)}` },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={CYCLE_TONE[row.status]}>{row.status}</StatusBadge> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Performance" description="Goals, review cycles and assessments." />

      <PerformanceAnalytics />

      {error && (
        <p role="alert" className="rounded-xl border border-border-error-default px-3 py-2 text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}

      <Tabs aria-label="Performance views">
        <TabList>
          <Tab id="goals">Goals</Tab>
          <Tab id="reviews">Reviews</Tab>
          {canManage && <Tab id="cycles">Cycles</Tab>}
        </TabList>

        <TabPanel id="goals" className="mt-4">
          <DataTable
            aria-label="Goals"
            columns={goalColumns}
            rows={goals.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={goals.isLoading}
            empty={<EmptyState icon={RiFlagLine} title="No goals yet" body="Create a goal to track your objectives and progress." />}
            toolbar={
              <div className="flex flex-wrap items-end gap-2">
                <Input label="Goal" value={goalTitle} onChange={setGoalTitle} placeholder="Ship the payroll module" className="w-64" />
                <Input label="Weight %" value={goalWeight} onChange={setGoalWeight} inputMode="decimal" className="w-28" />
                <Select label="Cycle" className="w-48" selectedKey={goalCycle || null} onSelectionChange={(key) => setGoalCycle(String(key ?? ""))}>
                  {(cycles.data?.data ?? []).map((cycle) => (
                    <SelectItem key={cycle.id} id={cycle.id}>{cycle.name}</SelectItem>
                  ))}
                </Select>
                <Button variant="primary" size="small" leadingIcon={RiAddLine} disabled={!goalTitle.trim() || createGoal.isPending} onClick={() => createGoal.mutate()}>
                  Add goal
                </Button>
              </div>
            }
          />
        </TabPanel>

        <TabPanel id="reviews" className="mt-4">
          <DataTable
            aria-label="Reviews"
            columns={reviewColumns}
            rows={reviews.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={reviews.isLoading}
            empty={<EmptyState icon={RiUserStarLine} title="No reviews" body="HR starts reviews for each cycle." />}
          />
        </TabPanel>

        {canManage && (
          <TabPanel id="cycles" className="mt-4">
            <div className="flex flex-col gap-6">
              <DataTable
                aria-label="Performance cycles"
                columns={cycleColumns}
                rows={cycles.data?.data ?? []}
                rowId={(row) => row.id}
                isLoading={cycles.isLoading}
                empty={<EmptyState icon={RiUserStarLine} title="No cycles" body="Create a review cycle to start assessments." />}
                toolbar={
                  <div className="flex flex-wrap items-end gap-2">
                    <Input label="Cycle name" value={cycleNameInput} onChange={setCycleNameInput} className="w-52" />
                    <Input label="Start" type="date" value={cycleStart} onChange={setCycleStart} className="w-40" />
                    <Input label="End" type="date" value={cycleEnd} onChange={setCycleEnd} className="w-40" />
                    <Button variant="primary" size="small" disabled={!cycleNameInput.trim() || createCycle.isPending} onClick={() => createCycle.mutate()}>
                      Create cycle
                    </Button>
                  </div>
                }
              />

              <div className="rounded-3xl border border-border-button-default bg-background-primary-default p-5 shadow-card">
                <h2 className="text-title-3-semibold text-text-primary">Competencies</h2>
                <p className="mt-0.5 text-body-2-regular text-text-secondary">
                  Rated by reviewers during assessments.
                </p>
                <div className="mt-4 flex flex-wrap items-end gap-2">
                  <Input label="Competency" value={competencyName} onChange={setCompetencyName} className="w-64" />
                  <Button variant="secondary" size="small" disabled={!competencyName.trim() || createCompetency.isPending} onClick={() => createCompetency.mutate()}>
                    Add competency
                  </Button>
                </div>
                <ul className="mt-4 flex flex-wrap gap-2">
                  {(competencies.data?.data ?? []).map((competency) => (
                    <li key={competency.id} className="rounded-full border border-separator-border px-3 py-1 text-body-2-regular text-text-secondary">
                      {competency.name}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </TabPanel>
        )}
      </Tabs>

      {/* Update goal */}
      <ModalTrigger isOpen={progressGoal !== null} onOpenChange={(isOpen) => !isOpen && setProgressGoal(null)}>
        <span className="hidden" aria-hidden />
        <Modal size="sm" aria-label="Update goal">
          <ModalHeader title="Update goal" description={progressGoal?.title} />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Input label="Progress %" value={progress} onChange={setProgress} inputMode="decimal" />
            <Select label="Status" selectedKey={goalStatus} onSelectionChange={(key) => setGoalStatus(String(key ?? "active"))}>
              <SelectItem id="active">Active</SelectItem>
              <SelectItem id="achieved">Achieved</SelectItem>
              <SelectItem id="missed">Missed</SelectItem>
            </Select>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="primary" disabled={updateGoal.isPending} onClick={() => updateGoal.mutate()}>
              {updateGoal.isPending ? "Saving…" : "Save progress"}
            </Button>
          </ModalFooter>
        </Modal>
      </ModalTrigger>

      {/* Review detail */}
      <ModalTrigger isOpen={openReview !== null} onOpenChange={(isOpen) => !isOpen && setOpenReview(null)}>
        <span className="hidden" aria-hidden />
        <Modal size="md" aria-label="Review detail">
          <ModalHeader
            title="Review"
            description={openReview ? cycleName(cycles.data?.data, openReview.cycle_id) : undefined}
          />
          <ModalBody className="py-2">
            {openReview && (
              <ReviewDetail
                review={openReview}
                isMine={openReview.employee_id === myEmployeeId}
                canReview={canReview}
                onChanged={refresh}
              />
            )}
          </ModalBody>
        </Modal>
      </ModalTrigger>
    </div>
  );
}

function ReviewDetail({
  review,
  isMine,
  canReview,
  onChanged,
}: {
  review: ReviewRow;
  isMine: boolean;
  canReview: boolean;
  onChanged: () => void;
}) {
  const [selfText, setSelfText] = useState("");
  const [managerText, setManagerText] = useState("");
  const [rating, setRating] = useState("");
  const [comment, setComment] = useState("");
  const [competencyId, setCompetencyId] = useState("");
  const [competencyRating, setCompetencyRating] = useState("4");
  const [error, setError] = useState<string | null>(null);

  const feedback = useReviewFeedback(review.id);
  const competencies = useCompetencies();

  const refresh = () => {
    feedback.refetch();
    onChanged();
  };

  const submitSelf = useMutation({
    mutationFn: () => api.submitSelfAssessment(review.id, selfText),
    onSuccess: () => {
      setSelfText("");
      toast.success("Self-assessment submitted successfully.");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to submit"),
  });

  const submitManager = useMutation({
    mutationFn: () => api.submitManagerAssessment(review.id, { manager_assessment: managerText, rating }),
    onSuccess: () => {
      setManagerText("");
      setRating("");
      toast.success("Review completed successfully.");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to submit"),
  });

  const addFeedback = useMutation({
    mutationFn: () => api.addReviewFeedback(review.id, { comment }),
    onSuccess: () => {
      setComment("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to add feedback"),
  });

  const rateCompetency = useMutation({
    mutationFn: () => api.rateCompetency(review.id, { competency_id: competencyId, rating: competencyRating }),
    onSuccess: () => {
      setError(null);
      onChanged();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to rate"),
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-2">
        <StatusBadge tone={REVIEW_TONE[review.status]}>{review.status.replaceAll("_", " ")}</StatusBadge>
        {review.rating && <span className="text-body-2-medium text-text-secondary">Rating {review.rating} / 5</span>}
      </div>

      {isMine && review.status === "pending" && (
        <div className="flex flex-col gap-2 rounded-2xl border border-separator-border p-4">
          <p className="text-body-2-semibold text-text-primary">Your self-assessment</p>
          <Textarea label="Self-assessment" rows={3} value={selfText} onChange={setSelfText} />
          <Button variant="primary" size="small" disabled={!selfText.trim() || submitSelf.isPending} onClick={() => submitSelf.mutate()}>
            {submitSelf.isPending ? "Submitting…" : "Submit self-assessment"}
          </Button>
        </div>
      )}
      {review.self_assessment && (
        <div>
          <p className="text-caption-1-semibold text-text-tertiary">Self-assessment</p>
          <p className="mt-1 text-body-2-regular text-text-secondary">{review.self_assessment}</p>
        </div>
      )}
      {review.manager_assessment && (
        <div>
          <p className="text-caption-1-semibold text-text-tertiary">Manager assessment</p>
          <p className="mt-1 text-body-2-regular text-text-secondary">{review.manager_assessment}</p>
        </div>
      )}

      {!isMine && canReview && review.status !== "completed" && (
        <div className="flex flex-col gap-2 rounded-2xl border border-separator-border p-4">
          <p className="text-body-2-semibold text-text-primary">Manager assessment</p>
          <Textarea label="Assessment" rows={3} value={managerText} onChange={setManagerText} />
          <Input label="Rating (1.0–5.0)" value={rating} onChange={setRating} inputMode="decimal" className="w-32" />
          <Button variant="primary" size="small" disabled={!managerText.trim() || !rating || submitManager.isPending} onClick={() => submitManager.mutate()}>
            {submitManager.isPending ? "Saving…" : "Complete review"}
          </Button>
        </div>
      )}

      {!isMine && canReview && (
        <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-separator-border p-4">
          <Select label="Competency" className="w-52" selectedKey={competencyId || null} onSelectionChange={(key) => setCompetencyId(String(key ?? ""))}>
            {(competencies.data?.data ?? []).map((competency) => (
              <SelectItem key={competency.id} id={competency.id}>{competency.name}</SelectItem>
            ))}
          </Select>
          <Input label="Rating" value={competencyRating} onChange={setCompetencyRating} inputMode="decimal" className="w-24" />
          <Button variant="secondary" size="small" disabled={!competencyId || rateCompetency.isPending} onClick={() => rateCompetency.mutate()}>
            Rate
          </Button>
        </div>
      )}

      <div>
        <p className="text-caption-1-semibold text-text-tertiary">Feedback</p>
        <ul className="mt-1 divide-y divide-separator-border">
          {(feedback.data?.data ?? []).map((entry) => (
            <li key={entry.id} className="py-2">
              <p className="text-body-2-regular text-text-primary">{entry.comment}</p>
              <p className="text-caption-1-regular text-text-tertiary">
                {entry.kind} · {formatDateTime(entry.created_at)}
              </p>
            </li>
          ))}
          {(feedback.data?.data ?? []).length === 0 && (
            <li className="py-2 text-body-2-regular text-text-tertiary">No feedback yet.</li>
          )}
        </ul>
        <div className="mt-2 flex items-end gap-2">
          <Input label="Add feedback" value={comment} onChange={setComment} className="flex-1" />
          <Button variant="secondary" size="small" disabled={!comment.trim() || addFeedback.isPending} onClick={() => addFeedback.mutate()}>
            Post
          </Button>
        </div>
      </div>

      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
    </div>
  );
}
