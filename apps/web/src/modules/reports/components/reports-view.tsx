"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiBarChartLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { toast } from "@workspace/ui/components/base/toast/toast";
import type { DashboardRow, ReportResultRow, SavedReportRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useDashboards, useSavedReports } from "@workspace/api-client/hooks";

const PRESETS = [
  "employees_by_status",
  "employees_by_department",
  "hires_by_month",
  "leave_by_type",
  "open_tickets_by_priority",
];

/** "employees_by_status" -> "Employees by status". */
function humanize(value: string): string {
  const text = value.replaceAll("_", " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function ResultTable({ title, rows }: { title: string; rows: ReportResultRow[] }) {
  const columns: DataTableColumn<ReportResultRow & { _key: string }>[] = [
    { id: "label", header: "Label", isRowHeader: true, cell: (row) => row.label },
    { id: "value", header: "Value", cell: (row) => String(row.value) },
  ];
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-title-3-semibold text-text-primary">{humanize(title)}</h3>
      <DataTable
        aria-label={humanize(title)}
        columns={columns}
        rows={rows.map((row, index) => ({ ...row, _key: `${row.label}-${index}` }))}
        rowId={(row) => row._key}
        empty={<EmptyState icon={RiBarChartLine} title="No data" body="No rows for this dataset yet." />}
      />
    </div>
  );
}

