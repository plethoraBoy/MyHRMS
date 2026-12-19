"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiFileTextLine, RiUploadLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import type { DocumentRow, DocumentTemplateRow, SignatureRequestRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useAiSettings, useDocumentTemplates, useDocuments, useEmployees, useEngagementSurveys } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const CATEGORIES = ["policy", "contract", "letter", "certificate", "id_proof", "general", "other"];

const FILE_INPUT_CLASS =
  "w-full rounded-lg border border-border-button-default bg-background-primary-default px-2 py-1.5 text-body-2-regular text-text-secondary outline-none file:me-3 file:rounded-md file:border-0 file:bg-background-secondary-default file:px-2 file:py-1 file:text-caption-1-semibold file:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring";

async function fileToBase64(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Unable to read file"));
    reader.readAsDataURL(file);
  });
  return dataUrl.split(",")[1] ?? "";
}

function downloadBase64(name: string, mime: string, contentBase64: string) {
  const bytes = Uint8Array.from(atob(contentBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export function DocumentsView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.documentsManage) || permissions.includes("*");
  const canAi = permissions.includes(PERMISSIONS.aiUse) || permissions.includes("*");
  const queryClient = useQueryClient();

  const documents = useDocuments({ page: 1, per_page: 100 });
  const templates = useDocumentTemplates();
  const [tplName, setTplName] = useState("");
  const [tplCategory, setTplCategory] = useState("letter");
  const [tplBody, setTplBody] = useState("Dear {name},\n\nThis letter confirms your employment.\n\nHR Department");
  const [generateTarget, setGenerateTarget] = useState<DocumentTemplateRow | null>(null);
  const [generateName, setGenerateName] = useState("");
  const [generateVars, setGenerateVars] = useState('{\n  "name": "Ada Lovelace"\n}');
  const employees = useEmployees({ page: 1, per_page: 100 });
  const mine = useQuery({ queryKey: ["documents", "mine"], queryFn: () => api.mySignatureRequests() });

  const [error, setError] = useState<string | null>(null);
  const [docName, setDocName] = useState("");
  const [category, setCategory] = useState("general");
  const [file, setFile] = useState<File | null>(null);
  const [versionTarget, setVersionTarget] = useState<DocumentRow | null>(null);
  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [signTarget, setSignTarget] = useState<DocumentRow | null>(null);
  const [signerUserId, setSignerUserId] = useState("");
  const [respondTarget, setRespondTarget] = useState<SignatureRequestRow | null>(null);
  const [signatureText, setSignatureText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const versionFileRef = useRef<HTMLInputElement>(null);

  // AI assistant state
  const [question, setQuestion] = useState("");
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiExcerpts, setAiExcerpts] = useState<Array<{ document: string; excerpt: string }>>([]);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [resumeText, setResumeText] = useState("");
  const [resumeResult, setResumeResult] = useState<string | null>(null);
  const [letterName, setLetterName] = useState("");
  const [letterSubject, setLetterSubject] = useState("");
  const [letterType, setLetterType] = useState("custom");
  const [letterDetails, setLetterDetails] = useState("");
  const [letterDraft, setLetterDraft] = useState<string | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["documents"] });
  };
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const upload = useMutation({
    mutationFn: async () =>
      api.createDocument({
        name: docName,
        category,
        mime_type: file?.type || "application/octet-stream",
        content_base64: await fileToBase64(file as File),
      }),
    onSuccess: () => {
      setDocName(""); setFile(null); setError(null);
      toast.success("Document uploaded.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to upload document"),
  });

  const createTemplate = useMutation({
    mutationFn: () => api.createDocumentTemplate({ name: tplName, category: tplCategory, body_template: tplBody }),
    onSuccess: () => {
      setTplName(""); setError(null);
      toast.success("Template saved.");
      void queryClient.invalidateQueries({ queryKey: ["documents", "templates"] });
    },
    onError: (err) => fail(err, "Unable to save template"),
  });

  const generateDocument = useMutation({
    mutationFn: () => {
      let variables: Record<string, unknown> | undefined;
      try {
        variables = JSON.parse(generateVars) as Record<string, unknown>;
      } catch {
        throw new ApiError(422, "VALIDATION_ERROR", "Variables must be valid JSON");
      }
      return api.generateFromTemplate(generateTarget?.id as string, { name: generateName, variables });
    },
    onSuccess: () => {
      setGenerateTarget(null); setGenerateName(""); setError(null);
      toast.success("Document generated from template.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to generate document"),
  });

  const addVersion = useMutation({
    mutationFn: async () =>
      api.addDocumentVersion(versionTarget?.id as string, {
        content_base64: await fileToBase64(versionFile as File),
      }),
    onSuccess: () => { setVersionTarget(null); setVersionFile(null); setError(null); toast.success("New version saved."); refresh(); },
    onError: (err) => fail(err, "Unable to save new version"),
  });

  const download = useMutation({
    mutationFn: (row: DocumentRow) => api.documentContent(row.id, row.current_version),
    onSuccess: (result) => downloadBase64(result.data.name, result.data.mime_type, result.data.content_base64),
    onError: (err) => fail(err, "Unable to download document"),
  });

  const requestSignature = useMutation({
    mutationFn: () => api.requestDocumentSignature(signTarget?.id as string, { user_id: signerUserId }),
    onSuccess: () => { setSignTarget(null); setSignerUserId(""); setError(null); toast.success("Signature requested."); refresh(); },
    onError: (err) => fail(err, "Unable to request signature"),
  });

  const respond = useMutation({
    mutationFn: (action: string) =>
      api.respondDocumentSignature(respondTarget?.id as string, {
        action,
        signature_text: signatureText || undefined,
      }),
    onSuccess: () => { setRespondTarget(null); setSignatureText(""); setError(null); toast.success("Signature recorded."); refresh(); void queryClient.invalidateQueries({ queryKey: ["documents", "mine"] }); },
    onError: (err) => fail(err, "Unable to record signature response"),
  });

  const ask = useMutation({
    mutationFn: () => api.aiPolicyAsk({ question }),
    onSuccess: (result) => {
      const data = result.data as { answer: string | null; excerpts: Array<{ document: string; excerpt: string }>; note: string };
      setAiAnswer(data.answer);
      setAiExcerpts(data.excerpts ?? []);
      setAiNote(data.note);
      setError(null);
    },
    onError: (err) => fail(err, "AI policy assistant unavailable"),
  });

  const extract = useMutation({
    mutationFn: () => api.aiResumeExtract({ text: resumeText }),
    onSuccess: (result) => { setResumeResult(JSON.stringify(result.data, null, 2)); setError(null); },
    onError: (err) => fail(err, "Resume extraction failed"),
  });

  const [intelDocId, setIntelDocId] = useState("");
  const [intelResult, setIntelResult] = useState<string | null>(null);
  const [nlQuestion, setNlQuestion] = useState("");
  const [nlResult, setNlResult] = useState<string | null>(null);
  const [analyticsText, setAnalyticsText] = useState<string | null>(null);
  const [wfGoal, setWfGoal] = useState("");
  const [wfSuggestion, setWfSuggestion] = useState<string | null>(null);

  const intelligence = useMutation({
    mutationFn: () => api.aiDocumentIntelligence({ document_id: intelDocId }),
    onSuccess: (result) => { setIntelResult(JSON.stringify(result.data, null, 2)); setError(null); },
    onError: (err) => fail(err, "Document intelligence failed"),
  });

  const nlReport = useMutation({
    mutationFn: () => api.aiNlReport({ question: nlQuestion }),
    onSuccess: (result) => { setNlResult(JSON.stringify(result.data, null, 2)); setError(null); },
    onError: (err) => fail(err, "Natural-language report failed"),
  });

  const analytics = useMutation({
    mutationFn: () => api.aiAnalyticsExplanation(),
    onSuccess: (result) => { setAnalyticsText(String((result.data as { explanation?: string }).explanation ?? "")); setError(null); },
    onError: (err) => fail(err, "Analytics explanation failed"),
  });

  const suggestWorkflow = useMutation({
    mutationFn: () => api.aiWorkflowSuggest({ goal: wfGoal }),
    onSuccess: (result) => { setWfSuggestion(JSON.stringify(result.data, null, 2)); setError(null); },
    onError: (err) => fail(err, "Workflow suggestion failed"),
  });

  // AI settings + insights (expansion pass). Only fetched once the AI tab is
  // opened instead of on every visit to the documents page.
  const [docTab, setDocTab] = useState("documents");
  const aiTabOpen = docTab === "ai";
  const aiSettingsQuery = useAiSettings(canAi && aiTabOpen);
  const surveys = useEngagementSurveys(aiTabOpen);
  const [aiEnabled, setAiEnabled] = useState("true");
  const [aiProvider, setAiProvider] = useState("none");
  const [aiModel, setAiModel] = useState("");
  const [aiQuota, setAiQuota] = useState("0");
  const [insightsResult, setInsightsResult] = useState<string | null>(null);
  const [insightBusy, setInsightBusy] = useState<string | null>(null);
  const [gapEmployeeId, setGapEmployeeId] = useState("");
  const [sentimentSurveyId, setSentimentSurveyId] = useState("");
  const [caseSubject, setCaseSubject] = useState("");
  const [caseDescription, setCaseDescription] = useState("");
  const [interviewRole, setInterviewRole] = useState("");
  const [interviewSkills, setInterviewSkills] = useState("");

  useEffect(() => {
    const data = aiSettingsQuery.data?.data as
      | { enabled?: boolean; provider?: string; model?: string; monthly_quota?: number }
      | undefined;
    if (data) {
      setAiEnabled(data.enabled === false ? "false" : "true");
      setAiProvider(data.provider ?? "none");
      setAiModel(data.model ?? "");
      setAiQuota(String(data.monthly_quota ?? 0));
    }
  }, [aiSettingsQuery.data]);

  const saveAiSettings = useMutation({
    mutationFn: () =>
      api.putAiSettings({
        enabled: aiEnabled === "true",
        provider: aiProvider,
        model: aiModel,
        monthly_quota: Number(aiQuota || 0),
      }),
    onSuccess: () => { setError(null); toast.success("AI settings saved."); void queryClient.invalidateQueries({ queryKey: ["ai", "settings"] }); },
    onError: (err) => fail(err, "Unable to save AI settings"),
  });

  async function runInsight(label: string, fn: () => Promise<{ data: unknown }>) {
    setInsightBusy(label);
    try {
      const result = await fn();
      setInsightsResult((prev) => `${prev ? `${prev}\n\n` : ""}## ${label}\n${JSON.stringify(result.data, null, 2)}`);
      setError(null);
    } catch (err) {
      fail(err, `${label} failed`);
    } finally {
      setInsightBusy(null);
    }
  }

  const draftLetter = useMutation({
    mutationFn: () =>
      api.aiLetter({ full_name: letterName, subject: letterSubject, template_type: letterType, details: letterDetails || undefined }),
    onSuccess: (result) => {
      const data = result.data as { letter: string };
      setLetterDraft(data.letter);
      setError(null);
    },
    onError: (err) => fail(err, "Letter draft failed"),
  });

  const columns: DataTableColumn<DocumentRow>[] = [
    { id: "name", header: "Document", isRowHeader: true, cell: (row) => row.name },
    { id: "category", header: "Category", cell: (row) => row.category },
    { id: "version", header: "Version", cell: (row) => `v${row.current_version}` },
    {
      id: "size",
      header: "Size",
      cell: (row) => `${Math.max(1, Math.round(row.size_bytes / 1024))} KB`,
    },
    { id: "updated", header: "Updated", cell: (row) => formatDateTime(row.updated_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex gap-1">
          <Button variant="secondary" size="xs" disabled={download.isPending} onClick={() => download.mutate(row)}>
            Download
          </Button>
          {canManage && (
            <>
              <Button variant="ghost" size="xs" onClick={() => { setVersionTarget(row); setVersionFile(null); }}>
                New version
              </Button>
              <Button variant="ghost" size="xs" onClick={() => { setSignTarget(row); setSignerUserId(""); }}>
                Request signature
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const pendingMine = (mine.data?.data ?? []).filter((r) => r.status === "pending");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Documents"
        description="Tenant document store with versioning and electronic signature requests."
        actions={
          canManage ? (
            <ModalTrigger>
              <Button variant="primary" size="small" leadingIcon={RiUploadLine}>
                Upload document
              </Button>
              <Modal size="md" aria-label="Upload document">
                <ModalHeader title="Upload document" description="Stored in the tenant database (max ≈1.4 MB per file)." />
                <ModalBody className="flex flex-col gap-4 py-2">
                  <Input label="Name" value={docName} onChange={setDocName} placeholder="Leave Policy 2026" />
                  <Select label="Category" selectedKey={category} onSelectionChange={(key) => setCategory(String(key))}>
                    {CATEGORIES.map((c) => (
                      <SelectItem key={c} id={c}>{c}</SelectItem>
                    ))}
                  </Select>
                  <input
                    ref={fileRef}
                    type="file"
                    aria-label="Document file"
                    className={FILE_INPUT_CLASS}
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  />
                  {file && <p className="text-caption-1-regular text-text-secondary">{file.name}</p>}
                  {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                </ModalBody>
                <ModalFooter>
                  <Button variant="primary" disabled={!docName.trim() || !file || upload.isPending} onClick={() => upload.mutate()}>
                    {upload.isPending ? "Uploading…" : "Upload"}
                  </Button>
                </ModalFooter>
              </Modal>
            </ModalTrigger>
          ) : undefined
        }
      />
      {error && !versionTarget && !signTarget && !respondTarget && (
        <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>
      )}

      <Tabs
        aria-label="Document views"
        selectedKey={docTab}
        onSelectionChange={(key) => setDocTab(String(key))}
      >
        <TabList>
          <Tab id="documents">Documents</Tab>
          <Tab id="signatures">Awaiting my signature{pendingMine.length > 0 ? ` (${pendingMine.length})` : ""}</Tab>
          {canAi && <Tab id="ai">AI assistant</Tab>}
        </TabList>

        <TabPanel id="documents" className="mt-4">
          <div className="flex flex-col gap-6">
            <DataTable
              aria-label="Documents"
              columns={columns}
              rows={documents.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={documents.isLoading}
              error={
                documents.isError ? (
                  <ErrorState
                    title="Unable to load documents"
                    message="Your stored documents could not be fetched."
                    retry={
                      <Button variant="secondary" size="small" onClick={() => void documents.refetch()}>
                        Try again
                      </Button>
                    }
                  />
                ) : undefined
              }
              empty={<EmptyState icon={RiFileTextLine} title="No documents" body="Policies, contracts and letters stored here are versioned and searchable." />}
            />

            <SectionCard
              title="Templates"
              description="Letters and contracts you reuse; {placeholders} are filled when a document is generated."
              action={
                canManage ? (
                  <ModalTrigger>
                    <Button variant="primary" size="small" leadingIcon={RiAddLine}>
                      New template
                    </Button>
                    <Modal size="md" aria-label="New document template">
                      <ModalHeader title="New template" description="Use {placeholders} in the body; they are filled when a document is generated." />
                      <ModalBody className="flex flex-col gap-4 py-2">
                        <Input label="Name" value={tplName} onChange={setTplName} placeholder="Employment verification" />
                        <Select label="Category" selectedKey={tplCategory} onSelectionChange={(key) => setTplCategory(String(key))}>
                          {CATEGORIES.map((c) => (
                            <SelectItem key={c} id={c}>{c}</SelectItem>
                          ))}
                        </Select>
                        <Textarea label="Body template" value={tplBody} onChange={setTplBody} rows={8} />
                        {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                      </ModalBody>
                      <ModalFooter>
                        <Button variant="primary" disabled={!tplName.trim() || !tplBody.trim() || createTemplate.isPending} onClick={() => createTemplate.mutate()}>
                          {createTemplate.isPending ? "Saving…" : "Save template"}
                        </Button>
                      </ModalFooter>
                    </Modal>
                  </ModalTrigger>
                ) : undefined
              }
            >
              {templates.isError ? (
                <ErrorState
                  title="Unable to load templates"
                  retry={
                    <Button variant="secondary" size="small" onClick={() => void templates.refetch()}>
                      Try again
                    </Button>
                  }
                />
              ) : templates.isLoading ? (
                <div className="flex flex-col gap-3 p-5">
                  <Skeleton shape="text" className="w-2/3" />
                  <Skeleton shape="text" className="w-1/2" />
                </div>
              ) : (templates.data?.data ?? []).length === 0 ? (
                <EmptyState
                  icon={RiFileTextLine}
                  title="No templates yet"
                  body="Letters and contracts you reuse can become templates here."
                />
              ) : (
                <ul className="flex flex-col divide-y divide-separator-border">
                  {(templates.data?.data ?? []).map((tpl) => (
                    <li key={tpl.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <span className="min-w-0">
                        <span className="block truncate text-body-2-medium text-text-primary">{tpl.name}</span>
                        <span className="block text-caption-1-regular text-text-tertiary">{tpl.category.replaceAll("_", " ")}</span>
                      </span>
                      {canManage && (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => { setGenerateTarget(tpl); setGenerateName(""); }}
                        >
                          Generate document
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>
        </TabPanel>

        <TabPanel id="signatures" className="mt-4">
          {mine.isLoading ? (
            <div className="flex flex-col gap-3">
              <Skeleton shape="text" className="w-1/2" />
              <Skeleton shape="text" className="w-1/3" />
            </div>
          ) : mine.isError ? (
            <ErrorState
              title="Unable to load signature requests"
              retry={
                <Button variant="secondary" size="small" onClick={() => void mine.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : pendingMine.length === 0 ? (
            <EmptyState icon={RiFileTextLine} title="Nothing to sign" body="Signature requests addressed to you will appear here." />
          ) : (
            <div className="flex flex-col gap-3">
              {pendingMine.map((request) => (
                <div key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default p-4">
                  <div>
                    <p className="text-body-2-medium text-text-primary">Document {request.document_id.slice(0, 8)}</p>
                    <p className="text-caption-1-regular text-text-secondary">
                      Requested {formatDateTime(request.created_at)} ·{" "}
                      <StatusBadge tone="warning">{request.status}</StatusBadge>
                    </p>
                  </div>
                  <Button
                    variant="primary"
                    size="small"
                    onClick={() => { setRespondTarget(request); setSignatureText(""); }}
                  >
                    Respond
                  </Button>
                </div>
              ))}
            </div>
          )}
        </TabPanel>

        {canAi && (
          <TabPanel id="ai" className="mt-4">
            <div className="flex flex-col divide-y divide-separator-border [&>section]:flex [&>section]:flex-col [&>section]:gap-3 [&>section]:py-8">
              <section aria-label="Policy assistant" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Policy assistant</h2>
                <p className="text-body-2-regular text-text-secondary">
                  Answers from this tenant&apos;s policy documents only. Every call is audit-logged; without an
                  external AI provider configured you get the source excerpts.
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <Input label="Question" value={question} onChange={setQuestion} placeholder="How many leave days do I get?" />
                  <Button variant="primary" size="small" disabled={!question.trim() || ask.isPending} onClick={() => ask.mutate()}>
                    {ask.isPending ? "Asking…" : "Ask"}
                  </Button>
                </div>
                {aiNote && <p className="text-caption-1-regular text-text-secondary">{aiNote}</p>}
                {aiAnswer && <p className="whitespace-pre-wrap text-body-2-regular text-text-primary">{aiAnswer}</p>}
                {aiExcerpts.map((excerpt, index) => (
                  <article key={index} className="rounded-2xl border border-border-button-default bg-background-secondary-default p-3">
                    <p className="text-body-2-medium text-text-primary">{excerpt.document}</p>
                    <p className="text-body-2-regular text-text-secondary">{excerpt.excerpt}</p>
                  </article>
                ))}
              </section>

              <section aria-label="Resume extraction" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Resume extraction</h2>
                <Textarea label="Resume text" value={resumeText} onChange={setResumeText} rows={6} placeholder="Paste resume text…" />
                <div>
                  <Button variant="primary" size="small" disabled={!resumeText.trim() || extract.isPending} onClick={() => extract.mutate()}>
                    {extract.isPending ? "Extracting…" : "Extract"}
                  </Button>
                </div>
                {resumeResult && (
                  <pre className="overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">{resumeResult}</pre>
                )}
              </section>

              <section aria-label="HR letter draft" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">HR letter draft</h2>
                <p className="text-body-2-regular text-text-secondary">
                  Generates a draft only. A human must review it before anything is issued.
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <Input label="Employee name" value={letterName} onChange={setLetterName} />
                  <Input label="Subject" value={letterSubject} onChange={setLetterSubject} />
                </div>
                <Select label="Template" selectedKey={letterType} onSelectionChange={(key) => setLetterType(String(key))} className="w-64">
                  <SelectItem id="custom">custom</SelectItem>
                  <SelectItem id="employment_verification">employment verification</SelectItem>
                  <SelectItem id="experience_letter">experience letter</SelectItem>
                  <SelectItem id="appointment">appointment</SelectItem>
                  <SelectItem id="promotion">promotion</SelectItem>
                </Select>
                <Textarea label="Details" value={letterDetails} onChange={setLetterDetails} rows={3} placeholder="Role, dates, reference number…" />
                <div>
                  <Button
                    variant="primary"
                    size="small"
                    disabled={!letterName.trim() || !letterSubject.trim() || draftLetter.isPending}
                    onClick={() => draftLetter.mutate()}
                  >
                    {draftLetter.isPending ? "Drafting…" : "Draft letter"}
                  </Button>
                </div>
                {letterDraft && (
                  <pre className="whitespace-pre-wrap rounded-xl bg-background-secondary-default p-3 text-body-2-regular">{letterDraft}</pre>
                )}
              </section>

              <section aria-label="Document intelligence" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Document intelligence</h2>
                <div className="flex flex-wrap items-end gap-2">
                  <Select label="Document" selectedKey={intelDocId || "none"} onSelectionChange={(key) => setIntelDocId(String(key) === "none" ? "" : String(key))} className="w-64">
                    <SelectItem id="none">Select document</SelectItem>
                    {(documents.data?.data ?? []).map((doc) => (
                      <SelectItem key={doc.id} id={doc.id}>{doc.name}</SelectItem>
                    ))}
                  </Select>
                  <Button variant="primary" size="small" disabled={!intelDocId || intelligence.isPending} onClick={() => intelligence.mutate()}>
                    {intelligence.isPending ? "Analyzing…" : "Analyze"}
                  </Button>
                </div>
                {intelResult && (
                  <pre className="overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">{intelResult}</pre>
                )}
              </section>

              <section aria-label="Natural-language reporting" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Ask a people report</h2>
                <p className="text-body-2-regular text-text-secondary">
                  Questions map to fixed server datasets (headcount, departments, hires, leave, tickets). No
                  free-form queries are generated.
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <Input label="Question" value={nlQuestion} onChange={setNlQuestion} placeholder="How many employees do we have by status?" />
                  <Button variant="primary" size="small" disabled={!nlQuestion.trim() || nlReport.isPending} onClick={() => nlReport.mutate()}>
                    {nlReport.isPending ? "Running…" : "Run"}
                  </Button>
                </div>
                {nlResult && (
                  <pre className="overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">{nlResult}</pre>
                )}
              </section>

              <section aria-label="Workforce analytics explanation" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Workforce analytics explanation</h2>
                <div>
                  <Button variant="primary" size="small" disabled={analytics.isPending} onClick={() => analytics.mutate()}>
                    {analytics.isPending ? "Computing…" : "Explain current workforce"}
                  </Button>
                </div>
                {analyticsText && <p className="text-body-2-regular text-text-primary">{analyticsText}</p>}
              </section>

              <section aria-label="Workflow configuration assistant" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Workflow configuration assistant</h2>
                <p className="text-body-2-regular text-text-secondary">
                  Suggests approval steps for a goal. Suggestions are drafts and are never saved automatically.
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <Input label="Goal" value={wfGoal} onChange={setWfGoal} placeholder="Approve asset requests" />
                  <Button variant="primary" size="small" disabled={!wfGoal.trim() || suggestWorkflow.isPending} onClick={() => suggestWorkflow.mutate()}>
                    {suggestWorkflow.isPending ? "Suggesting…" : "Suggest steps"}
                  </Button>
                </div>
                {wfSuggestion && (
                  <pre className="overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">{wfSuggestion}</pre>
                )}
              </section>

              <section aria-label="AI tenant settings" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Tenant AI settings</h2>
                <p className="text-body-2-regular text-text-secondary">
                  Used this month: {String((aiSettingsQuery.data?.data as { used_this_month?: number } | undefined)?.used_this_month ?? "…")} calls.
                  External provider is only contacted when the provider is “external” and AI_API_URL is configured on the server.
                </p>
                {canManage && (
                  <>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Select label="AI suite" selectedKey={aiEnabled} onSelectionChange={(key) => setAiEnabled(String(key))}>
                        <SelectItem id="true">enabled</SelectItem>
                        <SelectItem id="false">disabled (fail closed)</SelectItem>
                      </Select>
                      <Select label="Provider" selectedKey={aiProvider} onSelectionChange={(key) => setAiProvider(String(key))}>
                        <SelectItem id="none">none (retrieval only)</SelectItem>
                        <SelectItem id="external">external (AI_API_URL)</SelectItem>
                      </Select>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Input label="Model (optional)" value={aiModel} onChange={setAiModel} placeholder="gpt-4o-mini" />
                      <Input label="Monthly quota (0 = unlimited)" value={aiQuota} onChange={setAiQuota} inputMode="numeric" />
                    </div>
                    <div>
                      <Button variant="primary" size="small" disabled={saveAiSettings.isPending} onClick={() => saveAiSettings.mutate()}>
                        {saveAiSettings.isPending ? "Saving…" : "Save AI settings"}
                      </Button>
                    </div>
                  </>
                )}
              </section>

              <section aria-label="Workforce insights" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Workforce insights</h2>
                <p className="text-body-2-regular text-text-secondary">
                  Deterministic checks over this tenant&apos;s data. No external model is called.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="small" disabled={insightBusy !== null} onClick={() => void runInsight("Duplicate employees", () => api.aiDuplicates())}>
                    Duplicate check
                  </Button>
                  <Button variant="secondary" size="small" disabled={insightBusy !== null} onClick={() => void runInsight("Payroll anomalies", () => api.aiPayrollAnomalies())}>
                    Payroll anomalies
                  </Button>
                  <Button variant="secondary" size="small" disabled={insightBusy !== null} onClick={() => void runInsight("Attendance anomalies", () => api.aiAttendanceAnomalies())}>
                    Attendance anomalies
                  </Button>
                  <Button variant="secondary" size="small" disabled={insightBusy !== null} onClick={() => void runInsight("Attrition snapshot", () => api.aiAttrition())}>
                    Attrition
                  </Button>
                </div>
                {insightBusy && <p className="text-caption-1-regular text-text-secondary">Running {insightBusy}…</p>}
                <div className="flex flex-wrap items-end gap-2">
                  <Select label="Employee (skills gap)" selectedKey={gapEmployeeId || "none"} onSelectionChange={(key) => setGapEmployeeId(String(key) === "none" ? "" : String(key))} className="w-64">
                    <SelectItem id="none">Select employee</SelectItem>
                    {(employees.data?.data ?? []).map((employee) => (
                      <SelectItem key={employee.id} id={employee.id}>
                        {employee.first_name} {employee.last_name}
                      </SelectItem>
                    ))}
                  </Select>
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={!gapEmployeeId || insightBusy !== null}
                    onClick={() => void runInsight("Skills gap", () => api.aiSkillsGap({ employee_id: gapEmployeeId }))}
                  >
                    Skills gap
                  </Button>
                </div>
                {canManage && (
                  <div className="flex flex-wrap items-end gap-2">
                    <Select label="Survey (sentiment)" selectedKey={sentimentSurveyId || "none"} onSelectionChange={(key) => setSentimentSurveyId(String(key) === "none" ? "" : String(key))} className="w-64">
                      <SelectItem id="none">Select survey</SelectItem>
                      {(surveys.data?.data ?? []).map((survey) => (
                        <SelectItem key={survey.id} id={survey.id}>{survey.title}</SelectItem>
                      ))}
                    </Select>
                    <Button
                      variant="secondary"
                      size="small"
                      disabled={!sentimentSurveyId || insightBusy !== null}
                      onClick={() => void runInsight("Survey sentiment", () => api.aiSurveySentiment({ survey_id: sentimentSurveyId }))}
                    >
                      Sentiment
                    </Button>
                  </div>
                )}
                {insightsResult && (
                  <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">{insightsResult}</pre>
                )}
              </section>

              <section aria-label="Classification assistants" className="flex flex-col gap-3">
                <h2 className="text-title-3-semibold text-text-primary">Classification assistants</h2>
                <div className="grid gap-3 md:grid-cols-2">
                  <Input label="Case subject" value={caseSubject} onChange={setCaseSubject} placeholder="Payslip correction" />
                  <Input label="Case description" value={caseDescription} onChange={setCaseDescription} placeholder="Salary credited is wrong since March" />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={!caseSubject.trim() || !caseDescription.trim() || insightBusy !== null}
                    onClick={() => void runInsight("Case classification", () => api.aiCaseClassify({ subject: caseSubject, description: caseDescription }))}
                  >
                    Classify case
                  </Button>
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={!intelDocId || insightBusy !== null}
                    onClick={() => void runInsight("Document classification", () => api.aiDocumentClassify({ document_id: intelDocId }))}
                  >
                    Classify selected document
                  </Button>
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={!resumeText.trim() || insightBusy !== null}
                    onClick={() => void runInsight("Candidate summary", () => api.aiCandidateSummary({ text: resumeText }))}
                  >
                    Summarize resume text above
                  </Button>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <Input label="Interview role" value={interviewRole} onChange={setInterviewRole} placeholder="Senior Engineer" />
                  <Input label="Skills (comma separated)" value={interviewSkills} onChange={setInterviewSkills} placeholder="Rust, SQL, Kubernetes" />
                </div>
                <div>
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={!interviewRole.trim() || insightBusy !== null}
                    onClick={() =>
                      void runInsight("Interview questions", () =>
                        api.aiInterviewQuestions({
                          role: interviewRole,
                          skills: interviewSkills.split(",").map((s) => s.trim()).filter(Boolean),
                        }),
                      )
                    }
                  >
                    Suggest interview questions
                  </Button>
                </div>
              </section>
            </div>
          </TabPanel>
        )}
      </Tabs>

      {generateTarget && (
        <Modal size="md" aria-label="Generate document from template" isOpen onOpenChange={(open) => !open && setGenerateTarget(null)}>
          <ModalHeader title={`Generate ${generateTarget.name}`} description="Creates a new versioned document from this template." />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Input label="Document name" value={generateName} onChange={setGenerateName} placeholder="Verification letter for Ada" />
            <Textarea label="Variables (JSON)" value={generateVars} onChange={setGenerateVars} rows={5} />
            <p className="text-caption-1-regular text-text-secondary">
              Template body: {generateTarget.body_template.slice(0, 160)}
            </p>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => setGenerateTarget(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={!generateName.trim() || generateDocument.isPending} onClick={() => generateDocument.mutate()}>
              {generateDocument.isPending ? "Generating…" : "Generate document"}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {versionTarget && (
        <Modal size="md" aria-label="Add document version" isOpen onOpenChange={(open) => !open && setVersionTarget(null)}>
          <ModalHeader title={`New version of ${versionTarget.name}`} description="The previous version stays available in history." />
          <ModalBody className="flex flex-col gap-4 py-2">
            <input
              ref={versionFileRef}
              type="file"
              aria-label="New version file"
              className={FILE_INPUT_CLASS}
              onChange={(event) => setVersionFile(event.target.files?.[0] ?? null)}
            />
            {versionFile && <p className="text-caption-1-regular text-text-secondary">{versionFile.name}</p>}
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => setVersionTarget(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={!versionFile || addVersion.isPending} onClick={() => addVersion.mutate()}>
              {addVersion.isPending ? "Saving…" : "Save version"}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {signTarget && (
        <Modal size="md" aria-label="Request signature" isOpen onOpenChange={(open) => !open && setSignTarget(null)}>
          <ModalHeader title="Request signature" description={`Ask an employee to sign “${signTarget.name}”.`} />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Select label="Signer" selectedKey={signerUserId || "none"} onSelectionChange={(key) => setSignerUserId(String(key) === "none" ? "" : String(key))}>
              <SelectItem id="none">Select employee</SelectItem>
              {(employees.data?.data ?? [])
                .filter((employee) => employee.user_id)
                .map((employee) => (
                  <SelectItem key={employee.id} id={employee.user_id as string}>
                    {employee.first_name} {employee.last_name}
                  </SelectItem>
                ))}
            </Select>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => setSignTarget(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={!signerUserId || requestSignature.isPending} onClick={() => requestSignature.mutate()}>
              {requestSignature.isPending ? "Requesting…" : "Request signature"}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {respondTarget && (
        <Modal size="md" aria-label="Respond to signature request" isOpen onOpenChange={(open) => !open && setRespondTarget(null)}>
          <ModalHeader title="Signature request" description="Signing records your typed signature and the time." />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Input label="Your signature (full name)" value={signatureText} onChange={setSignatureText} placeholder="Ada Lovelace" />
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" disabled={respond.isPending} onClick={() => respond.mutate("decline")}>
              Decline
            </Button>
            <Button variant="primary" size="small" disabled={!signatureText.trim() || respond.isPending} onClick={() => respond.mutate("sign")}>
              {respond.isPending ? "Recording…" : "Sign"}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
