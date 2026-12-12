"use client";

import { Bars, asPairs, type Row } from "./studio-ui";

export function OverviewPanel({ metrics }: { metrics: Row | null }) {
  return (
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
  );
}
