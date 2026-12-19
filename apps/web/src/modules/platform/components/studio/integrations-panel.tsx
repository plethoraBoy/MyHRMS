"use client";

import { RiAddLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api } from "@workspace/api-client/client";

import { StudioTable, text, tone, type Row, type StudioMutate } from "./studio-ui";

export function IntegrationsPanel({
  integrations,
  deliveries,
  mutate,
  onNew,
  onDeliveries,
}: {
  integrations: Row[];
  deliveries: { id: string; rows: Row[] } | null;
  mutate: StudioMutate;
  onNew: () => void;
  onDeliveries: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3 p-5">
      <div className="flex justify-end">
        <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={onNew}>
          New integration
        </Button>
      </div>
      <StudioTable headers={["Integration", "Endpoint", "Kind", "Status", ""]}>
        {integrations.length === 0 && (
          <tr>
            <td colSpan={5} className="px-2 py-8 text-center text-body-2-regular text-text-secondary">
              No integrations yet. Register a webhook to deliver events.
            </td>
          </tr>
        )}
        {integrations.map((row) => (
          <tr key={String(row.id)} className="border-t border-separator-border">
            <td className="p-2 text-text-primary">
              {text(row, "name")}
              <br />
              <span className="text-caption-1-regular text-text-tertiary">{text(row, "code")}</span>
            </td>
            <td className="max-w-sm truncate">{text(row, "endpoint")}</td>
            <td>{text(row, "kind")}</td>
            <td>
              <StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge>
            </td>
            <td className="flex gap-1 p-2">
              <Button
                variant="ghost"
                size="xs"
                onClick={() =>
                  void mutate(() => api.studioTestIntegration(String(row.id)), "Signed test event sent.")
                }
              >
                Test
              </Button>
              <Button variant="ghost" size="xs" onClick={() => onDeliveries(String(row.id))}>
                Deliveries
              </Button>
            </td>
          </tr>
        ))}
      </StudioTable>

      {deliveries && (
        <div className="rounded-xl border border-separator-border p-3">
          <p className="mb-2 text-body-2-semibold text-text-primary">Recent deliveries</p>
          {deliveries.rows.length === 0 ? (
            <p className="text-body-2-regular text-text-tertiary">No deliveries yet.</p>
          ) : (
            <StudioTable headers={["Event", "Status", "HTTP", "Duration", "Time"]}>
              {deliveries.rows.map((row) => (
                <tr key={String(row.id)} className="border-t border-separator-border">
                  <td className="p-2">{text(row, "event")}</td>
                  <td>
                    <StatusBadge tone={text(row, "status") === "delivered" ? "success" : "danger"}>
                      <span className="capitalize">{text(row, "status")}</span>
                    </StatusBadge>
                  </td>
                  <td>{text(row, "status_code")}</td>
                  <td>{text(row, "duration_ms")} ms</td>
                  <td>{text(row, "created_at").slice(0, 16)}</td>
                </tr>
              ))}
            </StudioTable>
          )}
        </div>
      )}
    </div>
  );
}
