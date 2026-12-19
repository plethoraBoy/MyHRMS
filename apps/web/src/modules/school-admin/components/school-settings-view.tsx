"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  RiImageLine,
  RiPenNibLine,
  RiSave3Line,
  RiStarLine,
} from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useTenantSettings } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { useAuth } from "@/stores/auth-store";
import { toast } from "@workspace/ui/components/base/toast/toast";

const SETTINGS_KEYS = {
  name: "org.name",
  email: "org.email",
  phone: "org.phone",
  mobile: "org.mobile",
  website: "org.website",
  address: "org.address",
  footer: "org.footer_content",
  logo: "org.logo",
  favicon: "org.favicon",
  signature: "org.signature",
} as const;

// Tenant-settings values are capped server-side; keep uploaded images tiny
// (or paste a hosted URL instead).
const MAX_DATA_URL_LENGTH = 1900;

function ImageUploadCard({
  title,
  icon: Icon,
  description,
  value,
  fileName,
  previewHeightClass,
  uploadLabel,
  onFile,
  onUpload,
  saving,
}: {
  title: string;
  icon: typeof RiImageLine;
  description?: string;
  value: string;
  fileName: string;
  previewHeightClass?: string;
  uploadLabel: string;
  onFile: (file: File) => void;
  onUpload: () => void;
  saving: boolean;
}) {
  const hasImage = value.startsWith("data:") || /^https?:\/\//.test(value);
  return (
    <SectionCard title={title} description={description} bodyClassName="p-5">
      <div className="flex flex-col gap-3">
        {previewHeightClass && (
          <div
            className={`flex ${previewHeightClass} items-center justify-center overflow-hidden rounded-xl border border-separator-border bg-background-secondary-default`}
          >
            {hasImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={value} alt={`${title} preview`} className="max-h-full max-w-full object-contain" />
            ) : (
              <Icon className="size-8 text-text-tertiary" aria-hidden />
            )}
          </div>
        )}
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border-button-default bg-background-primary-default px-2 py-1.5 text-body-2-regular text-text-secondary transition-colors hover:bg-background-secondary-hover focus-within:ring-2 focus-within:ring-border-focus-ring">
          <span className="shrink-0 rounded-md bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-primary">
            Choose file
          </span>
          <span className="min-w-0 flex-1 truncate">{fileName || "No file chosen"}</span>
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label={`Choose ${title} file`}
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              const file = event.target.files?.[0];
              if (file) onFile(file);
              event.target.value = "";
            }}
          />
        </label>
        <Button variant="secondary" size="small" className="w-full" disabled={saving} onClick={onUpload}>
          {uploadLabel}
        </Button>
      </div>
    </SectionCard>
  );
}

