"use client";

import { useCallback, useEffect, useState } from "react";
import { RiRefreshLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { api, ApiError } from "@workspace/api-client/client";

import { BillingPanel } from "./studio/billing-panel";
import { IntegrationsPanel } from "./studio/integrations-panel";
import { ApisPanel, ModulesPanel } from "./studio/modules-panel";
import { OverviewPanel } from "./studio/overview-panel";
import { FeaturesPanel, ReleasesPanel, ServicesPanel } from "./studio/registry-panels";
import { SchemaPanel } from "./studio/schema-panel";
import { ModuleDetailModal, StudioForms } from "./studio/studio-forms";
import type { Row } from "./studio/studio-ui";

const TABS = ["overview", "modules", "apis", "services", "features", "schema", "billing", "integrations", "releases"] as const;
export type StudioTab = (typeof TABS)[number];

const TAB_LABELS: Record<StudioTab, string> = {
  overview: "Overview",
  modules: "Modules",
  apis: "APIs",
  services: "Services",
  features: "Features",
  schema: "Schema",
  billing: "Billing",
  integrations: "Integrations",
  releases: "Releases",
};

export function PlatformControlCenter({ initialTab = "modules" }: { initialTab?: StudioTab }) {
  const [tab, setTab] = useState<StudioTab>(initialTab);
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
        api.studioModules(),
        api.studioApis(),
        api.studioServices(),
        api.studioFeatures(),
        api.studioReleases(),
        api.studioMetrics(),
        api.studioEntities(),
        api.studioSchemaMigrations(),
        api.studioPlans(),
        api.platformSubscriptions(),
        api.platformInvoices(),
        api.studioIntegrations(),
        api.platformOrganizations(),
      ]);
      setModules(m.data);
      setApis(a.data);
      setServices(s.data);
      setFeatures(f.data);
      setReleases(r.data);
      setMetrics(x.data);
      setEntities(en.data);
      setSchemaMigrations(sm.data);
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

  useEffect(() => {
    void load();
  }, [load]);

  const mutate = async (action: () => Promise<unknown>, message: string): Promise<boolean> => {
    try {
      await action();
      toast.success(message);
      await load();
      return true;
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : `${message} failed`);
      return false;
    }
  };

  const setField = (key: string, value: string) =>
    setForm((state) => ({ ...state, [key]: value }));

  const openSchema = async (id: string) => {
    try {
      const [columns, preview] = await Promise.all([api.studioColumns(id), api.studioPreviewEntity(id)]);
      setSchemaDetail({ id, columns: columns.data, sql: preview.data.sql });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Unable to load entity");
    }
  };

  const submitModule = () =>
    mutate(
      () =>
        api.studioCreateModule({
          code: form.code?.trim(),
          name: form.name?.trim(),
          description: form.description ?? "",
          category: form.category || "Custom Modules",
          icon: form.icon || "ri-app-store-line",
          module_type: "domain",
          frontend_route: form.frontend_route || `/${form.code}`,
          backend_service: form.backend_service || "organization",
          api_namespace: form.api_namespace || `/api/v1/${form.code}`,
          db_ownership: "tenant",
          dependencies: [],
          permissions: [],
          version: "0.1.0",
        }),
      "Module created as draft.",
    ).then((ok) => {
      if (ok) setModuleForm(false);
    });

  const submitApi = () =>
    mutate(
      () =>
        api.studioCreateApi({
          identifier: form.identifier?.trim(),
          name: form.name?.trim(),
          method: form.method || "GET",
          path: form.path?.trim(),
          service: form.service?.trim(),
          module_code: form.module_code || null,
          description: form.description ?? "",
          auth_required: true,
          tenant_scope: "tenant",
        }),
      "API definition registered.",
    ).then((ok) => {
      if (ok) setApiForm(false);
    });

  const submitFeature = () =>
    mutate(
      () =>
        api.studioCreateFeature({
          code: form.code?.trim(),
          module_code: form.module_code?.trim(),
          name: form.name?.trim(),
          description: form.description ?? "",
          dependencies: [],
          version: "1.0.0",
        }),
      "Feature created.",
    ).then((ok) => {
      if (ok) setFeatureForm(false);
    });

  const submitEntity = () =>
    mutate(
      () =>
        api.studioCreateEntity({
          code: form.code?.trim(),
          name: form.name?.trim(),
          module_code: form.module_code || null,
          owner: form.owner || "tenant",
          target_schema: form.target_schema || "app",
          description: form.description ?? "",
          version: "1.0.0",
        }),
      "Entity created as draft.",
    ).then((ok) => {
      if (ok) setEntityForm(false);
    });

  const submitColumn = async () => {
    if (!schemaDetail) return;
    const ok = await mutate(
      () =>
        api.studioAddColumn(schemaDetail.id, {
          name: form.name?.trim(),
          data_type: form.data_type || "text",
          nullable: true,
          primary_key: false,
          is_unique: false,
          indexed: false,
          position: 0,
        }),
      "Column added.",
    );
    if (!ok) return;
    setColumnForm(false);
    await openSchema(schemaDetail.id);
  };

  const submitPlan = () =>
    mutate(
      () =>
        api.studioCreatePlan({
          code: form.code?.trim(),
          name: form.name?.trim(),
          description: form.description ?? "",
          price_cents: Number(form.price_cents ?? 0),
          currency: "INR",
          interval: "month",
        }),
      "Plan created.",
    ).then((ok) => {
      if (ok) setPlanForm(false);
    });

  const openPlan = async (code: string) => {
    try {
      const result = await api.studioPlanModules(code);
      setPlanDetail({ code, modules: result.data });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Unable to load plan");
    }
  };

  const submitIntegration = () =>
    mutate(
      () =>
        api.studioCreateIntegration({
          code: form.code?.trim(),
          name: form.name?.trim(),
          endpoint: form.endpoint?.trim(),
          kind: "webhook",
          secret: form.secret || null,
          config: {},
        }),
      "Integration registered.",
    ).then((ok) => {
      if (ok) setIntegrationForm(false);
    });

  const openDeliveries = async (id: string) => {
    try {
      const result = await api.studioIntegrationDeliveries(id);
      setDeliveries({ id, rows: result.data });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Unable to load deliveries");
    }
  };

  const savePlanModules = async () => {
    if (!planDetail) return;
    const selected = planDetail.modules
      .filter((row) => row.enabled === true || row.enabled === "true")
      .map((row) => String(row.module_code));
    await mutate(() => api.studioSetPlanModules(planDetail.code, selected), "Plan modules saved.");
  };

  const togglePlanModule = (moduleCode: unknown, enabled: boolean) =>
    setPlanDetail(
      (state) =>
        state && {
          ...state,
          modules: state.modules.map((item) =>
            item.module_code === moduleCode ? { ...item, enabled } : item,
          ),
        },
    );

  const openDetail = async (code: string) => {
    try {
      const result = await api.studioModuleDetail(code);
      setDetail({ code, data: result.data });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Unable to load module");
    }
  };

  const openForm = (setter: (open: boolean) => void) => () => {
    setForm({});
    setter(true);
  };

  return (
    <div className="flex flex-col gap-6">
      <SectionCard
        title="Studio"
        description="Product catalog, APIs, services and releases. Platform metadata only."
        action={
          <Button
            variant="secondary"
            size="xs"
            leadingIcon={RiRefreshLine}
            disabled={busy}
            onClick={() => void load()}
          >
            Refresh
          </Button>
        }
      >
        {error && (
          <div className="flex flex-wrap items-center gap-3 px-5 py-4">
            <p role="alert" className="text-body-2-regular text-text-error-primary">
              {error}
            </p>
            <Button variant="secondary" size="xs" disabled={busy} onClick={() => void load()}>
              Retry
            </Button>
          </div>
        )}
        <Tabs
          selectedKey={tab}
          onSelectionChange={(key) => setTab(key as StudioTab)}
          aria-label="Studio sections"
        >
          <TabList className="px-5">
            {TABS.map((item) => (
              <Tab key={item} id={item}>
                {TAB_LABELS[item]}
              </Tab>
            ))}
          </TabList>

          <TabPanel id="overview">
            <OverviewPanel metrics={metrics} />
          </TabPanel>
          <TabPanel id="modules">
            <ModulesPanel
              modules={modules}
              mutate={mutate}
              onNew={openForm(setModuleForm)}
              onDetail={(code) => void openDetail(code)}
            />
          </TabPanel>
          <TabPanel id="apis">
            <ApisPanel
              apis={apis}
              mutate={mutate}
              onNew={openForm(setApiForm)}
              onTestResult={setTestResult}
              testResult={testResult}
            />
          </TabPanel>
          <TabPanel id="services">
            <ServicesPanel services={services} mutate={mutate} />
          </TabPanel>
          <TabPanel id="features">
            <FeaturesPanel features={features} onNew={openForm(setFeatureForm)} mutate={mutate} />
          </TabPanel>
          <TabPanel id="schema">
            <SchemaPanel
              entities={entities}
              schemaMigrations={schemaMigrations}
              schemaDetail={schemaDetail}
              orgs={orgs}
              mutate={mutate}
              onNewEntity={openForm(setEntityForm)}
              onAddColumn={openForm(setColumnForm)}
              onOpenSchema={(id) => void openSchema(id)}
            />
          </TabPanel>
          <TabPanel id="billing">
            <BillingPanel
              plans={plans}
              planDetail={planDetail}
              subscriptions={subscriptions}
              invoices={invoices}
              mutate={mutate}
              onNewPlan={openForm(setPlanForm)}
              onOpenPlan={(code) => void openPlan(code)}
              onToggleModule={togglePlanModule}
              onSavePlanModules={() => void savePlanModules()}
            />
          </TabPanel>
          <TabPanel id="integrations">
            <IntegrationsPanel
              integrations={integrations}
              deliveries={deliveries}
              mutate={mutate}
              onNew={openForm(setIntegrationForm)}
              onDeliveries={(id) => void openDeliveries(id)}
            />
          </TabPanel>
          <TabPanel id="releases">
            <ReleasesPanel releases={releases} />
          </TabPanel>
        </Tabs>
      </SectionCard>

      <StudioForms
        form={form}
        onChange={setField}
        integrationOpen={integrationForm}
        setIntegrationOpen={setIntegrationForm}
        entityOpen={entityForm}
        setEntityOpen={setEntityForm}
        columnOpen={columnForm}
        setColumnOpen={setColumnForm}
        planOpen={planForm}
        setPlanOpen={setPlanForm}
        moduleOpen={moduleForm}
        setModuleOpen={setModuleForm}
        apiOpen={apiForm}
        setApiOpen={setApiForm}
        featureOpen={featureForm}
        setFeatureOpen={setFeatureForm}
        onSubmitIntegration={() => void submitIntegration()}
        onSubmitEntity={() => void submitEntity()}
        onSubmitColumn={() => void submitColumn()}
        onSubmitPlan={() => void submitPlan()}
        onSubmitModule={() => void submitModule()}
        onSubmitApi={() => void submitApi()}
        onSubmitFeature={() => void submitFeature()}
      />
      <ModuleDetailModal detail={detail} onClose={() => setDetail(null)} />
    </div>
  );
}
