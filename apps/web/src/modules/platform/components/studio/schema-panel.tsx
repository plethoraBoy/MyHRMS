"use client";

import { useState } from "react";
import { RiAddLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api } from "@workspace/api-client/client";

import { StudioTable, text, tone, type Row, type StudioMutate } from "./studio-ui";

export function SchemaPanel({
  entities,
  schemaMigrations,
  schemaDetail,
  orgs,
  mutate,
  onNewEntity,
  onAddColumn,
  onOpenSchema,
}: {
  entities: Row[];
  schemaMigrations: Row[];
  schemaDetail: { id: string; columns: Row[]; sql: string } | null;
  orgs: Row[];
  mutate: StudioMutate;
  onNewEntity: () => void;
  onAddColumn: () => void;
  onOpenSchema: (id: string) => void;
}) {
  const [applyTarget, setApplyTarget] = useState<"platform" | "tenant">("platform");
  const [applyTenantId, setApplyTenantId] = useState("");

  return (
    <div className="flex flex-col gap-3 p-5">
      <div className="flex justify-end">
        <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={onNewEntity}>
          New entity
        </Button>
      </div>
      <StudioTable headers={["Entity", "Module", "Owner", "Schema", "Columns", ""]}>
        {entities.map((row) => (
          <tr key={String(row.id)} className="border-t border-separator-border">
            <td className="p-2 text-text-primary">
              {text(row, "name")}
              <br />
              <span className="text-caption-1-regular text-text-tertiary">{text(row, "code")}</span>
            </td>
            <td>{text(row, "module_code")}</td>
            <td>{text(row, "owner")}</td>
            <td>{text(row, "target_schema")}</td>
            <td>{text(row, "column_count")}</td>
            <td>
              <Button variant="ghost" size="xs" onClick={() => onOpenSchema(String(row.id))}>
                Design
              </Button>
            </td>
          </tr>
        ))}
      </StudioTable>

      {schemaDetail && (
        <div className="rounded-xl border border-separator-border p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-body-2-semibold text-text-primary">Columns</p>
            <div className="flex gap-1">
              <Button variant="secondary" size="xs" leadingIcon={RiAddLine} onClick={onAddColumn}>
                Add column
              </Button>
              <Button
                variant="secondary"
                size="xs"
                onClick={() =>
                  void mutate(() => api.studioGenerateMigration(schemaDetail.id), "Migration generated.")
                }
              >
                Generate migration
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {schemaDetail.columns.map((column) => (
              <span
                key={String(column.id)}
                className="rounded-lg bg-background-secondary-default px-2 py-1 text-caption-1-regular text-text-secondary"
              >
                {text(column, "name")}: {text(column, "data_type")}
              </span>
            ))}
          </div>
          <pre className="mt-3 overflow-auto rounded-lg bg-background-secondary-default p-3 text-caption-1-regular">
            {schemaDetail.sql}
          </pre>
        </div>
      )}

      {schemaMigrations.length > 0 && (
        <StudioTable headers={["Migration", "Stage", "Created", ""]}>
          {schemaMigrations.map((row) => (
            <tr key={String(row.id)} className="border-t border-separator-border">
              <td className="p-2 text-text-primary">{text(row, "version")}</td>
              <td>
                <StatusBadge tone={tone(text(row, "stage"))}>{text(row, "stage")}</StatusBadge>
              </td>
              <td>{text(row, "created_at").slice(0, 16)}</td>
              <td>
                {text(row, "stage") === "generated" && (
                  <div className="flex items-center gap-1">
                    <Select
                      label="Target"
                      selectedKey={applyTarget}
                      onSelectionChange={(key) => setApplyTarget(key === "tenant" ? "tenant" : "platform")}
                    >
                      <SelectItem id="platform" textValue="platform">
                        Platform
                      </SelectItem>
                      <SelectItem id="tenant" textValue="tenant">
                        Tenant
                      </SelectItem>
                    </Select>
                    {applyTarget === "tenant" && (
                      <Select
                        label="Tenant"
                        selectedKey={applyTenantId || null}
                        onSelectionChange={(key) => setApplyTenantId(String(key ?? ""))}
                      >
                        {orgs.map((org) => (
                          <SelectItem
                            key={String(org.id)}
                            id={String(org.id)}
                            textValue={String(org.name ?? org.id)}
                          >
                            {String(org.name ?? org.id)}
                          </SelectItem>
                        ))}
                      </Select>
                    )}
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        void mutate(
                          () =>
                            api.studioApplyMigration(
                              String(row.id),
                              applyTarget === "tenant" && applyTenantId
                                ? { target: "tenant", tenant_id: applyTenantId }
                                : { target: "platform" },
                            ),
                          "Migration applied.",
                        )
                      }
                    >
                      Apply
                    </Button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </StudioTable>
      )}
    </div>
  );
}