export function SchoolSettingsView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data, isLoading, isError, refetch } = useTenantSettings();
  const settings = data?.data ?? {};

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [mobile, setMobile] = useState("");
  const [website, setWebsite] = useState("");
  const [address, setAddress] = useState("");
  const [footer, setFooter] = useState("");
  const [logo, setLogo] = useState("");
  const [favicon, setFavicon] = useState("");
  const [signature, setSignature] = useState("");
  const [logoFileName, setLogoFileName] = useState("");
  const [faviconFileName, setFaviconFileName] = useState("");
  const [signatureFileName, setSignatureFileName] = useState("");
  const initialized = useRef(false);

  useEffect(() => {
    if (!data?.data || initialized.current) return;
    initialized.current = true;
    const values = data.data;
    setName(values[SETTINGS_KEYS.name] ?? "");
    setEmail(values[SETTINGS_KEYS.email] ?? "");
    setPhone(values[SETTINGS_KEYS.phone] ?? "");
    setMobile(values[SETTINGS_KEYS.mobile] ?? "");
    setWebsite(values[SETTINGS_KEYS.website] ?? "");
    setAddress(values[SETTINGS_KEYS.address] ?? "");
    setFooter(values[SETTINGS_KEYS.footer] ?? "");
    setLogo(values[SETTINGS_KEYS.logo] ?? "");
    setFavicon(values[SETTINGS_KEYS.favicon] ?? "");
    setSignature(values[SETTINGS_KEYS.signature] ?? "");
  }, [data]);

  const saveMutate = useMutation({
    mutationFn: (values: Record<string, string>) =>
      api.putTenantSettings({ ...settings, ...values }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tenant", "settings"] });
      toast.success("Organization settings saved");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save settings"),
  });

  const saveProfile = () => {
    if (!name.trim()) {
      toast.error("Organization name is required");
      return;
    }
    saveMutate.mutate({
      [SETTINGS_KEYS.name]: name.trim(),
      [SETTINGS_KEYS.email]: email.trim(),
      [SETTINGS_KEYS.phone]: phone.trim(),
      [SETTINGS_KEYS.mobile]: mobile.trim(),
      [SETTINGS_KEYS.website]: website.trim().replace(/^https?:\/\//, "") ? `https://${website.trim().replace(/^https?:\/\//, "")}` : website.trim(),
      [SETTINGS_KEYS.address]: address.trim(),
      [SETTINGS_KEYS.footer]: footer.trim(),
    });
  };

  const readImageFile = (file: File, apply: (dataUrl: string, fileName: string) => void) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      if (dataUrl.length > MAX_DATA_URL_LENGTH) {
        toast.error(
          "Image is too large to store in settings (max ~2KB data). Use a small image or paste a hosted URL instead.",
        );
        return;
      }
      apply(dataUrl, file.name);
    };
    reader.onerror = () => toast.error("Failed to read that file");
    reader.readAsDataURL(file);
  };

  const uploadImage = (key: string, value: string) => {
    if (!value) {
      toast.error("Choose a file first");
      return;
    }
    saveMutate.mutate({ [key]: value });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Organization settings"
        description="Details and branding used across the app, reports and printed documents."
      />

      {isError ? (
        <SectionCard bodyClassName="p-5">
          <ErrorState
            title="Could not load organization settings"
            message="The organization settings request failed. Check your connection and try again."
            retry={
              <Button variant="secondary" size="small" onClick={() => void refetch()}>
                Try again
              </Button>
            }
          />
        </SectionCard>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1fr_380px]">
          <SectionCard
            title="Organization profile"
            description="Shown on the dashboard, in reports and on printed documents."
            bodyClassName="p-5"
          >
            {isLoading ? (
              <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading settings">
                <Skeleton shape="text" className="w-1/2" />
                <Skeleton shape="text" className="w-2/3" />
                <Skeleton shape="text" className="w-1/3" />
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input
                    label="Organization name"
                    isRequired
                    value={name}
                    onChange={(v: string) => setName(v)}
                    placeholder={user?.tenantSlug ?? "Organization name"}
                  />
                  <Input
                    label="Email"
                    value={email}
                    onChange={(v: string) => setEmail(v)}
                    placeholder="info@example.com"
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input label="Phone" value={phone} onChange={(v: string) => setPhone(v)} />
                  <Input label="Mobile" value={mobile} onChange={(v: string) => setMobile(v)} />
                </div>
                <Input
                  label="Website"
                  value={website}
                  onChange={(v: string) => setWebsite(v)}
                  placeholder="https://"
                />
                <Textarea label="Address" value={address} onChange={(v: string) => setAddress(v)} rows={3} />
                <Textarea
                  label="Footer content"
                  value={footer}
                  onChange={(v: string) => setFooter(v)}
                  rows={3}
                  placeholder="Confidential health record · Generated by MyHRMS"
                />
                <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolSettingsManage} fallback={null}>
                  <Button
                    variant="primary"
                    size="small"
                    leadingIcon={RiSave3Line}
                    className="w-full sm:w-auto"
                    disabled={saveMutate.isPending}
                    onClick={saveProfile}
                  >
                    Save changes
                  </Button>
                </PermissionGate>
              </div>
            )}
          </SectionCard>

          <div className="flex flex-col gap-4">
            <ImageUploadCard
              title="Logo"
              icon={RiImageLine}
              description="Shown on a white background in the sidebar and on the sign-in page."
              value={logo}
              fileName={logoFileName}
              previewHeightClass="h-28"
              uploadLabel="Upload logo"
              saving={saveMutate.isPending}
              onFile={(file) =>
                readImageFile(file, (dataUrl, fileName) => {
                  setLogo(dataUrl);
                  setLogoFileName(fileName);
                })
              }
              onUpload={() => uploadImage(SETTINGS_KEYS.logo, logo)}
            />
            <ImageUploadCard
              title="Favicon"
              icon={RiStarLine}
              description="Shown in browser tabs and bookmarks. Square images work best, like 32×32 or 64×64."
              value={favicon}
              fileName={faviconFileName}
              previewHeightClass="h-20"
              uploadLabel="Upload favicon"
              saving={saveMutate.isPending}
              onFile={(file) =>
                readImageFile(file, (dataUrl, fileName) => {
                  setFavicon(dataUrl);
                  setFaviconFileName(fileName);
                })
              }
              onUpload={() => uploadImage(SETTINGS_KEYS.favicon, favicon)}
            />
            <ImageUploadCard
              title="Authorized signature"
              icon={RiPenNibLine}
              description="Printed at the bottom of reports and certificates."
              value={signature}
              fileName={signatureFileName}
              previewHeightClass="h-20"
              uploadLabel="Upload signature"
              saving={saveMutate.isPending}
              onFile={(file) =>
                readImageFile(file, (dataUrl, fileName) => {
                  setSignature(dataUrl);
                  setSignatureFileName(fileName);
                })
              }
              onUpload={() => uploadImage(SETTINGS_KEYS.signature, signature)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