export function ReportsView() {
  const queryClient = useQueryClient();
  const saved = useSavedReports();
  const dashboards = useDashboards();

  const [error, setError] = useState<string | null>(null);
  const [preset, setPreset] = useState(PRESETS[0]);
  const [result, setResult] = useState<ReportResultRow[] | null>(null);
  const [resultTitle, setResultTitle] = useState("");
  const [reportName, setReportName] = useState("");
  const [dashboardName, setDashboardName] = useState("");
  const [widgetDrafts, setWidgetDrafts] = useState<Array<{ preset: string; title: string }>>([
    { preset: "employees_by_status", title: "Headcount by status" },
  ]);
  const [openDashboard, setOpenDashboard] = useState<string | null>(null);

  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const runPreset = useMutation({
    mutationFn: () => api.executeReport({ preset }),
    onSuccess: (res) => { setResult(res.data.rows); setResultTitle(preset); setError(null); },
    onError: (err) => fail(err, "Report execution failed"),
  });

  const save = useMutation({
    mutationFn: () => api.saveReport({ name: reportName, preset }),
    onSuccess: () => { setReportName(""); setError(null); toast.success("Report saved."); void queryClient.invalidateQueries({ queryKey: ["reports"] }); },
    onError: (err) => fail(err, "Unable to save report"),
  });

  const runSaved = useMutation({
    mutationFn: (row: SavedReportRow) => api.executeSavedReport(row.id),
    onSuccess: (res, row) => { setResult(res.data.rows); setResultTitle(row.name); setError(null); },
    onError: (err) => fail(err, "Report execution failed"),
  });

  const updateWidget = (index: number, patch: Partial<{ preset: string; title: string }>) =>
    setWidgetDrafts((prev) => prev.map((w, i) => (i === index ? { ...w, ...patch } : w)));

  const createDashboard = useMutation({
    mutationFn: () =>
      api.createDashboard({
        name: dashboardName,
        widgets: widgetDrafts.map((w) => ({ preset: w.preset, title: w.title.trim() || w.preset })),
      }),
    onSuccess: () => { setDashboardName(""); setError(null); toast.success("Dashboard created."); void queryClient.invalidateQueries({ queryKey: ["reports"] }); },
    onError: (err) => fail(err, "Unable to create dashboard"),
  });

  const executeDashboard = useMutation({
    mutationFn: (row: DashboardRow) => api.executeDashboard(row.id),
    onSuccess: (res, row) => {
      setOpenDashboard(row.id);
      setWidgetsResult(res.data.widgets);
      setError(null);
    },
    onError: (err) => fail(err, "Dashboard execution failed"),
  });
  const [widgetsResult, setWidgetsResult] = useState<Array<{ title: string; preset: string; rows: ReportResultRow[] }> | null>(null);

  const savedColumns: DataTableColumn<SavedReportRow>[] = [
    { id: "name", header: "Report", isRowHeader: true, cell: (row) => row.name },
    { id: "preset", header: "Preset", cell: (row) => humanize(row.preset) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button variant="ghost" size="xs" disabled={runSaved.isPending} onClick={() => runSaved.mutate(row)}>
          Run
        </Button>
      ),
    },
  ];

  const dashboardColumns: DataTableColumn<DashboardRow>[] = [
    { id: "name", header: "Dashboard", isRowHeader: true, cell: (row) => row.name },
    { id: "widgets", header: "Widgets", cell: (row) => `${row.widgets.length}` },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button variant="ghost" size="xs" disabled={executeDashboard.isPending} onClick={() => executeDashboard.mutate(row)}>
          Open
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Reports & dashboards"
        description="Saved reports over fixed, tenant-scoped datasets; presets run server-side queries only."
      />
      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}

      <Tabs aria-label="Report views">
        <TabList>
          <Tab id="reports">Reports</Tab>
          <Tab id="dashboards">Dashboards</Tab>
        </TabList>

        <TabPanel id="reports" className="mt-4">
          <div className="flex flex-col gap-6">
            <SectionCard title="Run a report" description="Pick a preset, run it, then save it for reuse.">
              <div className="flex flex-wrap items-end gap-3 p-5">
                <Select label="Preset" selectedKey={preset} onSelectionChange={(key) => setPreset(String(key))} className="w-64">
                  {PRESETS.map((p) => (
                    <SelectItem key={p} id={p}>{humanize(p)}</SelectItem>
                  ))}
                </Select>
                <Button variant="primary" size="small" disabled={runPreset.isPending} onClick={() => runPreset.mutate()}>
                  {runPreset.isPending ? "Running…" : "Run report"}
                </Button>
                <div className="flex items-end gap-2">
                  <Input label="Save as" value={reportName} onChange={setReportName} placeholder="Monthly headcount" className="w-56" />
                  <Button variant="secondary" size="small" disabled={!reportName.trim() || save.isPending} onClick={() => save.mutate()}>
                    {save.isPending ? "Saving…" : "Save"}
                  </Button>
                </div>
              </div>
            </SectionCard>

            {result && <ResultTable title={resultTitle} rows={result} />}

            <DataTable
              aria-label="Saved reports"
              columns={savedColumns}
              rows={saved.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={saved.isLoading}
              error={saved.isError ? <ErrorState message="Unable to load saved reports" retry={<Button variant="secondary" size="small" onClick={() => saved.refetch()}>Try again</Button>} /> : undefined}
              empty={<EmptyState icon={RiBarChartLine} title="No saved reports" body="Run a preset above and save it for reuse." />}
            />
          </div>
        </TabPanel>

        <TabPanel id="dashboards" className="mt-4">
          <div className="flex flex-col gap-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-title-3-semibold text-text-primary">Dashboards</h2>
                <p className="text-body-2-regular text-text-secondary">Combine report presets into one view.</p>
              </div>
              <DrawerTrigger>
                <Button variant="primary" size="small" leadingIcon={RiAddLine}>New dashboard</Button>
                <Drawer placement="end" size="lg" aria-label="New dashboard">
                  <DrawerHeader title="New dashboard" description="Pick report presets as widgets." />
                  <DrawerBody className="flex flex-col gap-4 py-2">
                    <Input label="Name" value={dashboardName} onChange={setDashboardName} />
                    <div className="flex flex-col gap-3">
                      {widgetDrafts.map((widget, index) => (
                        <div key={index} className="flex flex-wrap items-end gap-2">
                          <Select label="Preset" selectedKey={widget.preset} onSelectionChange={(key) => updateWidget(index, { preset: String(key) })} className="w-52">
                            {PRESETS.map((p) => (
                              <SelectItem key={p} id={p}>{humanize(p)}</SelectItem>
                            ))}
                          </Select>
                          <Input label="Widget title" value={widget.title} onChange={(v) => updateWidget(index, { title: v })} />
                          <Button
                            variant="danger"
                            size="xs"
                            disabled={widgetDrafts.length === 1}
                            onClick={() => setWidgetDrafts((prev) => prev.filter((_, i) => i !== index))}
                          >
                            Remove
                          </Button>
                        </div>
                      ))}
                      <div>
                        <Button
                          variant="secondary"
                          size="small"
                          leadingIcon={RiAddLine}
                          disabled={widgetDrafts.length >= 12}
                          onClick={() => setWidgetDrafts((prev) => [...prev, { preset: PRESETS[0], title: "" }])}
                        >
                          Add widget
                        </Button>
                      </div>
                    </div>
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </DrawerBody>
                  <DrawerFooter>
                    <Button variant="primary" disabled={!dashboardName.trim() || widgetDrafts.length === 0 || createDashboard.isPending} onClick={() => createDashboard.mutate()}>
                      {createDashboard.isPending ? "Creating…" : "Create dashboard"}
                    </Button>
                  </DrawerFooter>
                </Drawer>
              </DrawerTrigger>
            </div>

            <DataTable
              aria-label="Dashboards"
              columns={dashboardColumns}
              rows={dashboards.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={dashboards.isLoading}
              error={dashboards.isError ? <ErrorState message="Unable to load dashboards" retry={<Button variant="secondary" size="small" onClick={() => dashboards.refetch()}>Try again</Button>} /> : undefined}
              empty={<EmptyState icon={RiBarChartLine} title="No dashboards" body="Combine report presets into a dashboard." />}
            />

            {widgetsResult && openDashboard && (
              <div className="grid gap-6 lg:grid-cols-2">
                {widgetsResult.map((widget) => (
                  <ResultTable key={widget.preset + widget.title} title={widget.title} rows={widget.rows} />
                ))}
              </div>
            )}
          </div>
        </TabPanel>
      </Tabs>
    </div>
  );
}
