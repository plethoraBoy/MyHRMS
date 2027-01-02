"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiBriefcaseLine, RiCalendarEventLine, RiFileList3Line, RiUserAddLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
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

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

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
      toast.success("Candidate added.");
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
  const stageTone = (key: string): StatusTone => {
    const kind = stageList.find((stage) => stage.key === key)?.kind;
    return kind === "hired" ? "success" : kind === "rejected" ? "danger" : "info";
  };

  const requisitionColumns: DataTableColumn<RequisitionRow>[] = [
    { id: "title", header: "Requisition", isRowHeader: true, cell: (row) => row.title },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={REQUISITION_TONE[row.status]}>{sentence(row.status)}</StatusBadge>,
    },
    { id: "openings", header: "Openings", cell: (row) => row.openings },
    { id: "created", header: "Created", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex justify-end">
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
        </div>
      ),
    },
  ];

  const applicationColumns: DataTableColumn<ApplicationRow>[] = [
    {
      id: "candidate",
      header: "Candidate",
      isRowHeader: true,
      cell: (row) => (
        <div className="min-w-0">
          <p className="truncate text-body-2-medium text-text-primary">{candidateName(row.candidate_id)}</p>
          <p className="truncate text-caption-1-regular text-text-tertiary">{requisitionTitle(row.requisition_id)}</p>
        </div>
      ),
    },
    {
      id: "stage",
      header: "Stage",
      cell: (row) => <StatusBadge tone={stageTone(row.stage)}>{sentence(row.stage)}</StatusBadge>,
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
        description="Job postings, applicant tracking (ATS), interview management, and offers."
        actions={
          canManage && (
            <>
              <DrawerTrigger>
                <Button variant="secondary" size="small" leadingIcon={RiUserAddLine}>Add candidate</Button>
                <Drawer placement="end" size="md" aria-label="Add candidate">
                  <DrawerHeader title="Add candidate" description="Enter the person once, apply to many roles." />
                  <DrawerBody className="flex flex-col gap-4 py-2">
                    <Input label="First name" value={candFirst} onChange={setCandFirst} />
                    <Input label="Last name" value={candLast} onChange={setCandLast} />
                    <Input label="Email" type="email" value={candEmail} onChange={setCandEmail} />
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </DrawerBody>
                  <DrawerFooter>
                    <Button variant="primary" disabled={!candFirst.trim() || !candLast.trim() || !candEmail.trim() || createCandidate.isPending} onClick={() => createCandidate.mutate()}>
                      {createCandidate.isPending ? "Saving…" : "Add candidate"}
                    </Button>
                  </DrawerFooter>
                </Drawer>
              </DrawerTrigger>

              <DrawerTrigger>
                <Button variant="primary" size="small" leadingIcon={RiAddLine}>New requisition</Button>
                <Drawer placement="end" size="md" aria-label="New requisition">
                  <DrawerHeader title="New requisition" description="A role you are hiring for." />
                  <DrawerBody className="flex flex-col gap-4 py-2">
                    <Input label="Title" value={title} onChange={setTitle} placeholder="Senior Rust Engineer" />
                    <Select label="Company" selectedKey={companyId || null} onSelectionChange={(key) => setCompanyId(String(key ?? ""))}>
                      {(companies.data?.data ?? []).map((company) => (
                        <SelectItem key={company.id} id={company.id}>{company.name}</SelectItem>
                      ))}
                    </Select>
                    <Input label="Openings" value={openings} onChange={setOpenings} inputMode="numeric" />
                    <Textarea label="Description" rows={3} value={description} onChange={setDescription} />
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </DrawerBody>
                  <DrawerFooter>
                    <Button variant="primary" disabled={!title.trim() || !companyId || createRequisition.isPending} onClick={() => createRequisition.mutate()}>
                      {createRequisition.isPending ? "Creating…" : "Create requisition"}
                    </Button>
                  </DrawerFooter>
                </Drawer>
              </DrawerTrigger>
            </>
          )
        }
      />

      <RecruitmentAnalytics />

      {error && (
        <p role="alert" className="rounded-xl border border-border-error-default bg-background-primary-default px-4 py-3 text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}

      <Tabs selectedKey={tab} onSelectionChange={(key) => setTab(String(key))} aria-label="Recruitment views">
        <TabList>
          <Tab id="requisitions">Job postings</Tab>
          <Tab id="applications">Applicant tracking</Tab>
        </TabList>

        <TabPanel id="requisitions">
          <DataTable
            aria-label="Requisitions"
            columns={requisitionColumns}
            rows={requisitions.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={requisitions.isLoading}
            error={
              requisitions.isError ? (
                <ErrorState
                  message="Unable to load requisitions"
                  retry={<Button variant="secondary" size="small" onClick={() => requisitions.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={<EmptyState icon={RiBriefcaseLine} title="No requisitions yet" body={canManage ? "Open a role to start collecting candidates." : "Open roles appear here once HR creates them."} />}
          />
        </TabPanel>

        <TabPanel id="applications">
          <DataTable
            aria-label="Applications"
            columns={applicationColumns}
            rows={applications.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={applications.isLoading}
            error={
              applications.isError ? (
                <ErrorState
                  message="Unable to load applications"
                  retry={<Button variant="secondary" size="small" onClick={() => applications.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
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
                {canManage && (
                  <>
                    <span className="ms-auto" />
                    <DrawerTrigger>
                      <Button variant="secondary" size="small" leadingIcon={RiAddLine}>New application</Button>
                      <Drawer placement="end" size="md" aria-label="New application">
                        <DrawerHeader title="New application" description="Apply a candidate to an open requisition." />
                        <DrawerBody className="flex flex-col gap-4 py-2">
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
                          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                        </DrawerBody>
                        <DrawerFooter>
                          <Button variant="primary" disabled={!applyRequisition || !applyCandidate || createApplication.isPending} onClick={() => createApplication.mutate()}>
                            {createApplication.isPending ? "Creating…" : "Create application"}
                          </Button>
                        </DrawerFooter>
                      </Drawer>
                    </DrawerTrigger>
                  </>
                )}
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

  const interviewRows = interviews.data?.data ?? [];
  const offerRows = offers.data?.data ?? [];

  return (
    <div className="flex flex-wrap justify-end gap-1">
      <DrawerTrigger>
        <Button variant="ghost" size="xs">Move</Button>
        <Drawer placement="end" size="md" aria-label="Move stage">
          <DrawerHeader title="Move stage" description="Stages only move forward; terminal stages are final." />
          <DrawerBody className="flex flex-col gap-4 py-2">
            <Select label="Next stage" selectedKey={stage || null} onSelectionChange={(key) => setStage(String(key ?? ""))}>
              {stages.map((item) => (
                <SelectItem key={item.key} id={item.key}>{item.label}</SelectItem>
              ))}
            </Select>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </DrawerBody>
          <DrawerFooter>
            <Button variant="primary" disabled={!stage || move.isPending} onClick={() => move.mutate()}>
              {move.isPending ? "Moving…" : "Move stage"}
            </Button>
          </DrawerFooter>
        </Drawer>
      </DrawerTrigger>

      <DrawerTrigger>
        <Button variant="ghost" size="xs" leadingIcon={RiCalendarEventLine}>Interview</Button>
        <Drawer placement="end" size="md" aria-label="Interviews">
          <DrawerHeader title="Interviews" description="Schedule and record feedback." />
          <DrawerBody className="flex flex-col gap-4 py-2">
            <Input type="datetime-local" label="Scheduled at" value={interviewAt} onChange={setInterviewAt} />
            <Select label="Mode" selectedKey={interviewMode} onSelectionChange={(key) => setInterviewMode(String(key ?? "video"))}>
              <SelectItem id="video">Video</SelectItem>
              <SelectItem id="phone">Phone</SelectItem>
              <SelectItem id="onsite">On-site</SelectItem>
            </Select>
            <div>
              <Button variant="secondary" size="small" disabled={!interviewAt || schedule.isPending} onClick={() => schedule.mutate()}>
                {schedule.isPending ? "Scheduling…" : "Schedule interview"}
              </Button>
            </div>

            {interviewRows.length === 0 ? (
              <p className="text-body-2-regular text-text-tertiary">No interviews scheduled yet.</p>
            ) : (
              <ul className="divide-y divide-separator-border">
                {interviewRows.map((interview) => (
                  <li key={interview.id} className="py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body-2-medium text-text-primary">{formatDateTime(interview.scheduled_at)} Â· {sentence(interview.mode)}</span>
                      <StatusBadge tone={interview.outcome === "pass" ? "success" : interview.outcome === "fail" ? "danger" : "neutral"}>
                        {sentence(interview.outcome)}
                      </StatusBadge>
                    </div>
                    {interview.feedback ? (
                      <p className="mt-1 text-caption-1-regular text-text-tertiary">{interview.feedback} Â· {interview.rating}/5</p>
                    ) : (
                      <Button variant="ghost" size="xs" className="mt-1" onClick={() => setFeedbackFor(interview.id)}>
                        Add feedback
                      </Button>
                    )}
                    {feedbackFor === interview.id && (
                      <div className="mt-2 flex flex-col gap-2">
                        <Textarea label="Feedback" rows={2} value={feedback} onChange={setFeedback} />
                        <div className="flex items-end gap-2">
                          <Input label="Rating" value={rating} onChange={setRating} inputMode="numeric" className="w-24" />
                          <Select label="Outcome" selectedKey={outcome} onSelectionChange={(key) => setOutcome(String(key ?? "pass"))}>
                            <SelectItem id="pass">Pass</SelectItem>
                            <SelectItem id="fail">Fail</SelectItem>
                          </Select>
                        </div>
                        <div>
                          <Button variant="primary" size="small" disabled={!feedback.trim() || saveFeedback.isPending} onClick={() => saveFeedback.mutate()}>
                            {saveFeedback.isPending ? "Saving…" : "Save feedback"}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </DrawerBody>
        </Drawer>
      </DrawerTrigger>

      <DrawerTrigger>
        <Button variant="ghost" size="xs">Offers</Button>
        <Drawer placement="end" size="md" aria-label="Offers">
          <DrawerHeader title="Offers" description="Approval is required before an offer is sent." />
          <DrawerBody className="flex flex-col gap-4 py-2">
            <Input label="Position title" value={offerTitle} onChange={setOfferTitle} />
            <Input label="Salary amount" value={offerSalary} onChange={setOfferSalary} inputMode="decimal" placeholder="85000.00" />
            <div>
              <Button variant="secondary" size="small" disabled={!offerTitle.trim() || !offerSalary || createOffer.isPending} onClick={() => createOffer.mutate()}>
                {createOffer.isPending ? "Creating…" : "Create draft offer"}
              </Button>
            </div>

            {offerRows.length === 0 ? (
              <p className="text-body-2-regular text-text-tertiary">No offers yet for this application.</p>
            ) : (
              <ul className="divide-y divide-separator-border">
                {offerRows.map((offer) => (
                  <li key={offer.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 text-body-2-medium text-text-primary">
                      {offer.position_title} Â· {Number(offer.salary_amount).toLocaleString()} {offer.currency}
                    </span>
                    <StatusBadge tone={OFFER_TONE[offer.status]}>{sentence(offer.status)}</StatusBadge>
                    {nextOfferActions(offer.status).map((status) => (
                      <Button
                        key={status}
                        variant="ghost"
                        size="xs"
                        disabled={changeOffer.isPending}
                        onClick={() => changeOffer.mutate({ id: offer.id, status })}
                      >
                        {sentence(status)}
                      </Button>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </DrawerBody>
        </Drawer>
      </DrawerTrigger>
    </div>
  );
}

