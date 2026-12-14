"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiBriefcaseLine, RiCalendarEventLine, RiFileList3Line } from "@remixicon/react";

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
import { formatDateTime } from "@workspace/shared/format";
import type { ApplicationRow, OfferRow, RequisitionRow, StageRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  useApplications,
  useCandidates,
  useCompanies,
  useInterviews,
  useOffers,
  useRecruitmentStages,
  useRequisitions,
} from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";
import { RecruitmentAnalytics } from "@/modules/analytics/components/recruitment-analytics";

const REQUISITION_TONE: Record<RequisitionRow["status"], StatusTone> = {
  draft: "neutral",
  open: "success",
  on_hold: "warning",
  closed: "neutral",
};

const OFFER_TONE: Record<OfferRow["status"], StatusTone> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "success",
  rejected: "danger",
  sent: "info",
  accepted: "success",
  declined: "danger",
};

export function RecruitmentView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.recruitmentManage) || permissions.includes("*");
  const canApprove = permissions.includes(PERMISSIONS.recruitmentApprove) || permissions.includes("*");
  const queryClient = useQueryClient();

  const [tab, setTab] = useState("requisitions");
  const [requisitionFilter, setRequisitionFilter] = useState("all");
  const [stageFilter, setStageFilter] = useState("all");

  const stages = useRecruitmentStages();
  const requisitions = useRequisitions();
  const applications = useApplications({
    requisition_id: requisitionFilter === "all" ? undefined : requisitionFilter,
    stage: stageFilter === "all" ? undefined : stageFilter,
    page: 1,
    per_page: 100,
  });
  const candidates = useCandidates();
  const companies = useCompanies();

  const [title, setTitle] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [openings, setOpenings] = useState("1");
  const [description, setDescription] = useState("");
  const [candFirst, setCandFirst] = useState("");
  const [candLast, setCandLast] = useState("");
  const [candEmail, setCandEmail] = useState("");
  const [applyCandidate, setApplyCandidate] = useState("");
  const [applyRequisition, setApplyRequisition] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["recruitment"] });

  const createRequisition = useMutation({
    mutationFn: () =>
      api.createRequisition({
        company_id: companyId,
        title,
        description: description || undefined,
        openings: Number(openings) || 1,
      }),
    onSuccess: () => {
      setTitle("");
      setDescription("");
      toast.success("Requisition created successfully.");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create requisition"),
  });

  const createCandidate = useMutation({
    mutationFn: () => api.createCandidate({ first_name: candFirst, last_name: candLast, email: candEmail }),
    onSuccess: () => {
      setCandFirst("");
      setCandLast("");
      setCandEmail("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create candidate"),
  });

  const createApplication = useMutation({
    mutationFn: () => api.createApplication({ requisition_id: applyRequisition, candidate_id: applyCandidate }),
    onSuccess: () => {
      setApplyCandidate("");
      toast.success("Application created successfully.");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create application"),
  });

  const candidateName = (id: string) => {
    const candidate = (candidates.data?.data ?? []).find((c) => c.id === id);
    return candidate ? `${candidate.first_name} ${candidate.last_name}` : id.slice(0, 8);
  };
  const requisitionTitle = (id: string) =>
    (requisitions.data?.data ?? []).find((r) => r.id === id)?.title ?? id.slice(0, 8);
  const stageList: StageRow[] = stages.data?.data ?? [];

  const requisitionColumns: DataTableColumn<RequisitionRow>[] = [
    { id: "title", header: "Requisition", isRowHeader: true, cell: (row) => row.title },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={REQUISITION_TONE[row.status]}>{row.status}</StatusBadge>,
    },
    { id: "openings", header: "Openings", cell: (row) => row.openings },
    { id: "created", header: "Created", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            setRequisitionFilter(row.id);
            setStageFilter("all");
            setTab("applications");
          }}
        >
          Pipeline
        </Button>
      ),
    },
  ];

  const applicationColumns: DataTableColumn<ApplicationRow>[] = [
    { id: "candidate", header: "Candidate", isRowHeader: true, cell: (row) => candidateName(row.candidate_id) },
    { id: "requisition", header: "Requisition", cell: (row) => requisitionTitle(row.requisition_id) },
    {
      id: "stage",
      header: "Stage",
      cell: (row) => <StatusBadge tone={row.stage === "hired" ? "success" : row.stage === "rejected" ? "danger" : "info"}>{row.stage}</StatusBadge>,
    },
    { id: "applied", header: "Applied", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => <ApplicationActions application={row} stages={stageList} canApprove={canApprove} onChanged={refresh} />,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Recruitment"
        description="Requisitions, candidate pipeline, interviews and offers."
      />

      <RecruitmentAnalytics />

      {error && (
        <p role="alert" className="rounded-xl border border-border-error-default px-3 py-2 text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}

      <Tabs selectedKey={tab} onSelectionChange={(key) => setTab(String(key))} aria-label="Recruitment views">
        <TabList>
          <Tab id="requisitions">Requisitions</Tab>
          <Tab id="applications">Applications</Tab>
        </TabList>

        <TabPanel id="requisitions" className="mt-4">
          <DataTable
            aria-label="Requisitions"
            columns={requisitionColumns}
            rows={requisitions.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={requisitions.isLoading}
            empty={<EmptyState icon={RiBriefcaseLine} title="No requisitions yet" body="Open a role to start collecting candidates." />}
            toolbar={
              canManage ? (
                <div className="flex flex-wrap gap-2">
                  <ModalTrigger>
                    <Button variant="primary" size="small" leadingIcon={RiAddLine}>New requisition</Button>
                    <Modal size="sm" aria-label="New requisition">
                      <ModalHeader title="New requisition" description="A role you are hiring for." />
                      <ModalBody className="flex flex-col gap-4 py-2">
                        <Input label="Title" value={title} onChange={setTitle} placeholder="Senior Rust Engineer" />
                        <Select label="Company" selectedKey={companyId || null} onSelectionChange={(key) => setCompanyId(String(key ?? ""))}>
                          {(companies.data?.data ?? []).map((company) => (
                            <SelectItem key={company.id} id={company.id}>{company.name}</SelectItem>
                          ))}
                        </Select>
                        <Input label="Openings" value={openings} onChange={setOpenings} inputMode="numeric" />
                        <Textarea label="Description" rows={3} value={description} onChange={setDescription} />
                      </ModalBody>
                      <ModalFooter>
                        <Button variant="primary" disabled={!title.trim() || !companyId || createRequisition.isPending} onClick={() => createRequisition.mutate()}>
                          {createRequisition.isPending ? "Creating…" : "Create requisition"}
                        </Button>
                      </ModalFooter>
                    </Modal>
                  </ModalTrigger>

                  <ModalTrigger>
                    <Button variant="secondary" size="small">Add candidate</Button>
                    <Modal size="sm" aria-label="Add candidate">
                      <ModalHeader title="Add candidate" description="Enter the person once, apply to many roles." />
                      <ModalBody className="flex flex-col gap-4 py-2">
                        <Input label="First name" value={candFirst} onChange={setCandFirst} />
                        <Input label="Last name" value={candLast} onChange={setCandLast} />
                        <Input label="Email" type="email" value={candEmail} onChange={setCandEmail} />
                      </ModalBody>
                      <ModalFooter>
                        <Button variant="primary" disabled={!candFirst.trim() || !candLast.trim() || !candEmail.trim() || createCandidate.isPending} onClick={() => createCandidate.mutate()}>
                          {createCandidate.isPending ? "Saving…" : "Add candidate"}
                        </Button>
                      </ModalFooter>
                    </Modal>
                  </ModalTrigger>

                  <ModalTrigger>
                    <Button variant="secondary" size="small">New application</Button>
                    <Modal size="sm" aria-label="New application">
                      <ModalHeader title="New application" description="Apply a candidate to an open requisition." />
                      <ModalBody className="flex flex-col gap-4 py-2">
                        <Select label="Requisition" selectedKey={applyRequisition || null} onSelectionChange={(key) => setApplyRequisition(String(key ?? ""))}>
                          {(requisitions.data?.data ?? []).filter((r) => r.status === "open").map((r) => (
                            <SelectItem key={r.id} id={r.id}>{r.title}</SelectItem>
                          ))}
                        </Select>
                        <Select label="Candidate" selectedKey={applyCandidate || null} onSelectionChange={(key) => setApplyCandidate(String(key ?? ""))}>
                          {(candidates.data?.data ?? []).map((c) => (
                            <SelectItem key={c.id} id={c.id}>{c.first_name} {c.last_name}</SelectItem>
                          ))}
                        </Select>
                      </ModalBody>
                      <ModalFooter>
                        <Button variant="primary" disabled={!applyRequisition || !applyCandidate || createApplication.isPending} onClick={() => createApplication.mutate()}>
                          {createApplication.isPending ? "Creating…" : "Create application"}
                        </Button>
                      </ModalFooter>
                    </Modal>
                  </ModalTrigger>
                </div>
              ) : undefined
            }
          />
        </TabPanel>

        <TabPanel id="applications" className="mt-4">
          <DataTable
            aria-label="Applications"
            columns={applicationColumns}
            rows={applications.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={applications.isLoading}
            empty={<EmptyState icon={RiFileList3Line} title="No applications" body="Apply a candidate to a requisition to start the pipeline." />}
            toolbar={
              <>
                <Select aria-label="Requisition filter" className="w-56" selectedKey={requisitionFilter} onSelectionChange={(key) => setRequisitionFilter(String(key ?? "all"))}>
                  <SelectItem id="all">All requisitions</SelectItem>
                  {(requisitions.data?.data ?? []).map((r) => (
                    <SelectItem key={r.id} id={r.id}>{r.title}</SelectItem>
                  ))}
                </Select>
                <Select aria-label="Stage filter" className="w-44" selectedKey={stageFilter} onSelectionChange={(key) => setStageFilter(String(key ?? "all"))}>
                  <SelectItem id="all">All stages</SelectItem>
                  {stageList.map((stage) => (
                    <SelectItem key={stage.key} id={stage.key}>{stage.label}</SelectItem>
                  ))}
                </Select>
              </>
            }
            onResetFilters={() => {
              setRequisitionFilter("all");
              setStageFilter("all");
            }}
            filtersActive={requisitionFilter !== "all" || stageFilter !== "all"}
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}

function ApplicationActions({
  application,
  stages,
  canApprove,
  onChanged,
}: {
  application: ApplicationRow;
  stages: StageRow[];
  canApprove: boolean;
  onChanged: () => void;
}) {
  const [stage, setStage] = useState("");
  const [interviewAt, setInterviewAt] = useState("");
  const [interviewMode, setInterviewMode] = useState("video");
  const [feedbackFor, setFeedbackFor] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [rating, setRating] = useState("4");
  const [outcome, setOutcome] = useState("pass");
  const [offerTitle, setOfferTitle] = useState("");
  const [offerSalary, setOfferSalary] = useState("");
  const [error, setError] = useState<string | null>(null);

  const interviews = useInterviews(application.id);
  const offers = useOffers(application.id);

  const move = useMutation({
    mutationFn: () => api.moveApplicationStage(application.id, stage),
    onSuccess: onChanged,
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to move stage"),
  });
  const schedule = useMutation({
    mutationFn: () => api.scheduleInterview(application.id, { scheduled_at: new Date(interviewAt).toISOString(), mode: interviewMode }),
    onSuccess: () => {
      setInterviewAt("");
      setError(null);
      interviews.refetch();
      onChanged();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to schedule"),
  });
  const saveFeedback = useMutation({
    mutationFn: () =>
      api.interviewFeedback(feedbackFor as string, {
        feedback,
        rating: Number(rating),
        outcome,
      }),
    onSuccess: () => {
      setFeedbackFor(null);
      setFeedback("");
      setError(null);
      interviews.refetch();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to save feedback"),
  });
  const createOffer = useMutation({
    mutationFn: () => api.createOffer(application.id, { position_title: offerTitle, salary_amount: offerSalary }),
    onSuccess: () => {
      setOfferTitle("");
      setOfferSalary("");
      setError(null);
      offers.refetch();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create offer"),
  });
  const changeOffer = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.offerStatus(id, status),
    onSuccess: () => {
      setError(null);
      offers.refetch();
      onChanged();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to update offer"),
  });

  const nextOfferActions = (status: OfferRow["status"]): string[] => {
    switch (status) {
      case "draft": return ["pending_approval"];
      case "pending_approval": return canApprove ? ["approved", "rejected"] : [];
      case "approved": return ["sent"];
      case "sent": return ["accepted", "declined"];
      default: return [];
    }
  };

  return (
    <div className="flex flex-wrap gap-1">
      <ModalTrigger>
        <Button variant="ghost" size="xs">Move</Button>
        <Modal size="sm" aria-label="Move stage">
          <ModalHeader title="Move stage" description="Stages only move forward; terminal stages are final." />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Select label="Next stage" selectedKey={stage || null} onSelectionChange={(key) => setStage(String(key ?? ""))}>
              {stages.map((item) => (
                <SelectItem key={item.key} id={item.key}>{item.label}</SelectItem>
              ))}
            </Select>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="primary" disabled={!stage || move.isPending} onClick={() => move.mutate()}>
              {move.isPending ? "Moving…" : "Move stage"}
            </Button>
          </ModalFooter>
        </Modal>
      </ModalTrigger>

      <ModalTrigger>
        <Button variant="ghost" size="xs" leadingIcon={RiCalendarEventLine}>Interview</Button>
        <Modal size="sm" aria-label="Interviews">
          <ModalHeader title="Interviews" description="Schedule and record feedback." />
          <ModalBody className="flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="interview-scheduled-at" className="text-body-2-medium text-text-secondary">Scheduled at</label>
              <input
                id="interview-scheduled-at"
                type="datetime-local"
                className="h-9 rounded-lg border border-border-button-default bg-background-primary-default px-2 text-body-2-medium text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                value={interviewAt}
                onChange={(event) => setInterviewAt(event.target.value)}
              />
            </div>
            <Select label="Mode" selectedKey={interviewMode} onSelectionChange={(key) => setInterviewMode(String(key ?? "video"))}>
              <SelectItem id="video">Video</SelectItem>
              <SelectItem id="phone">Phone</SelectItem>
              <SelectItem id="onsite">On-site</SelectItem>
            </Select>
            <Button variant="secondary" size="small" disabled={!interviewAt || schedule.isPending} onClick={() => schedule.mutate()}>
              {schedule.isPending ? "Scheduling…" : "Schedule interview"}
            </Button>

            <ul className="divide-y divide-separator-border">
              {(interviews.data?.data ?? []).map((interview) => (
                <li key={interview.id} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-body-2-medium text-text-primary">{formatDateTime(interview.scheduled_at)} · {interview.mode}</span>
                    <StatusBadge tone={interview.outcome === "pass" ? "success" : interview.outcome === "fail" ? "danger" : "neutral"}>
                      {interview.outcome}
                    </StatusBadge>
                  </div>
                  {interview.feedback ? (
                    <p className="mt-1 text-caption-1-regular text-text-tertiary">{interview.feedback} · {interview.rating}/5</p>
                  ) : (
                    <Button variant="ghost" size="xs" className="mt-1" onClick={() => setFeedbackFor(interview.id)}>
                      Add feedback
                    </Button>
                  )}
                  {feedbackFor === interview.id && (
                    <div className="mt-2 flex flex-col gap-2">
                      <Textarea label="Feedback" rows={2} value={feedback} onChange={setFeedback} />
                      <div className="flex items-center gap-2">
                        <Input label="Rating" value={rating} onChange={setRating} inputMode="numeric" className="w-24" />
                        <Select label="Outcome" selectedKey={outcome} onSelectionChange={(key) => setOutcome(String(key ?? "pass"))}>
                          <SelectItem id="pass">Pass</SelectItem>
                          <SelectItem id="fail">Fail</SelectItem>
                        </Select>
                      </div>
                      <Button variant="primary" size="small" disabled={!feedback.trim() || saveFeedback.isPending} onClick={() => saveFeedback.mutate()}>
                        Save feedback
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
        </Modal>
      </ModalTrigger>

      <ModalTrigger>
        <Button variant="ghost" size="xs">Offers</Button>
        <Modal size="sm" aria-label="Offers">
          <ModalHeader title="Offers" description="Approval is required before an offer is sent." />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Input label="Position title" value={offerTitle} onChange={setOfferTitle} />
            <Input label="Salary amount" value={offerSalary} onChange={setOfferSalary} inputMode="decimal" placeholder="85000.00" />
            <Button variant="secondary" size="small" disabled={!offerTitle.trim() || !offerSalary || createOffer.isPending} onClick={() => createOffer.mutate()}>
              Create draft offer
            </Button>

            <ul className="divide-y divide-separator-border">
              {(offers.data?.data ?? []).map((offer) => (
                <li key={offer.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 text-body-2-medium text-text-primary">
                    {offer.position_title} · {Number(offer.salary_amount).toLocaleString()} {offer.currency}
                  </span>
                  <StatusBadge tone={OFFER_TONE[offer.status]}>{offer.status}</StatusBadge>
                  {nextOfferActions(offer.status).map((status) => (
                    <Button
                      key={status}
                      variant="ghost"
                      size="xs"
                      disabled={changeOffer.isPending}
                      onClick={() => changeOffer.mutate({ id: offer.id, status })}
                    >
                      {status.replaceAll("_", " ")}
                    </Button>
                  ))}
                </li>
              ))}
            </ul>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
        </Modal>
      </ModalTrigger>
    </div>
  );
}
