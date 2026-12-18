"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  RiBuilding2Line,
  RiImageLine,
  RiPenNibLine,
  RiSave3Line,
  RiStarLine,
} from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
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
    <SectionCard className="p-5">
      <div className="flex flex-col gap-3">
        <h3 className="flex items-center gap-2 text-title-3-semibold text-text-primary">
          <Icon className="size-5 text-accent-600" aria-hidden />
          {title}
        </h3>
        {description && <p className="text-body-2-regular text-text-secondary">{description}</p>}
        {previewHeightClass && (
          <div
            className={`flex ${previewHeightClass} items-center justify-center overflow-hidden rounded-xl border border-separator-border bg-background-primary-default`}
          >
            {hasImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={value} alt={title} className="max-h-full max-w-full object-contain" />
            ) : (
              <Icon className="size-8 text-text-tertiary" aria-hidden />
            )}
          </div>
        )}
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border-button-default bg-background-primary-default px-2 py-1.5 text-body-2-regular text-text-secondary transition-colors hover:bg-background-secondary-hover">
          <span className="shrink-0 rounded-md bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-primary">
            Choose File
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
  const { data, isError, refetch } = useTenantSettings();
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

  if (isError) {
    return (
      <ErrorState
        title="Could not load organization settings"
        message="The organization settings request failed. Try again."
        retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[1fr_380px]">
      {/* Profile */}
      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <h2 className="flex items-center gap-2 text-title-3-semibold text-text-primary">
            <RiBuilding2Line className="size-5 text-accent-600" aria-hidden />
            Organization Profile
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">
                Organization Name *
              </label>
              <Input
                aria-label="Organization Name"
                value={name}
                onChange={(v: string) => setName(v)}
                placeholder={user?.tenantSlug ?? "Organization name"}
              />
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Email</label>
              <Input aria-label="Email" value={email} onChange={(v: string) => setEmail(v)} placeholder="info@example.com" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Phone</label>
              <Input aria-label="Phone" value={phone} onChange={(v: string) => setPhone(v)} />
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Mobile</label>
              <Input aria-label="Mobile" value={mobile} onChange={(v: string) => setMobile(v)} />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Website</label>
            <Input aria-label="Website" value={website} onChange={(v: string) => setWebsite(v)} placeholder="https://" />
          </div>
          <Textarea label="Address" value={address} onChange={(v: string) => setAddress(v)} rows={3} />
          <Textarea
            label="Footer Content"
            value={footer}
            onChange={(v: string) => setFooter(v)}
            rows={3}
            placeholder="Confidential Health Record - Generated by MyHRMS"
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
              Save Changes
            </Button>
          </PermissionGate>
        </div>
      </SectionCard>

      {/* Branding uploads */}
      <div className="flex flex-col gap-6">
        <ImageUploadCard
          title="Logo"
          icon={RiImageLine}
          description="Displayed on a white background — the logo box in the sidebar and login page already provides this."
          value={logo}
          fileName={logoFileName}
          previewHeightClass="h-28"
          uploadLabel="Upload Logo"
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
          description="Shown in browser tabs and bookmarks. Square images work best (e.g. 32×32 or 64×64px)."
          value={favicon}
          fileName={faviconFileName}
          previewHeightClass="h-20"
          uploadLabel="Upload Favicon"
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
          title="Authorized Signature"
          icon={RiPenNibLine}
          value={signature}
          fileName={signatureFileName}
          uploadLabel="Upload Signature"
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
  );
}
