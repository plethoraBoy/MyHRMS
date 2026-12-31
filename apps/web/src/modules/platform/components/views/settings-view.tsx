"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiInboxLine } from "@/lib/icons";

import Link from "next/link";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import type { PlatformSettingRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformSettings } from "@workspace/api-client/hooks";

import { ConfirmDialog } from "@/components/confirm-dialog";

/** Regional defaults preset onto the same KV store (defaults.* keys). */
function LocalizationTab({ rows, onSaved }: { rows: PlatformSettingRow[]; onSaved: () => void }) {
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const [timezone, setTimezone] = useState(byKey.get("defaults.timezone") ?? "");
  const [locale, setLocale] = useState(byKey.get("defaults.locale") ?? "");
  const [currency, setCurrency] = useState(byKey.get("defaults.currency") ?? "");
  const [hydrated, setHydrated] = useState(false);
  if (!hydrated && rows.length > 0) {
    setHydrated(true);
    setTimezone(byKey.get("defaults.timezone") ?? "");
    setLocale(byKey.get("defaults.locale") ?? "");
    setCurrency(byKey.get("defaults.currency") ?? "");
  }
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      await api.setPlatformSetting("defaults.timezone", timezone.trim() || "UTC");
      await api.setPlatformSetting("defaults.locale", locale.trim() || "en-US");
      await api.setPlatformSetting("defaults.currency", currency.trim().toUpperCase() || "INR");
    },
    onSuccess: () => {
      toast.success("Localization defaults saved.");
      onSaved();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to save defaults"),
  });

  return (
    <SectionCard title="Localization defaults" description="Applied to new tenants at creation. Existing tenants keep their own configuration.">
      <div className="flex flex-col gap-4 p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Input label="Default timezone" value={timezone} onChange={setTimezone} placeholder="Asia/Kolkata" />
          <Input label="Default locale" value={locale} onChange={setLocale} placeholder="en-US" />
          <Input label="Default currency" value={currency} onChange={setCurrency} placeholder="INR" hint="3-letter code" />
        </div>
        {error && (
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            {error}
          </p>
        )}
        <div>
          <Button variant="primary" size="small" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save defaults"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}

export function SettingsPlatformView() {
  const queryClient = useQueryClient();
  const settings = usePlatformSettings();
  const rows: PlatformSettingRow[] = settings.data?.data ?? [];
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["platform", "settings"] });
  const fail = (err: unknown) => setError(err instanceof ApiError ? err.message : "Unable to save setting");

  const save = useMutation({
    mutationFn: () => api.setPlatformSetting(key.trim(), value),
    onSuccess: () => {
      setKey("");
      setValue("");
      setError(null);
      toast.success("Setting saved.");
      invalidate();
    },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: (target: string) => api.deletePlatformSetting(target),
    onSuccess: () => {
      toast.success("Setting deleted.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to delete setting"),
  });

  const editRow = (row: PlatformSettingRow) => {
    setKey(row.key);
    setValue(row.value);
    setError(null);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform settings"
        description="Key/value configuration stored in the control plane database."
      />
      <Tabs aria-label="Platform settings">
        <TabList>
          <Tab id="general">General</Tab>
          <Tab id="localization">Localization</Tab>
          <Tab id="integrations">Integrations</Tab>
          <Tab id="email">Email and communication</Tab>
        </TabList>

        <TabPanel id="general">
      <SectionCard
        title="Stored settings"
        description="Secret-looking keys are refused; credentials stay in deployment configuration."
      >
        <div className="flex flex-col gap-3 p-5">
          {settings.isLoading ? (
            <Skeleton shape="text" className="h-10 w-full" />
          ) : settings.isError ? (
            <ErrorState
              message="Settings are unavailable"
              retry={
                <Button variant="secondary" size="small" onClick={() => settings.refetch()}>
                  Try again
                </Button>
              }
            />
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
                  <Button variant="ghost" size="xs" onClick={() => editRow(row)}>
                    Edit
                  </Button>
                  <Button variant="danger" size="xs" onClick={() => setConfirmDelete(row.key)}>
                    Delete
                  </Button>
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
        </TabPanel>

        <TabPanel id="localization">
          <LocalizationTab rows={rows} onSaved={invalidate} />
        </TabPanel>

        <TabPanel id="integrations">
          <SectionCard title="Integrations" description="Webhook integrations are managed in Product and modules, under Studio, Integrations. Provider credentials stay in deployment environment variables and are never shown here.">
            <div className="flex flex-col gap-3 p-5">
              <p className="text-body-2-regular text-text-secondary">
                Outbound webhook integrations (signed deliveries with history) live in the Studio. Payment, email and
                storage providers are configured in the deployment environment. See Security and compliance, Secrets
                status, for what is configured.
              </p>
              <span className="flex flex-wrap gap-4">
                <Link href="/platform/modules?tab=integrations" className="text-body-2-medium rounded-sm text-text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                  Open Studio integrations
                </Link>
                <Link href="/platform/security" className="text-body-2-medium rounded-sm text-text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                  Secrets status
                </Link>
              </span>
            </div>
          </SectionCard>
        </TabPanel>

        <TabPanel id="email">
          <SectionCard title="Email and communication" description="Provider-backed email and SMS delivery is not configured in this deployment.">
            <div className="flex flex-col gap-3 p-5">
              <p className="text-body-2-regular text-text-secondary">
                In-app notifications and the transactional outbox work today. Email/SMS sending needs provider
                credentials (SMTP or an API provider) in the deployment environment. Until then, deliveries stay
                in-app only and are never marked as sent externally. Administrator invites use copyable links for the
                same reason.
              </p>
            </div>
          </SectionCard>
        </TabPanel>
      </Tabs>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete this setting?"
        description={`"${confirmDelete ?? ""}" will be removed from the platform configuration.`}
        confirmLabel="Delete setting"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) remove.mutate(confirmDelete);
          setConfirmDelete(null);
        }}
      />
    </div>
  );
}
