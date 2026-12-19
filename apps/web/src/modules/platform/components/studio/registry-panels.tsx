"use client";

import { RiAddLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api } from "@workspace/api-client/client";

import { StudioTable, text, tone, type Row, type StudioMutate } from "./studio-ui";

export function ServicesPanel({ services, mutate }: { services: Row[]; mutate?: StudioMutate }) {
  return (
    <StudioTable
      className="p-5"
      headers={["Service", "Purpose", "Port", "Version", "APIs", "Status", ""]}
    >
      {services.length === 0 && (
        <tr>
          <td colSpan={7} className="px-2 py-8 text-center text-body-2-regular text-text-secondary">
            No services registered yet.
          </td>
        </tr>
      )}
      {services.map((row) => {
        const status = text(row, "status");
        return (
          <tr key={String(row.identifier)} className="border-t border-separator-border">
            <td className="p-2 text-text-primary">{text(row, "name")}</td>
            <td className="max-w-md truncate">{text(row, "purpose")}</td>
            <td>{text(row, "port")}</td>
            <td>{text(row, "version")}</td>
            <td>{text(row, "api_count")}</td>
            <td>
              <StatusBadge tone={tone(status)}>{status}</StatusBadge>
            </td>
            <td>
              {mutate && status !== "active" && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    void mutate(
                      () => api.studioUpdateService(String(row.identifier), { status: "active" }),
                      "Service marked active.",
                    )
                  }
                >
                  Activate
                </Button>
              )}
              {mutate && status === "active" && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    void mutate(
                      () => api.studioUpdateService(String(row.identifier), { status: "maintenance" }),
                      "Service marked in maintenance.",
                    )
                  }
                >
                  Maintenance
                </Button>
              )}
            </td>
          </tr>
        );
      })}
    </StudioTable>
  );
}

export function FeaturesPanel({
  features,
  onNew,
  mutate,
}: {
  features: Row[];
  onNew: () => void;
  mutate?: StudioMutate;
}) {
  return (
    <div className="p-5">
      <div className="mb-3 flex justify-end">
        <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={onNew}>
          New feature
        </Button>
      </div>
      <StudioTable headers={["Feature", "Module", "Status", "Version", "Description", ""]}>
        {features.length === 0 && (
          <tr>
            <td colSpan={6} className="px-2 py-8 text-center text-body-2-regular text-text-secondary">
              No features yet. Create one to gate behaviour per tenant.
            </td>
          </tr>
        )}
        {features.map((row) => {
          const status = text(row, "status");
          return (
            <tr key={String(row.id)} className="border-t border-separator-border">
              <td className="p-2 text-text-primary">{text(row, "name")}</td>
              <td>{text(row, "module_code")}</td>
              <td>
                <StatusBadge tone={tone(status)}>{status}</StatusBadge>
              </td>
              <td>{text(row, "version")}</td>
              <td className="max-w-md truncate">{text(row, "description")}</td>
              <td>
                {mutate && status !== "active" && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      void mutate(
                        () => api.studioUpdateFeature(String(row.code), { status: "active" }),
                        "Feature activated.",
                      )
                    }
                  >
                    Activate
                  </Button>
                )}
                {mutate && status === "active" && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      void mutate(
                        () => api.studioUpdateFeature(String(row.code), { status: "draft" }),
                        "Feature deactivated.",
                      )
                    }
                  >
                    Deactivate
                  </Button>
                )}
              </td>
            </tr>
          );
        })}
      </StudioTable>
    </div>
  );
}

export function ReleasesPanel({ releases }: { releases: Row[] }) {
  return (
    <StudioTable className="p-5" headers={["Module", "Version", "Stage", "Notes", "Created"]}>
      {releases.length === 0 && (
        <tr>
          <td colSpan={5} className="px-2 py-8 text-center text-body-2-regular text-text-secondary">
            No releases yet. Publish a module to record one.
          </td>
        </tr>
      )}
      {releases.map((row) => (
        <tr key={String(row.id)} className="border-t border-separator-border">
          <td className="p-2 text-text-primary">{text(row, "module_code")}</td>
          <td>{text(row, "version")}</td>
          <td>
            <StatusBadge tone={tone(text(row, "stage"))}>{text(row, "stage")}</StatusBadge>
          </td>
          <td className="max-w-md truncate">{text(row, "notes")}</td>
          <td>{text(row, "created_at").slice(0, 16)}</td>
        </tr>
      ))}
    </StudioTable>
  );
}
