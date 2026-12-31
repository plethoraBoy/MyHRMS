"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiFlagLine, RiUserStarLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { ProgressTrack } from "@workspace/ui/components/base/progress/progress";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDate, formatDateTime } from "@workspace/shared/format";
import type { GoalRow, PerformanceCycleRow, ReviewRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  useCompetencies,
  useEmployees,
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

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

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
  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeMap = new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`]));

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
      toast.success("Cycle created.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create cycle"),
  });

  const createCompetency = useMutation({
    mutationFn: () => api.createCompetency({ name: competencyName }),
    onSuccess: () => {
      setCompetencyName("");
      setError(null);
      toast.success("Competency added.");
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
        <div className="flex w-32 items-center gap-2">
          <ProgressTrack percentage={Number(row.progress)} size="sm" />
          <span className="w-9 shrink-0 text-end text-caption-1-regular text-text-tertiary tabular-nums">{Number(row.progress)}%</span>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={row.status === "achieved" ? "success" : row.status === "missed" ? "danger" : "info"}>
          {sentence(row.status)}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex justify-end">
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
        </div>
      ),
    },
  ];

  const reviewColumns: DataTableColumn<ReviewRow>[] = [
    {
      id: "who",
      header: "Employee",
      isRowHeader: true,
      cell: (row) => (row.employee_id === myEmployeeId ? "You" : employeeMap.get(row.employee_id) ?? row.employee_id.slice(0, 8)),
    },
    { id: "cycle", header: "Cycle", cell: (row) => cycleName(cycles.data?.data, row.cycle_id) },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={REVIEW_TONE[row.status]}>{sentence(row.status)}</StatusBadge> },
    { id: "rating", header: "Rating", cell: (row) => (row.rating ? `${row.rating} / 5` : "—") },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex justify-end">
          <Button variant="ghost" size="xs" onClick={() => setOpenReview(row)}>
            Open
          </Button>
        </div>
      ),
    },
  ];

  const cycleColumns: DataTableColumn<PerformanceCycleRow>[] = [
    { id: "name", header: "Cycle", isRowHeader: true, cell: (row) => row.name },
    { id: "dates", header: "Period", cell: (row) => `${formatDate(row.period_start)} – ${formatDate(row.period_end)}` },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={CYCLE_TONE[row.status]}>{sentence(row.status)}</StatusBadge> },
  ];

  const competencyList = competencies.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Performance"
        description="Goals, review cycles and assessments."
        actions={
          <DrawerTrigger>
            <Button variant="primary" size="small" leadingIcon={RiAddLine}>Add goal</Button>
            <Drawer placement="end" size="md" aria-label="Add goal">
              <DrawerHeader title="Add goal" description="Track an objective with a weight and a cycle." />
              <DrawerBody className="flex flex-col gap-4 py-2">
                <Input label="Goal" value={goalTitle} onChange={setGoalTitle} placeholder="Ship the payroll module" />
                <Input label="Weight %" value={goalWeight} onChange={setGoalWeight} inputMode="decimal" />
                <Select label="Cycle (optional)" selectedKey={goalCycle || "none"} onSelectionChange={(key) => setGoalCycle(String(key) === "none" ? "" : String(key))}>
                  <SelectItem id="none">Ongoing</SelectItem>
                  {(cycles.data?.data ?? []).map((cycle) => (
                    <SelectItem key={cycle.id} id={cycle.id}>{cycle.name}</SelectItem>
                  ))}
                </Select>
                {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
              </DrawerBody>
              <DrawerFooter>
                <Button variant="primary" disabled={!goalTitle.trim() || createGoal.isPending} onClick={() => createGoal.mutate()}>
                  {createGoal.isPending ? "Creating…" : "Create goal"}
                </Button>
              </DrawerFooter>
            </Drawer>
          </DrawerTrigger>
        }
      />

      <PerformanceAnalytics />

      {error && (
        <p role="alert" className="rounded-xl border border-border-error-default bg-background-primary-default px-4 py-3 text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}

      <Tabs aria-label="Performance views">
        <TabList>
          <Tab id="goals">Goals</Tab>
          <Tab id="reviews">Reviews</Tab>
          {canManage && <Tab id="cycles">Cycles</Tab>}
        </TabList>

        <TabPanel id="goals">
          <DataTable
            aria-label="Goals"
            columns={goalColumns}
            rows={goals.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={goals.isLoading}
            error={
              goals.isError ? (
                <ErrorState
                  message="Unable to load goals"
                  retry={<Button variant="secondary" size="small" onClick={() => goals.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={<EmptyState icon={RiFlagLine} title="No goals yet" body="Add a goal to track your objectives and progress." />}
          />
        </TabPanel>

        <TabPanel id="reviews">
          <DataTable
            aria-label="Reviews"
            columns={reviewColumns}
            rows={reviews.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={reviews.isLoading}
            error={
              reviews.isError ? (
                <ErrorState
                  message="Unable to load reviews"
                  retry={<Button variant="secondary" size="small" onClick={() => reviews.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={<EmptyState icon={RiUserStarLine} title="No reviews" body="HR starts reviews for each cycle." />}
          />
        </TabPanel>

        {canManage && (
          <TabPanel id="cycles">
            <div className="flex flex-col gap-6">
              <DataTable
                aria-label="Performance cycles"
                columns={cycleColumns}
                rows={cycles.data?.data ?? []}
                rowId={(row) => row.id}
                isLoading={cycles.isLoading}
                error={
                  cycles.isError ? (
                    <ErrorState
                      message="Unable to load cycles"
                      retry={<Button variant="secondary" size="small" onClick={() => cycles.refetch()}>Try again</Button>}
                    />
                  ) : undefined
                }
                empty={<EmptyState icon={RiUserStarLine} title="No cycles" body="Create a review cycle to start assessments." />}
                toolbar={
                  <div className="flex flex-wrap items-end gap-2">
                    <Input label="Cycle name" value={cycleNameInput} onChange={setCycleNameInput} className="w-52" />
                    <Input label="Start" type="date" value={cycleStart} onChange={setCycleStart} className="w-40" />
                    <Input label="End" type="date" value={cycleEnd} onChange={setCycleEnd} className="w-40" />
                    <Button variant="primary" size="small" disabled={!cycleNameInput.trim() || createCycle.isPending} onClick={() => createCycle.mutate()}>
                      {createCycle.isPending ? "Creating…" : "Create cycle"}
                    </Button>
                  </div>
                }
              />

              <SectionCard title="Competencies" description="Rated by reviewers during assessments.">
                <div className="flex flex-col gap-4 p-5 pt-4">
                  <div className="flex flex-wrap items-end gap-2">
                    <Input label="Competency" value={competencyName} onChange={setCompetencyName} className="w-64" />
                    <Button variant="secondary" size="small" disabled={!competencyName.trim() || createCompetency.isPending} onClick={() => createCompetency.mutate()}>
                      {createCompetency.isPending ? "Adding…" : "Add competency"}
                    </Button>
                  </div>
                  {competencyList.length === 0 ? (
                    <p className="text-body-2-regular text-text-secondary">No competencies yet. Add one to rate it during reviews.</p>
                  ) : (
                    <ul className="flex flex-wrap gap-2">
                      {competencyList.map((competency) => (
                        <li key={competency.id}>
                          <Chip variant="caption" color="soft">{competency.name}</Chip>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </SectionCard>
            </div>
          </TabPanel>
        )}
      </Tabs>

      {/* Update goal */}
      <DrawerTrigger isOpen={progressGoal !== null} onOpenChange={(isOpen) => !isOpen && setProgressGoal(null)}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="md" aria-label="Update goal">
          <DrawerHeader title="Update goal" description={progressGoal?.title} />
          <DrawerBody className="flex flex-col gap-4 py-2">
            <Input label="Progress %" value={progress} onChange={setProgress} inputMode="decimal" />
            <Select label="Status" selectedKey={goalStatus} onSelectionChange={(key) => setGoalStatus(String(key ?? "active"))}>
              <SelectItem id="active">Active</SelectItem>
              <SelectItem id="achieved">Achieved</SelectItem>
              <SelectItem id="missed">Missed</SelectItem>
            </Select>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </DrawerBody>
          <DrawerFooter>
            <Button variant="primary" disabled={updateGoal.isPending} onClick={() => updateGoal.mutate()}>
              {updateGoal.isPending ? "Saving…" : "Save progress"}
            </Button>
          </DrawerFooter>
        </Drawer>
      </DrawerTrigger>

      {/* Review detail */}
      <DrawerTrigger isOpen={openReview !== null} onOpenChange={(isOpen) => !isOpen && setOpenReview(null)}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="lg" aria-label="Review detail">
          <DrawerHeader
            title="Review"
            description={openReview ? cycleName(cycles.data?.data, openReview.cycle_id) : undefined}
          />
          <DrawerBody className="py-2">
            {openReview && (
              <ReviewDetail
                review={openReview}
                isMine={openReview.employee_id === myEmployeeId}
                canReview={canReview}
                onChanged={refresh}
              />
            )}
          </DrawerBody>
        </Drawer>
      </DrawerTrigger>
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
      toast.success("Competency rated.");
      onChanged();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to rate"),
  });

  const feedbackRows = feedback.data?.data ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-2">
        <StatusBadge tone={REVIEW_TONE[review.status]}>{sentence(review.status)}</StatusBadge>
        {review.rating && <span className="text-body-2-medium text-text-secondary">Rating {review.rating} / 5</span>}
      </div>

      {isMine && review.status === "pending" && (
        <div className="flex flex-col gap-3 rounded-2xl border border-separator-border p-4">
          <p className="text-body-2-semibold text-text-primary">Your self-assessment</p>
          <Textarea label="Self-assessment" rows={3} value={selfText} onChange={setSelfText} />
          <div>
            <Button variant="primary" size="small" disabled={!selfText.trim() || submitSelf.isPending} onClick={() => submitSelf.mutate()}>
              {submitSelf.isPending ? "Submitting…" : "Submit self-assessment"}
            </Button>
          </div>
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
        <div className="flex flex-col gap-3 rounded-2xl border border-separator-border p-4">
          <p className="text-body-2-semibold text-text-primary">Manager assessment</p>
          <Textarea label="Assessment" rows={3} value={managerText} onChange={setManagerText} />
          <Input label="Rating (1.0–5.0)" value={rating} onChange={setRating} inputMode="decimal" className="w-32" />
          <div>
            <Button variant="primary" size="small" disabled={!managerText.trim() || !rating || submitManager.isPending} onClick={() => submitManager.mutate()}>
              {submitManager.isPending ? "Saving…" : "Complete review"}
            </Button>
          </div>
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
          {feedbackRows.map((entry) => (
            <li key={entry.id} className="py-2">
              <p className="text-body-2-regular text-text-primary">{entry.comment}</p>
              <p className="text-caption-1-regular text-text-tertiary">
                {entry.kind} · {formatDateTime(entry.created_at)}
              </p>
            </li>
          ))}
          {feedbackRows.length === 0 && (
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
