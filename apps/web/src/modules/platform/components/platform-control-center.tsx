"use client";

import { useCallback, useEffect, useState } from "react";
import { RiAddLine, RiCodeSSlashLine, RiRefreshLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api, ApiError } from "@workspace/api-client/client";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => {
  const value = row[key];
  return value === null || value === undefined || value === "" ? "-" : String(value);
};
const bool = (row: Row, key: string) => (row[key] === true ? "yes" : row[key] === false ? "no" : "-");
const tone = (value: string): "success" | "danger" | "warning" | "neutral" => {
  if (["active", "published", "deployed", "true", "yes", "verified"].includes(value)) return "success";
  if (["failed", "deprecated", "archived", "suspended"].includes(value)) return "danger";
  if (["draft", "generated", "testing", "development", "pending"].includes(value)) return "warning";
  return "neutral";
};

function Bars({ data }: { data: Array<[string, number]> }) {
  const max = Math.max(1, ...data.map(([, value]) => value));
  if (data.length === 0) return <p className="text-body-2-regular text-text-tertiary">No data yet.</p>;
  return (
    <div className="flex flex-col gap-2">
      {data.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[9rem_1fr_3rem] items-center gap-2">
          <span className="truncate text-caption-1-regular text-text-secondary">{label}</span>
          <div className="h-2 overflow-hidden rounded-full bg-background-secondary-default">
            <div className="h-full rounded-full bg-accent-500" style={{ width: `${(value / max) * 100}%` }} />
          </div>
          <span className="text-right text-caption-1-regular text-text-primary">{value}</span>
        </div>
      ))}
    </div>
  );
}

const TABS = ["overview", "modules", "apis", "services", "features", "schema", "billing", "integrations", "releases"] as const;
type Tab = (typeof TABS)[number];

