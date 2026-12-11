"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiInboxLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import type { PlatformSettingRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformSettings } from "@workspace/api-client/hooks";

export function SettingsPlatformView() {
  const queryClient = useQueryClient();
  const settings = usePlatformSettings();
  const rows: PlatformSettingRow[] = settings.data?.data ?? [];
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => api.setPlatformSetting(key.trim(), value),
    onSuccess: () => {
      setKey("");
      setValue("");
      setError(null);
      toast.success("Setting saved successfully.");
      queryClient.invalidateQueries({ queryKey: ["platform", "settings"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to save setting"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform settings"
        description="Key/value configuration stored in the control plane database."
      />
      <SectionCard
        title="Stored settings"
        description="Secret-looking keys are refused; credentials stay in deployment configuration."
      >
        <div className="flex flex-col gap-3 p-5">
          {settings.isLoading ? (
            <Skeleton shape="text" className="h-10 w-full" />
          ) : rows.length === 0 ? (
            <EmptyState icon={RiInboxLine} title="No settings stored yet" />
          ) : (
            <ul className="divide-y divide-separator-border rounded-xl border border-border-button-default">
              {rows.map((row) => (
                <li key={row.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="text-body-2-medium text-text-primary">{row.key}</span>
                  <span className="min-w-0 flex-1 truncate text-body-2-regular text-text-secondary">{row.value}</span>
                  <span className="text-caption-1-regular text-text-tertiary">
                    {new Date(row.updated_at).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p role="alert" className="text-body-2-medium text-text-error-primary">
              {error}
            </p>
          )}
          <Input label="Setting key" value={key} onChange={setKey} placeholder="e.g. support.email" />
          <Input label="Value" value={value} onChange={setValue} />
          <div>
            <Button variant="primary" size="small" disabled={!key.trim() || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Saving..." : "Save setting"}
            </Button>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
