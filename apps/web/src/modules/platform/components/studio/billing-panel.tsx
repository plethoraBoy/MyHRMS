"use client";

import { RiAddLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api } from "@workspace/api-client/client";

import { StudioTable, text, tone, type Row, type StudioMutate } from "./studio-ui";

export function BillingPanel({
  plans,
  planDetail,
  subscriptions,
  invoices,
  mutate,
  onNewPlan,
  onOpenPlan,
  onToggleModule,
  onSavePlanModules,
}: {
  plans: Row[];
  planDetail: { code: string; modules: Row[] } | null;
  subscriptions: Row[];
  invoices: Row[];
  mutate: StudioMutate;
  onNewPlan: () => void;
  onOpenPlan: (code: string) => void;
  onToggleModule: (moduleCode: unknown, enabled: boolean) => void;
  onSavePlanModules: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 p-5">
      <div className="flex justify-end">
        <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={onNewPlan}>
          New plan
        </Button>
      </div>

      <div>
        <p className="mb-2 text-body-2-semibold text-text-primary">Plans</p>
        <StudioTable headers={["Plan", "Price", "Modules", ""]}>
          {plans.map((row) => (
            <tr key={String(row.code)} className="border-t border-separator-border">
              <td className="p-2 text-text-primary">
                {text(row, "name")}
                <br />
                <span className="text-caption-1-regular text-text-tertiary">{text(row, "code")}</span>
              </td>
              <td>{text(row, "price_cents")}</td>
              <td>{text(row, "module_count")}</td>
              <td>
                <Button variant="ghost" size="xs" onClick={() => onOpenPlan(String(row.code))}>
                  Modules
                </Button>
              </td>
            </tr>
          ))}
        </StudioTable>
      </div>

      {planDetail && (
        <div className="rounded-xl border border-separator-border p-3">
          <p className="mb-2 text-body-2-semibold text-text-primary">{planDetail.code} modules</p>
          <div className="flex flex-wrap gap-2">
            {planDetail.modules.map((row) => (
              <Checkbox
                key={String(row.module_code)}
                size="sm"
                className="rounded-lg bg-background-secondary-default px-2 py-1"
                isSelected={row.enabled === true || row.enabled === "true"}
                onChange={(enabled) => onToggleModule(row.module_code, enabled)}
              >
                {text(row, "name")}
              </Checkbox>
            ))}
          </div>
          <Button variant="primary" size="xs" className="mt-3" onClick={onSavePlanModules}>
            Save modules
          </Button>
        </div>
      )}

      <div>
        <p className="mb-2 text-body-2-semibold text-text-primary">Tenant subscriptions</p>
        <StudioTable headers={["Organization", "Plan", "Status", ""]}>
          {subscriptions.map((row) => (
            <tr key={String(row.tenant_id)} className="border-t border-separator-border">
              <td className="p-2 text-text-primary">{text(row, "organisation")}</td>
              <td>{text(row, "plan")}</td>
              <td>
                <StatusBadge tone={tone(text(row, "status"))}>
                  <span className="capitalize">{text(row, "status")}</span>
                </StatusBadge>
              </td>
              <td>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    void mutate(
                      () => api.studioSyncEntitlements(String(row.tenant_id)),
                      "Entitlements synchronised.",
                    )
                  }
                >
                  Sync entitlements
                </Button>
              </td>
            </tr>
          ))}
        </StudioTable>
      </div>

      <div>
        <p className="mb-2 text-body-2-semibold text-text-primary">Invoices</p>
        <StudioTable headers={["Organization", "Plan", "Amount", "Status", "Created"]}>
          {invoices.map((row) => (
            <tr key={String(row.id)} className="border-t border-separator-border">
              <td className="p-2 text-text-primary">{text(row, "organisation")}</td>
              <td>{text(row, "plan")}</td>
              <td>
                {text(row, "amount")} {text(row, "currency")}
              </td>
              <td>
                <StatusBadge tone={tone(text(row, "status"))}>
                  <span className="capitalize">{text(row, "status")}</span>
                </StatusBadge>
              </td>
              <td>{text(row, "created_at").slice(0, 16)}</td>
            </tr>
          ))}
        </StudioTable>
      </div>
    </div>
  );
}