export function PlatformControlCenter() {
  const [tab, setTab] = useState<Tab>("overview");
  const [modules, setModules] = useState<Row[]>([]);
  const [apis, setApis] = useState<Row[]>([]);
  const [services, setServices] = useState<Row[]>([]);
  const [features, setFeatures] = useState<Row[]>([]);
  const [releases, setReleases] = useState<Row[]>([]);
  const [entities, setEntities] = useState<Row[]>([]);
  const [schemaMigrations, setSchemaMigrations] = useState<Row[]>([]);
  const [schemaDetail, setSchemaDetail] = useState<{ id: string; columns: Row[]; sql: string } | null>(null);
  const [metrics, setMetrics] = useState<Row | null>(null);
  const [entityForm, setEntityForm] = useState(false);
  const [columnForm, setColumnForm] = useState(false);
  const [plans, setPlans] = useState<Row[]>([]);
  const [planDetail, setPlanDetail] = useState<{ code: string; modules: Row[] } | null>(null);
  const [subscriptions, setSubscriptions] = useState<Row[]>([]);
  const [invoices, setInvoices] = useState<Row[]>([]);
  const [planForm, setPlanForm] = useState(false);
  const [integrations, setIntegrations] = useState<Row[]>([]);
  const [orgs, setOrgs] = useState<Row[]>([]);
  const [applyTarget, setApplyTarget] = useState<"platform" | "tenant">("platform");
  const [applyTenantId, setApplyTenantId] = useState("");
  const [deliveries, setDeliveries] = useState<{ id: string; rows: Row[] } | null>(null);
  const [integrationForm, setIntegrationForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moduleForm, setModuleForm] = useState(false);
  const [apiForm, setApiForm] = useState(false);
  const [featureForm, setFeatureForm] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [detail, setDetail] = useState<{ code: string; data: Row } | null>(null);
  const [testResult, setTestResult] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const [m, a, s, f, r, x, en, sm, pl, sub, inv, int, orgsResult] = await Promise.all([
        api.studioModules(), api.studioApis(), api.studioServices(),
        api.studioFeatures(), api.studioReleases(), api.studioMetrics(),
        api.studioEntities(), api.studioSchemaMigrations(), api.studioPlans(),
        api.platformSubscriptions(), api.platformInvoices(), api.studioIntegrations(),
        api.platformOrganizations(),
      ]);
      setModules(m.data); setApis(a.data); setServices(s.data);
      setFeatures(f.data); setReleases(r.data); setMetrics(x.data);
      setEntities(en.data); setSchemaMigrations(sm.data);
      setPlans(pl.data);
      setSubscriptions(sub.data as unknown as Row[]);
      setInvoices(inv.data as unknown as Row[]);
      setIntegrations(int.data);
      setOrgs(orgsResult.data as unknown as Row[]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to load platform catalog");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const mutate = async (action: () => Promise<unknown>, message: string) => {
    try { await action(); toast.success(message); await load(); }
    catch (err) { toast.error(err instanceof ApiError ? err.message : message + " failed"); }
  };

  const submitModule = () => mutate(
    () => api.studioCreateModule({
      code: form.code?.trim(), name: form.name?.trim(), description: form.description ?? "",
      category: form.category || "Custom Modules", icon: form.icon || "ri-app-store-line",
      module_type: "domain", frontend_route: form.frontend_route || `/${form.code}`,
      backend_service: form.backend_service || "organization",
      api_namespace: form.api_namespace || `/api/v1/${form.code}`,
      db_ownership: "tenant", dependencies: [], permissions: [], version: "0.1.0",
    }), "Module created as draft.").then(() => setModuleForm(false));

  const submitApi = () => mutate(
    () => api.studioCreateApi({
      identifier: form.identifier?.trim(), name: form.name?.trim(), method: form.method || "GET",
      path: form.path?.trim(), service: form.service?.trim(), module_code: form.module_code || null,
      description: form.description ?? "", auth_required: true, tenant_scope: "tenant",
    }), "API definition registered.").then(() => setApiForm(false));

  const submitFeature = () => mutate(
    () => api.studioCreateFeature({
      code: form.code?.trim(), module_code: form.module_code?.trim(), name: form.name?.trim(),
      description: form.description ?? "", dependencies: [], version: "1.0.0",
    }), "Feature created.").then(() => setFeatureForm(false));

  const submitEntity = () => mutate(
    () => api.studioCreateEntity({
      code: form.code?.trim(), name: form.name?.trim(), module_code: form.module_code || null,
      owner: form.owner || "tenant", target_schema: form.target_schema || "app",
      description: form.description ?? "", version: "1.0.0",
    }), "Entity created as draft.").then(() => setEntityForm(false));

  const submitColumn = async () => {
    if (!schemaDetail) return;
    await mutate(() => api.studioAddColumn(schemaDetail.id, {
      name: form.name?.trim(), data_type: form.data_type || "text",
      nullable: true, primary_key: false, is_unique: false, indexed: false, position: 0,
    }), "Column added.");
    setColumnForm(false);
    await openSchema(schemaDetail.id);
  };

  const openSchema = async (id: string) => {
    try {
      const [columns, preview] = await Promise.all([
        api.studioColumns(id), api.studioPreviewEntity(id),
      ]);
      setSchemaDetail({ id, columns: columns.data, sql: preview.data.sql });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Unable to load entity");
    }
  };

  const submitPlan = () => mutate(
    () => api.studioCreatePlan({
      code: form.code?.trim(), name: form.name?.trim(), description: form.description ?? "",
      price_cents: Number(form.price_cents ?? 0), currency: "INR", interval: "month",
    }), "Plan created.").then(() => setPlanForm(false));

  const openPlan = async (code: string) => {
    try { const result = await api.studioPlanModules(code); setPlanDetail({ code, modules: result.data }); }
    catch (err) { toast.error(err instanceof ApiError ? err.message : "Unable to load plan"); }
  };

  const submitIntegration = () => mutate(
    () => api.studioCreateIntegration({
      code: form.code?.trim(), name: form.name?.trim(), endpoint: form.endpoint?.trim(),
      kind: "webhook", secret: form.secret || null, config: {},
    }), "Integration registered.").then(() => setIntegrationForm(false));

  const openDeliveries = async (id: string) => {
    try { const result = await api.studioIntegrationDeliveries(id); setDeliveries({ id, rows: result.data }); }
    catch (err) { toast.error(err instanceof ApiError ? err.message : "Unable to load deliveries"); }
  };

  const savePlanModules = async () => {
    if (!planDetail) return;
    const selected = planDetail.modules
      .filter((row) => row.enabled === true || row.enabled === "true")
      .map((row) => String(row.module_code));
    await mutate(() => api.studioSetPlanModules(planDetail.code, selected), "Plan modules saved.");
  };

  const openDetail = async (code: string) => {
    try { const result = await api.studioModuleDetail(code); setDetail({ code, data: result.data }); }
    catch (err) { toast.error(err instanceof ApiError ? err.message : "Unable to load module"); }
  };

  const asPairs = (value: unknown): Array<[string, number]> =>
    Array.isArray(value)
      ? value.map((entry) => {
          const item = entry as Record<string, unknown>;
          const keys = Object.keys(item);
          return [String(item[keys[0]] ?? "-"), Number(item[keys[1]] ?? 0)] as [string, number];
        })
      : Object.entries((value as Record<string, number>) ?? {}).map(([k, v]) => [k, Number(v)]);

  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        title="MyHRMSAdmin control center"
        description="Product catalog, APIs, services and releases — platform metadata only."
        action={<Button variant="secondary" size="xs" leadingIcon={RiRefreshLine} disabled={busy} onClick={() => void load()}>Refresh</Button>}
      >
        {error && <p className="p-5 text-body-2-regular text-text-error-primary">{error}</p>}
        <div className="flex flex-wrap gap-1 border-b border-separator-border px-5">
          {TABS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTab(item)}
              className={`px-3 py-2 text-body-2-medium capitalize ${tab === item ? "border-b-2 border-accent-500 text-text-primary" : "text-text-tertiary hover:text-text-primary"}`}
            >
              {item}
            </button>
          ))}
        </div>

        {tab === "overview" && (
          <div className="grid gap-4 p-5 md:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-2xl border border-separator-border p-4">
              <p className="mb-3 text-body-2-semibold text-text-primary">Modules by category</p>
              <Bars data={asPairs(metrics?.modules_by_category)} />
            </div>
            <div className="rounded-2xl border border-separator-border p-4">
              <p className="mb-3 text-body-2-semibold text-text-primary">APIs by service</p>
              <Bars data={asPairs(metrics?.apis_by_service)} />
            </div>
            <div className="rounded-2xl border border-separator-border p-4">
              <p className="mb-3 text-body-2-semibold text-text-primary">Tenants by plan</p>
              <Bars data={asPairs(metrics?.tenants_by_plan)} />
            </div>
            <div className="rounded-2xl border border-separator-border p-4">
              <p className="mb-3 text-body-2-semibold text-text-primary">Active organizations</p>
              <p className="text-title-1-semibold text-text-primary">{String(metrics?.active_tenants ?? 0)}</p>
            </div>
            <div className="rounded-2xl border border-separator-border p-4">
              <p className="mb-3 text-body-2-semibold text-text-primary">Service status</p>
              <Bars data={asPairs(metrics?.services_by_status)} />
            </div>
            <div className="rounded-2xl border border-separator-border p-4">
              <p className="mb-3 text-body-2-semibold text-text-primary">API request volume</p>
              <Bars data={asPairs(metrics?.api_health)} />
            </div>
          </div>
        )}

        {tab === "modules" && (
          <div className="p-5">
            <div className="mb-3 flex justify-end">
              <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={() => { setForm({}); setModuleForm(true); }}>New module</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-body-2-regular">
                <thead><tr className="text-left text-text-tertiary">
                  <th className="p-2">Module</th><th>Category</th><th>Service</th><th>Version</th><th>Lifecycle</th><th>APIs</th><th>Features</th><th>Tenants</th><th />
                </tr></thead>
                <tbody>
                  {modules.map((row) => (
                    <tr key={String(row.code)} className="border-t border-separator-border">
                      <td className="p-2"><span className="text-text-primary">{text(row, "name")}</span><br /><span className="text-caption-1-regular text-text-tertiary">{text(row, "code")}</span></td>
                      <td>{text(row, "category")}</td><td>{text(row, "backend_service")}</td>
                      <td>{text(row, "version")}</td>
                      <td><StatusBadge tone={tone(text(row, "lifecycle"))}>{text(row, "lifecycle")}</StatusBadge></td>
                      <td>{text(row, "api_count")}</td><td>{text(row, "feature_count")}</td><td>{text(row, "tenant_count")}</td>
                      <td className="flex gap-1 p-2">
                        <Button variant="ghost" size="xs" onClick={() => void openDetail(String(row.code))}>Details</Button>
                        {text(row, "lifecycle") === "draft" && text(row, "release_stage") === "-" && (
                          <Button variant="ghost" size="xs" leadingIcon={RiCodeSSlashLine}
                            onClick={() => mutate(() => api.studioGenerate(String(row.code)), "Scaffold generated.")}>Generate</Button>
                        )}
                        {text(row, "release_stage") === "generated" && (
                          <Button variant="ghost" size="xs" onClick={() => mutate(
                            () => api.studioValidate(String(row.code)), "Format and compile passed.")}>Validate</Button>
                        )}
                        {text(row, "release_stage") === "validated" && (
                          <Button variant="ghost" size="xs" onClick={() => mutate(
                            () => api.studioTestRelease(String(row.code)), "Tests passed.")}>Test</Button>
                        )}
                        {text(row, "release_stage") === "tested" && (
                          <Button variant="ghost" size="xs" onClick={() => mutate(
                            () => api.studioPublish(String(row.code)), "Module published.")}>Publish</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "apis" && (
          <div className="p-5">
            <div className="mb-3 flex justify-end">
              <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={() => { setForm({}); setApiForm(true); }}>Register API</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-body-2-regular">
                <thead><tr className="text-left text-text-tertiary">
                  <th className="p-2">Method</th><th>Path</th><th>Service</th><th>Module</th><th>Permission</th><th>Status</th><th />
                </tr></thead>
                <tbody>
                  {apis.map((row) => (
                    <tr key={String(row.id)} className="border-t border-separator-border">
                      <td className="p-2 font-medium text-text-primary">{text(row, "method")}</td>
                      <td>{text(row, "path")}</td><td>{text(row, "service")}</td>
                      <td>{text(row, "module_code")}</td><td>{text(row, "permission")}</td>
                      <td><StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge></td>
                      <td><Button variant="ghost" size="xs" onClick={() => void mutate(
                        async () => { const result = await api.studioTestApi(String(row.id), {});
                          setTestResult(result.data); }, "Request sent")}>Test</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {testResult && (
              <pre className="mt-3 overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">
                {JSON.stringify(testResult, null, 2)}
              </pre>
            )}
          </div>
        )}

        {tab === "services" && (
          <div className="overflow-x-auto p-5">
            <table className="w-full text-body-2-regular">
              <thead><tr className="text-left text-text-tertiary">
                <th className="p-2">Service</th><th>Purpose</th><th>Port</th><th>Version</th><th>APIs</th><th>Status</th>
              </tr></thead>
              <tbody>{services.map((row) => (
                <tr key={String(row.identifier)} className="border-t border-separator-border">
                  <td className="p-2 text-text-primary">{text(row, "name")}</td>
                  <td className="max-w-md truncate">{text(row, "purpose")}</td>
                  <td>{text(row, "port")}</td><td>{text(row, "version")}</td><td>{text(row, "api_count")}</td>
                  <td><StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}

        {tab === "features" && (
          <div className="p-5">
            <div className="mb-3 flex justify-end">
              <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={() => { setForm({}); setFeatureForm(true); }}>New feature</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-body-2-regular">
                <thead><tr className="text-left text-text-tertiary">
                  <th className="p-2">Feature</th><th>Module</th><th>Status</th><th>Version</th><th>Description</th>
                </tr></thead>
                <tbody>{features.map((row) => (
                  <tr key={String(row.id)} className="border-t border-separator-border">
                    <td className="p-2 text-text-primary">{text(row, "name")}</td>
                    <td>{text(row, "module_code")}</td>
                    <td><StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge></td>
                    <td>{text(row, "version")}</td><td className="max-w-md truncate">{text(row, "description")}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "schema" && (
          <div className="flex flex-col gap-3 p-5">
            <div className="flex justify-end">
              <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={() => { setForm({}); setEntityForm(true); }}>New entity</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-body-2-regular">
                <thead><tr className="text-left text-text-tertiary">
                  <th className="p-2">Entity</th><th>Module</th><th>Owner</th><th>Schema</th><th>Columns</th><th />
                </tr></thead>
                <tbody>{entities.map((row) => (
                  <tr key={String(row.id)} className="border-t border-separator-border">
                    <td className="p-2 text-text-primary">{text(row, "name")}<br /><span className="text-caption-1-regular text-text-tertiary">{text(row, "code")}</span></td>
                    <td>{text(row, "module_code")}</td><td>{text(row, "owner")}</td>
                    <td>{text(row, "target_schema")}</td><td>{text(row, "column_count")}</td>
                    <td><Button variant="ghost" size="xs" onClick={() => void openSchema(String(row.id))}>Design</Button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            {schemaDetail && (
              <div className="rounded-xl border border-separator-border p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-body-2-semibold text-text-primary">Columns</p>
                  <div className="flex gap-1">
                    <Button variant="secondary" size="xs" leadingIcon={RiAddLine} onClick={() => { setForm({}); setColumnForm(true); }}>Add column</Button>
                    <Button variant="secondary" size="xs" onClick={() => void mutate(
                      () => api.studioGenerateMigration(schemaDetail.id), "Migration generated.")}>Generate migration</Button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {schemaDetail.columns.map((column) => (
                    <span key={String(column.id)} className="rounded-lg bg-background-secondary-default px-2 py-1 text-caption-1-regular text-text-secondary">
                      {text(column, "name")}: {text(column, "data_type")}
                    </span>
                  ))}
                </div>
                <pre className="mt-3 overflow-auto rounded-lg bg-background-secondary-default p-3 text-caption-1-regular">{schemaDetail.sql}</pre>
              </div>
            )}
            {schemaMigrations.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-body-2-regular">
                  <thead><tr className="text-left text-text-tertiary">
                    <th className="p-2">Migration</th><th>Stage</th><th>Created</th><th />
                  </tr></thead>
                  <tbody>{schemaMigrations.map((row) => (
                    <tr key={String(row.id)} className="border-t border-separator-border">
                      <td className="p-2 text-text-primary">{text(row, "version")}</td>
                      <td><StatusBadge tone={tone(text(row, "stage"))}>{text(row, "stage")}</StatusBadge></td>
                      <td>{text(row, "created_at").slice(0, 16)}</td>
                      <td>
                        {text(row, "stage") === "generated" && (
                          <div className="flex items-center gap-1">
                            <Select
                              label="Target"
                              selectedKey={applyTarget}
                              onSelectionChange={(key) => setApplyTarget(key === "tenant" ? "tenant" : "platform")}
                            >
                              <SelectItem id="platform" textValue="platform">Platform</SelectItem>
                              <SelectItem id="tenant" textValue="tenant">Tenant</SelectItem>
                            </Select>
                            {applyTarget === "tenant" && (
                              <Select
                                label="Tenant"
                                selectedKey={applyTenantId || null}
                                onSelectionChange={(key) => setApplyTenantId(String(key ?? ""))}
                              >
                                {orgs.map((o) => (
                                  <SelectItem key={String(o.id)} id={String(o.id)} textValue={String(o.name ?? o.id)}>
                                    {String(o.name ?? o.id)}
                                  </SelectItem>
                                ))}
                              </Select>
                            )}
                            <Button variant="ghost" size="xs" onClick={() => void mutate(
                              () => api.studioApplyMigration(String(row.id), applyTarget === "tenant" && applyTenantId ? { target: "tenant", tenant_id: applyTenantId } : { target: "platform" }),
                              "Migration applied.")}>Apply</Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === "billing" && (
          <div className="flex flex-col gap-4 p-5">
            <div className="flex justify-end">
              <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={() => { setForm({}); setPlanForm(true); }}>New plan</Button>
            </div>
            <div>
              <p className="mb-2 text-body-2-semibold text-text-primary">Plans</p>
              <div className="overflow-x-auto">
                <table className="w-full text-body-2-regular">
                  <thead><tr className="text-left text-text-tertiary">
                    <th className="p-2">Plan</th><th>Price</th><th>Modules</th><th />
                  </tr></thead>
                  <tbody>{plans.map((row) => (
                    <tr key={String(row.code)} className="border-t border-separator-border">
                      <td className="p-2 text-text-primary">{text(row, "name")}<br /><span className="text-caption-1-regular text-text-tertiary">{text(row, "code")}</span></td>
                      <td>{text(row, "price_cents")}</td><td>{text(row, "module_count")}</td>
                      <td><Button variant="ghost" size="xs" onClick={() => void openPlan(String(row.code))}>Modules</Button></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
            {planDetail && (
              <div className="rounded-xl border border-separator-border p-3">
                <p className="mb-2 text-body-2-semibold text-text-primary">{planDetail.code} modules</p>
                <div className="flex flex-wrap gap-2">
                  {planDetail.modules.map((row) => (
                    <label key={String(row.module_code)} className="flex items-center gap-2 rounded-lg bg-background-secondary-default px-2 py-1 text-caption-1-regular">
                      <input type="checkbox" checked={row.enabled === true || row.enabled === "true"}
                        onChange={(event) => setPlanDetail((state) => state && ({
                          ...state,
                          modules: state.modules.map((item) => item.module_code === row.module_code
                            ? { ...item, enabled: event.target.checked } : item),
                        }))} />
                      {text(row, "name")}
                    </label>
                  ))}
                </div>
                <Button variant="primary" size="xs" className="mt-3" onClick={() => void savePlanModules()}>Save modules</Button>
              </div>
            )}
            <div>
              <p className="mb-2 text-body-2-semibold text-text-primary">Tenant subscriptions</p>
              <div className="overflow-x-auto">
                <table className="w-full text-body-2-regular">
                  <thead><tr className="text-left text-text-tertiary">
                    <th className="p-2">Organization</th><th>Plan</th><th>Status</th><th />
                  </tr></thead>
                  <tbody>{subscriptions.map((row) => (
                    <tr key={String(row.tenant_id)} className="border-t border-separator-border">
                      <td className="p-2 text-text-primary">{text(row, "organisation")}</td>
                      <td>{text(row, "plan")}</td>
                      <td><StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge></td>
                      <td><Button variant="ghost" size="xs" onClick={() => void mutate(
                        () => api.studioSyncEntitlements(String(row.tenant_id)), "Entitlements synchronised.")}>Sync entitlements</Button></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
            <div>
              <p className="mb-2 text-body-2-semibold text-text-primary">Invoices</p>
              <div className="overflow-x-auto">
                <table className="w-full text-body-2-regular">
                  <thead><tr className="text-left text-text-tertiary">
                    <th className="p-2">Organization</th><th>Plan</th><th>Amount</th><th>Status</th><th>Created</th>
                  </tr></thead>
                  <tbody>{invoices.map((row) => (
                    <tr key={String(row.id)} className="border-t border-separator-border">
                      <td className="p-2 text-text-primary">{text(row, "organisation")}</td>
                      <td>{text(row, "plan")}</td><td>{text(row, "amount")} {text(row, "currency")}</td>
                      <td><StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge></td>
                      <td>{text(row, "created_at").slice(0, 16)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === "integrations" && (
          <div className="flex flex-col gap-3 p-5">
            <div className="flex justify-end">
              <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={() => { setForm({}); setIntegrationForm(true); }}>New integration</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-body-2-regular">
                <thead><tr className="text-left text-text-tertiary">
                  <th className="p-2">Integration</th><th>Endpoint</th><th>Kind</th><th>Status</th><th />
                </tr></thead>
                <tbody>{integrations.map((row) => (
                  <tr key={String(row.id)} className="border-t border-separator-border">
                    <td className="p-2 text-text-primary">{text(row, "name")}<br /><span className="text-caption-1-regular text-text-tertiary">{text(row, "code")}</span></td>
                    <td className="max-w-sm truncate">{text(row, "endpoint")}</td>
                    <td>{text(row, "kind")}</td>
                    <td><StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge></td>
                    <td className="flex gap-1 p-2">
                      <Button variant="ghost" size="xs" onClick={() => void mutate(
                        () => api.studioTestIntegration(String(row.id)), "Signed test event sent.")}>Test</Button>
                      <Button variant="ghost" size="xs" onClick={() => void openDeliveries(String(row.id))}>Deliveries</Button>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            {deliveries && (
              <div className="rounded-xl border border-separator-border p-3">
                <p className="mb-2 text-body-2-semibold text-text-primary">Recent deliveries</p>
                {deliveries.rows.length === 0 ? (
                  <p className="text-body-2-regular text-text-tertiary">No deliveries yet.</p>
                ) : (
                  <table className="w-full text-body-2-regular">
                    <thead><tr className="text-left text-text-tertiary">
                      <th className="p-2">Event</th><th>Status</th><th>HTTP</th><th>Duration</th><th>Time</th>
                    </tr></thead>
                    <tbody>{deliveries.rows.map((row) => (
                      <tr key={String(row.id)} className="border-t border-separator-border">
                        <td className="p-2">{text(row, "event")}</td>
                        <td><StatusBadge tone={text(row, "status") === "delivered" ? "success" : "danger"}>{text(row, "status")}</StatusBadge></td>
                        <td>{text(row, "status_code")}</td><td>{text(row, "duration_ms")} ms</td>
                        <td>{text(row, "created_at").slice(0, 16)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "releases" && (
          <div className="overflow-x-auto p-5">
            <table className="w-full text-body-2-regular">
              <thead><tr className="text-left text-text-tertiary">
                <th className="p-2">Module</th><th>Version</th><th>Stage</th><th>Notes</th><th>Created</th>
              </tr></thead>
              <tbody>{releases.map((row) => (
                <tr key={String(row.id)} className="border-t border-separator-border">
                  <td className="p-2 text-text-primary">{text(row, "module_code")}</td>
                  <td>{text(row, "version")}</td>
                  <td><StatusBadge tone={tone(text(row, "stage"))}>{text(row, "stage")}</StatusBadge></td>
                  <td className="max-w-md truncate">{text(row, "notes")}</td>
                  <td>{text(row, "created_at").slice(0, 16)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <Modal size="md" isOpen={integrationForm} onOpenChange={setIntegrationForm}>
        <ModalHeader title="New integration" description="Secrets are encrypted at rest and never returned to the browser." />
        <ModalBody className="flex flex-col gap-3 py-2">
          {(["code", "name", "endpoint", "secret"] as const).map((key) => (
            <Input key={key} label={key} type={key === "secret" ? "password" : undefined}
              value={form[key] ?? ""} onChange={(value) => setForm((state) => ({ ...state, [key]: value }))} />
          ))}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setIntegrationForm(false)}>Cancel</Button>
          <Button variant="primary" size="small" disabled={!form.code?.trim() || !form.name?.trim() || !form.endpoint?.trim()} onClick={() => void submitIntegration()}>Register</Button>
        </ModalFooter>
      </Modal>

      <Modal size="md" isOpen={entityForm} onOpenChange={setEntityForm}>
        <ModalHeader title="New entity" description="Tenant entities live in each tenant database; platform entities in admin_hrms." />
        <ModalBody className="flex flex-col gap-3 py-2">
          {(["code", "name", "module_code", "owner", "target_schema"] as const).map((key) => (
            <Input key={key} label={key.replace(/_/g, " ")} value={form[key] ?? ""}
              onChange={(value) => setForm((state) => ({ ...state, [key]: value }))} />
          ))}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setEntityForm(false)}>Cancel</Button>
          <Button variant="primary" size="small" disabled={!form.code?.trim() || !form.name?.trim()} onClick={() => void submitEntity()}>Create</Button>
        </ModalFooter>
      </Modal>

      <Modal size="md" isOpen={columnForm} onOpenChange={setColumnForm}>
        <ModalHeader title="Add column" description="Identifier and type are validated before DDL generation." />
        <ModalBody className="flex flex-col gap-3 py-2">
          <Input label="name" value={form.name ?? ""} onChange={(value) => setForm((state) => ({ ...state, name: value }))} />
          <Input label="data type" value={form.data_type ?? ""} onChange={(value) => setForm((state) => ({ ...state, data_type: value }))} />
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setColumnForm(false)}>Cancel</Button>
          <Button variant="primary" size="small" disabled={!form.name?.trim() || !form.data_type?.trim()} onClick={() => void submitColumn()}>Add</Button>
        </ModalFooter>
      </Modal>

      <Modal size="md" isOpen={planForm} onOpenChange={setPlanForm}>
        <ModalHeader title="New plan" description="Assign modules to the plan, then sync tenant entitlements." />
        <ModalBody className="flex flex-col gap-3 py-2">
          {(["code", "name", "description", "price_cents"] as const).map((key) => (
            <Input key={key} label={key.replace(/_/g, " ")} value={form[key] ?? ""}
              onChange={(value) => setForm((state) => ({ ...state, [key]: value }))} />
          ))}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setPlanForm(false)}>Cancel</Button>
          <Button variant="primary" size="small" disabled={!form.code?.trim() || !form.name?.trim()} onClick={() => void submitPlan()}>Create</Button>
        </ModalFooter>
      </Modal>

      <Modal size="md" isOpen={moduleForm} onOpenChange={setModuleForm}>
        <ModalHeader title="Create module" description="Starts as draft. Generate scaffolding, validate it, then publish." />
        <ModalBody className="flex flex-col gap-3 py-2">
          {(["code", "name", "description", "category", "icon", "frontend_route", "backend_service", "api_namespace"] as const).map((key) => (
            <Input key={key} label={key.replace(/_/g, " ")} value={form[key] ?? ""}
              onChange={(value) => setForm((state) => ({ ...state, [key]: value }))} />
          ))}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setModuleForm(false)}>Cancel</Button>
          <Button variant="primary" size="small" disabled={!form.code?.trim() || !form.name?.trim()} onClick={() => void submitModule()}>Create draft</Button>
        </ModalFooter>
      </Modal>

      <Modal size="md" isOpen={apiForm} onOpenChange={setApiForm}>
        <ModalHeader title="Register API" description="Definition only — implementation lives in the owning service." />
        <ModalBody className="flex flex-col gap-3 py-2">
          {(["identifier", "name", "method", "path", "service", "module_code", "permission", "description"] as const).map((key) => (
            <Input key={key} label={key.replace(/_/g, " ")} value={form[key] ?? ""}
              onChange={(value) => setForm((state) => ({ ...state, [key]: value }))} />
          ))}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setApiForm(false)}>Cancel</Button>
          <Button variant="primary" size="small" disabled={!form.identifier?.trim() || !form.path?.trim() || !form.service?.trim()} onClick={() => void submitApi()}>Register</Button>
        </ModalFooter>
      </Modal>

      <Modal size="md" isOpen={featureForm} onOpenChange={setFeatureForm}>
        <ModalHeader title="Create feature" description="Feature flags are evaluated server-side per tenant." />
        <ModalBody className="flex flex-col gap-3 py-2">
          {(["code", "module_code", "name", "description"] as const).map((key) => (
            <Input key={key} label={key.replace(/_/g, " ")} value={form[key] ?? ""}
              onChange={(value) => setForm((state) => ({ ...state, [key]: value }))} />
          ))}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setFeatureForm(false)}>Cancel</Button>
          <Button variant="primary" size="small" disabled={!form.code?.trim() || !form.module_code?.trim() || !form.name?.trim()} onClick={() => void submitFeature()}>Create</Button>
        </ModalFooter>
      </Modal>

      <Modal size="lg" isOpen={detail !== null} onOpenChange={(open) => !open && setDetail(null)}>
        <ModalHeader title={`${detail?.code} module`} description="Dependencies, APIs, features and tenant assignments." />
        <ModalBody className="py-2">
          {detail && <pre className="overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">
            {JSON.stringify(detail.data, null, 2)}
          </pre>}
        </ModalBody>
        <ModalFooter>
          <Button variant="primary" size="small" onClick={() => setDetail(null)}>Close</Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
