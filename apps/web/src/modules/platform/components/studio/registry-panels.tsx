"use client";

import { RiAddLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";

import { StudioTable, text, tone, type Row } from "./studio-ui";

export function ServicesPanel({ services }: { services: Row[] }) {
  return (
    <StudioTable
      className="p-5"
      headers={["Service", "Purpose", "Port", "Version", "APIs", "Status"]}
    >
      {services.map((row) => (
        <tr key={String(row.identifier)} className="border-t border-separator-border">
          <td className="p-2 text-text-primary">{text(row, "name")}</td>
          <td className="max-w-md truncate">{text(row, "purpose")}</td>
          <td>{text(row, "port")}</td>
          <td>{text(row, "version")}</td>
          <td>{text(row, "api_count")}</td>
          <td>
            <StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge>
          </td>
        </tr>
      ))}
    </StudioTable>
  );
}

export function FeaturesPanel({ features, onNew }: { features: Row[]; onNew: () => void }) {
  return (
    <div className="p-5">
      <div className="mb-3 flex justify-end">
        <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={onNew}>
          New feature
        </Button>
      </div>
      <StudioTable headers={["Feature", "Module", "Status", "Version", "Description"]}>
        {features.map((row) => (
          <tr key={String(row.id)} className="border-t border-separator-border">
            <td className="p-2 text-text-primary">{text(row, "name")}</td>
            <td>{text(row, "module_code")}</td>
            <td>
              <StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge>
            </td>
            <td>{text(row, "version")}</td>
            <td className="max-w-md truncate">{text(row, "description")}</td>
          </tr>
        ))}
      </StudioTable>
    </div>
  );
}

export function ReleasesPanel({ releases }: { releases: Row[] }) {
  return (
    <StudioTable className="p-5" headers={["Module", "Version", "Stage", "Notes", "Created"]}>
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
