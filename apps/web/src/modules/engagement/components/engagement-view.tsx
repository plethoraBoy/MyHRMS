"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiUserHeartLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import type { EmployeeSkillRow, EngagementSurveyRow, RecognitionRow, SuccessionPlanRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useEmployees, useEngagementSurveys, useRecognitions, useSuccessionPlans } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

/** "ready_now" -> "Ready now". */
function humanize(value: string): string {
  const text = value.replaceAll("_", " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function queryError(title: string, retry: () => void) {
  return (
    <ErrorState
      title={title}
      retry={
        <Button variant="secondary" size="small" onClick={retry}>
          Try again
        </Button>
      }
    />
  );
}

export function EngagementView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.engagementManage) || permissions.includes("*");
  const canPerfManage = permissions.includes(PERMISSIONS.performanceManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeName = useMemo(
    () => new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`])),
    [employees.data],
  );
  const recognitions = useRecognitions({ page: 1, per_page: 100 });
  const surveys = useEngagementSurveys();
  const succession = useSuccessionPlans();

  const [error, setError] = useState<string | null>(null);
  const [receiverId, setReceiverId] = useState("");
  const [category, setCategory] = useState("peer");
  const [message, setMessage] = useState("");
  const [points, setPoints] = useState("10");
  const [surveyTitle, setSurveyTitle] = useState("");
  const [respondTarget, setRespondTarget] = useState<EngagementSurveyRow | null>(null);
  const [score, setScore] = useState("5");
  const [comment, setComment] = useState("");
  const [resultsFor, setResultsFor] = useState<string | null>(null);
  const [skillEmployeeId, setSkillEmployeeId] = useState("");
  const [skill, setSkill] = useState("");
  const [proficiency, setProficiency] = useState("3");
  const [positionTitle, setPositionTitle] = useState("");
  const [candidateId, setCandidateId] = useState("");
  const [readiness, setReadiness] = useState("development_needed");

  const skills = useQuery({
    queryKey: ["performance", "skills", skillEmployeeId],
    queryFn: () => api.employeeSkills(skillEmployeeId),
    enabled: skillEmployeeId !== "",
  });
  const results = useQuery({
    queryKey: ["engagement", "results", resultsFor],
    queryFn: () => api.engagementResults(resultsFor as string),
    enabled: resultsFor !== null && canManage,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["engagement"] });
    void queryClient.invalidateQueries({ queryKey: ["performance", "skills"] });
    void queryClient.invalidateQueries({ queryKey: ["performance", "succession"] });
  };
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const giveRecognition = useMutation({
    mutationFn: () =>
      api.createRecognition({
        receiver_employee_id: receiverId,
        category,
        message,
        points: Number(points || 0),
      }),
    onSuccess: () => {
      setReceiverId(""); setMessage(""); setPoints("10"); setError(null);
      toast.success("Recognition sent.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to send recognition"),
  });

  const createSurvey = useMutation({
    mutationFn: () => api.createEngagementSurvey({ title: surveyTitle }),
    onSuccess: () => { setSurveyTitle(""); setError(null); toast.success("Survey created as draft."); refresh(); },
    onError: (err) => fail(err, "Unable to create survey"),
  });

  const setSurveyStatus = useMutation({
    mutationFn: (input: { id: string; status: string }) => api.setEngagementSurveyStatus(input.id, { status: input.status }),
    onSuccess: () => { setError(null); toast.success("Survey updated."); refresh(); },
    onError: (err) => fail(err, "Unable to update survey"),
  });

  const respond = useMutation({
    mutationFn: () =>
      api.submitEngagementResponse(respondTarget?.id as string, { score: Number(score), comment: comment || undefined }),
    onSuccess: () => { setRespondTarget(null); setComment(""); setError(null); toast.success("Response recorded."); refresh(); },
    onError: (err) => fail(err, "Unable to record response"),
  });

  const addSkill = useMutation({
    mutationFn: () =>
      api.createEmployeeSkill({
        employee_id: skillEmployeeId,
        skill,
        proficiency: Number(proficiency),
      }),
    onSuccess: () => { setSkill(""); setError(null); toast.success("Skill saved."); refresh(); },
    onError: (err) => fail(err, "Unable to save skill"),
  });

  const addSuccession = useMutation({
    mutationFn: () =>
      api.createSuccessionPlan({
        position_title: positionTitle,
        candidate_employee_id: candidateId,
        readiness,
      }),
    onSuccess: () => { setPositionTitle(""); setCandidateId(""); setError(null); toast.success("Succession candidate saved."); refresh(); },
    onError: (err) => fail(err, "Unable to save succession plan"),
  });

  const employeeSelect = (label: string, value: string, onChange: (v: string) => void) => (
    <Select label={label} selectedKey={value || "none"} onSelectionChange={(key) => onChange(String(key) === "none" ? "" : String(key))}>
      <SelectItem id="none">Select employee</SelectItem>
      {(employees.data?.data ?? []).map((employee) => (
        <SelectItem key={employee.id} id={employee.id}>
          {employee.first_name} {employee.last_name}
        </SelectItem>
      ))}
    </Select>
  );

  const recognitionColumns: DataTableColumn<RecognitionRow>[] = [
    {
      id: "receiver",
      header: "Recognized",
      isRowHeader: true,
      cell: (row) => employeeName.get(row.receiver_employee_id) ?? row.receiver_employee_id.slice(0, 8),
    },
    { id: "from", header: "From", cell: (row) => employeeName.get(row.giver_employee_id) ?? row.giver_employee_id.slice(0, 8) },
    { id: "category", header: "Category", cell: (row) => humanize(row.category) },
    { id: "message", header: "Message", cell: (row) => row.message },
    { id: "points", header: "Points", cell: (row) => String(row.points) },
    { id: "created", header: "When", cell: (row) => formatDateTime(row.created_at) },
  ];

  const surveyColumns: DataTableColumn<EngagementSurveyRow>[] = [
    { id: "title", header: "Survey", isRowHeader: true, cell: (row) => row.title },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={row.status === "open" ? "success" : "neutral"}>
          {humanize(row.status)}
        </StatusBadge>
      ),
    },
    { id: "period", header: "Period", cell: (row) => `${row.opens_on ?? "—"} → ${row.closes_on ?? "—"}` },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex gap-1">
          {row.status === "open" && (
            <Button variant="ghost" size="xs" onClick={() => { setRespondTarget(row); setScore("5"); }}>
              Respond
            </Button>
          )}
          {canManage && row.status === "draft" && (
            <Button variant="ghost" size="xs" disabled={setSurveyStatus.isPending} onClick={() => setSurveyStatus.mutate({ id: row.id, status: "open" })}>
              Open
            </Button>
          )}
          {canManage && row.status === "open" && (
            <>
              <Button variant="ghost" size="xs" onClick={() => setResultsFor(resultsFor === row.id ? null : row.id)}>
                Results
              </Button>
              <Button variant="ghost" size="xs" disabled={setSurveyStatus.isPending} onClick={() => setSurveyStatus.mutate({ id: row.id, status: "closed" })}>
                Close
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const skillColumns: DataTableColumn<EmployeeSkillRow>[] = [
    { id: "skill", header: "Skill", isRowHeader: true, cell: (row) => row.skill },
    { id: "proficiency", header: "Proficiency (1-5)", cell: (row) => String(row.proficiency) },
    { id: "assessed", header: "Assessed on", cell: (row) => row.assessed_on },
    { id: "notes", header: "Notes", cell: (row) => row.notes || "—" },
  ];

  const successionColumns: DataTableColumn<SuccessionPlanRow>[] = [
    { id: "position", header: "Position", isRowHeader: true, cell: (row) => row.position_title },
    {
      id: "candidate",
      header: "Candidate",
      cell: (row) => employeeName.get(row.candidate_employee_id) ?? row.candidate_employee_id.slice(0, 8),
    },
    {
      id: "readiness",
      header: "Readiness",
      cell: (row) => (
        <StatusBadge tone={row.readiness === "ready_now" ? "success" : row.readiness === "development_needed" ? "warning" : "info"}>
          {humanize(row.readiness)}
        </StatusBadge>
      ),
    },
    { id: "notes", header: "Notes", cell: (row) => row.notes || "—" },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Engagement"
        description="Recognitions, pulse surveys, skills and succession in one place."
      />
      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}

      <Tabs aria-label="Engagement views">
        <TabList>
          <Tab id="recognition">Recognition</Tab>
          <Tab id="surveys">Surveys</Tab>
          <Tab id="skills">Skills</Tab>
          {canPerfManage && <Tab id="succession">Succession</Tab>}
        </TabList>

        <TabPanel id="recognition" className="mt-4">
          <div className="mb-4 flex justify-end">
            <DrawerTrigger>
              <Button variant="primary" size="small" leadingIcon={RiAddLine}>Give recognition</Button>
              <Drawer placement="end" size="lg" aria-label="Give recognition">
                <DrawerHeader title="Give recognition" description="Peer and manager appreciation, recorded in the tenant timeline." />
                <DrawerBody className="flex flex-col gap-4 py-2">
                  {employeeSelect("Recognize", receiverId, setReceiverId)}
                  <div className="grid grid-cols-2 gap-3">
                    <Select label="Category" selectedKey={category} onSelectionChange={(key) => setCategory(String(key))}>
                      <SelectItem id="peer">Peer</SelectItem>
                      <SelectItem id="manager">Manager</SelectItem>
                      <SelectItem id="values">Values</SelectItem>
                      <SelectItem id="milestone">Milestone</SelectItem>
                      <SelectItem id="customer">Customer</SelectItem>
                    </Select>
                    <Input label="Points" value={points} onChange={setPoints} inputMode="numeric" />
                  </div>
                  <Textarea label="Message" value={message} onChange={setMessage} rows={3} placeholder="Thank you for…" />
                  {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                </DrawerBody>
                <DrawerFooter>
                  <Button variant="primary" disabled={!receiverId || !message.trim() || giveRecognition.isPending} onClick={() => giveRecognition.mutate()}>
                    {giveRecognition.isPending ? "Sending…" : "Send recognition"}
                  </Button>
                </DrawerFooter>
              </Drawer>
            </DrawerTrigger>
          </div>
          <DataTable
            aria-label="Recognitions"
            columns={recognitionColumns}
            rows={recognitions.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={recognitions.isLoading}
            error={recognitions.isError ? queryError("Unable to load recognitions", () => void recognitions.refetch()) : undefined}
            empty={<EmptyState icon={RiUserHeartLine} title="No recognitions yet" body="Recognize a colleague's good work to get started." />}
          />
        </TabPanel>

        <TabPanel id="surveys" className="mt-4">
          {canManage && (
            <div className="mb-4 flex justify-end">
              <DrawerTrigger>
                <Button variant="primary" size="small" leadingIcon={RiAddLine}>New survey</Button>
                <Drawer placement="end" size="lg" aria-label="New engagement survey">
                  <DrawerHeader title="New survey" description="Created as draft; open it when ready for responses." />
                  <DrawerBody className="flex flex-col gap-4 py-2">
                    <Input label="Title" value={surveyTitle} onChange={setSurveyTitle} placeholder="Q1 pulse" />
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </DrawerBody>
                  <DrawerFooter>
                    <Button variant="primary" disabled={!surveyTitle.trim() || createSurvey.isPending} onClick={() => createSurvey.mutate()}>
                      {createSurvey.isPending ? "Creating…" : "Create draft"}
                    </Button>
                  </DrawerFooter>
                </Drawer>
              </DrawerTrigger>
            </div>
          )}
          {resultsFor && (
            <div className="mb-3 rounded-2xl border border-border-button-default bg-background-secondary-default p-4">
              {results.isLoading ? (
                <p className="text-body-2-regular text-text-secondary">Loading results…</p>
              ) : results.isError ? (
                <p className="text-body-2-regular text-text-error-primary">Unable to load results for this survey.</p>
              ) : results.data ? (
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <p className="text-title-2-semibold tabular-nums text-text-primary">
                    {results.data.data.average_score ?? "—"}
                    <span className="text-body-2-regular text-text-tertiary"> / 5</span>
                  </p>
                  <p className="text-body-2-regular text-text-secondary">average score</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {results.data.data.responses} response{results.data.data.responses === 1 ? "" : "s"}
                  </p>
                </div>
              ) : null}
            </div>
          )}
          <DataTable
            aria-label="Engagement surveys"
            columns={surveyColumns}
            rows={surveys.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={surveys.isLoading}
            error={surveys.isError ? queryError("Unable to load surveys", () => void surveys.refetch()) : undefined}
            empty={<EmptyState icon={RiUserHeartLine} title="No surveys" body="Pulse surveys will appear here once HR creates them." />}
          />
        </TabPanel>

        <TabPanel id="skills" className="mt-4">
          <div className="mb-4 flex flex-col gap-3">
            {employeeSelect("Employee", skillEmployeeId, setSkillEmployeeId)}
            {skillEmployeeId && (
              <div className="flex flex-wrap items-end gap-2">
                <Input label="Skill" value={skill} onChange={setSkill} placeholder="Rust" />
                <Select label="Proficiency" selectedKey={proficiency} onSelectionChange={(key) => setProficiency(String(key))} className="w-36">
                  <SelectItem id="1">1</SelectItem>
                  <SelectItem id="2">2</SelectItem>
                  <SelectItem id="3">3</SelectItem>
                  <SelectItem id="4">4</SelectItem>
                  <SelectItem id="5">5</SelectItem>
                </Select>
                <Button variant="primary" size="small" disabled={!skill.trim() || addSkill.isPending} onClick={() => addSkill.mutate()}>
                  {addSkill.isPending ? "Saving…" : "Save skill"}
                </Button>
              </div>
            )}
          </div>
          <DataTable
            aria-label="Employee skills"
            columns={skillColumns}
            rows={skills.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={skills.isLoading}
            error={skills.isError ? queryError("Unable to load skills", () => void skills.refetch()) : undefined}
            empty={
              <EmptyState
                icon={RiUserHeartLine}
                title={skillEmployeeId ? "No skills recorded" : "Select an employee"}
                body="Skills and proficiency levels will appear here."
              />
            }
          />
        </TabPanel>

        {canPerfManage && (
          <TabPanel id="succession" className="mt-4">
            <div className="mb-4 flex flex-col gap-3">
              <div className="grid gap-3 md:grid-cols-2">
                <Input label="Position title" value={positionTitle} onChange={setPositionTitle} placeholder="Engineering Lead" />
                {employeeSelect("Candidate", candidateId, setCandidateId)}
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <Select label="Readiness" selectedKey={readiness} onSelectionChange={(key) => setReadiness(String(key))} className="w-56">
                  <SelectItem id="ready_now">Ready now</SelectItem>
                  <SelectItem id="ready_1_year">Ready in 1 year</SelectItem>
                  <SelectItem id="ready_2_years">Ready in 2 years</SelectItem>
                  <SelectItem id="development_needed">Development needed</SelectItem>
                </Select>
                <Button
                  variant="primary"
                  size="small"
                  disabled={!positionTitle.trim() || !candidateId || addSuccession.isPending}
                  onClick={() => addSuccession.mutate()}
                >
                  {addSuccession.isPending ? "Saving…" : "Add candidate"}
                </Button>
              </div>
            </div>
            <DataTable
              aria-label="Succession plans"
              columns={successionColumns}
              rows={succession.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={succession.isLoading}
              error={succession.isError ? queryError("Unable to load succession plans", () => void succession.refetch()) : undefined}
              empty={<EmptyState icon={RiUserHeartLine} title="No succession plans" body="Critical-role candidates and readiness will appear here." />}
            />
          </TabPanel>
        )}
      </Tabs>

      {respondTarget && (
        <Drawer placement="end" size="lg" aria-label="Respond to survey" isOpen onOpenChange={(open) => !open && setRespondTarget(null)}>
          <DrawerHeader title={respondTarget.title} description="Your score is aggregated; managers only see averages." />
          <DrawerBody className="flex flex-col gap-4 py-2">
            <Select label="Score (1-5)" selectedKey={score} onSelectionChange={(key) => setScore(String(key))}>
              <SelectItem id="1">1</SelectItem>
              <SelectItem id="2">2</SelectItem>
              <SelectItem id="3">3</SelectItem>
              <SelectItem id="4">4</SelectItem>
              <SelectItem id="5">5</SelectItem>
            </Select>
            <Textarea label="Comment (optional)" value={comment} onChange={setComment} rows={3} />
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </DrawerBody>
          <DrawerFooter>
            <Button variant="secondary" size="small" onClick={() => setRespondTarget(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={respond.isPending} onClick={() => respond.mutate()}>
              {respond.isPending ? "Recording…" : "Submit response"}
            </Button>
          </DrawerFooter>
        </Drawer>
      )}
    </div>
  );
}
