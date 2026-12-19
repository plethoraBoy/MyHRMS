"use client";

import { useState } from "react";
import { RiAddLine, RiCodeSSlashLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api, ApiError } from "@workspace/api-client/client";

import { StudioTable, text, tone, type Row, type StudioMutate } from "./studio-ui";

export function ModulesPanel({
  modules,
  mutate,
  onNew,
  onDetail,
}: {
  modules: Row[];
  mutate: StudioMutate;
  onNew: () => void;
  onDetail: (code: string) => void;
}) {
  const [manifest, setManifest] = useState<{ code: string; data: Record<string, unknown> } | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);

  async function loadManifest(code: string) {
    setManifestError(null);
    try {
      const result = await api.studioModuleManifest(code);
      setManifest({ code, data: result.data });
    } catch (err) {
      setManifestError(err instanceof ApiError ? err.message : "Unable to load manifest");
    }
  }

  return (
    <div className="p-5">
      <div className="mb-3 flex justify-end">
        <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={onNew}>
          New module
        </Button>
      </div>
      <StudioTable
        headers={["Module", "Category", "Service", "Version", "Lifecycle", "APIs", "Features", "Tenants", ""]}
      >
        {modules.length === 0 && (
          <tr>
            <td colSpan={9} className="px-2 py-8 text-center text-body-2-regular text-text-secondary">
              No modules yet. Create one to start the catalogue.
            </td>
          </tr>
        )}
        {modules.map((row) => (
          <tr key={String(row.code)} className="border-t border-separator-border">
            <td className="p-2">
              <span className="text-text-primary">{text(row, "name")}</span>
              <br />
              <span className="text-caption-1-regular text-text-tertiary">{text(row, "code")}</span>
            </td>
            <td>{text(row, "category")}</td>
            <td>{text(row, "backend_service")}</td>
            <td>{text(row, "version")}</td>
            <td>
              <StatusBadge tone={tone(text(row, "lifecycle"))}>{text(row, "lifecycle")}</StatusBadge>
            </td>
            <td>{text(row, "api_count")}</td>
            <td>{text(row, "feature_count")}</td>
            <td>{text(row, "tenant_count")}</td>
            <td className="flex gap-1 p-2">
              <Button variant="secondary" size="xs" onClick={() => onDetail(String(row.code))}>
                Details
              </Button>
              <Button variant="secondary" size="xs" onClick={() => void loadManifest(String(row.code))}>
                Manifest
              </Button>
              {text(row, "lifecycle") === "draft" && text(row, "release_stage") === "-" && (
                <Button
                  variant="ghost"
                  size="xs"
                  leadingIcon={RiCodeSSlashLine}
                  onClick={() => void mutate(() => api.studioGenerate(String(row.code)), "Scaffold generated.")}
                >
                  Generate
                </Button>
              )}
              {text(row, "release_stage") === "generated" && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    void mutate(() => api.studioValidate(String(row.code)), "Format and compile passed.")
                  }
                >
                  Validate
                </Button>
              )}
              {text(row, "release_stage") === "validated" && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void mutate(() => api.studioTestRelease(String(row.code)), "Tests passed.")}
                >
                  Test
                </Button>
              )}
              {text(row, "release_stage") === "tested" && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void mutate(() => api.studioPublish(String(row.code)), "Module published.")}
                >
                  Publish
                </Button>
              )}
            </td>
          </tr>
        ))}
      </StudioTable>

      {(manifest || manifestError) && (
        <Modal size="lg" aria-label="Module manifest" isOpen onOpenChange={(open) => { if (!open) { setManifest(null); setManifestError(null); } }}>
          <ModalHeader
            title={manifest ? `Manifest: ${manifest.code}` : "Module manifest"}
            description="Registry declaration composed from module, API, plan, release and service tables."
          />
          <ModalBody className="py-2">
            {manifestError ? (
              <p role="alert" className="text-body-2-medium text-text-error-primary">{manifestError}</p>
            ) : (
              <pre className="max-h-[60vh] overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">
                {JSON.stringify(manifest?.data, null, 2)}
              </pre>
            )}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => { setManifest(null); setManifestError(null); }}>
              Close
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}

export function ApisPanel({
  apis,
  mutate,
  onNew,
  onTestResult,
  testResult,
}: {
  apis: Row[];
  mutate: StudioMutate;
  onNew: () => void;
  onTestResult: (result: Row) => void;
  testResult: Row | null;
}) {
  return (
    <div className="p-5">
      <div className="mb-3 flex justify-end">
        <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={onNew}>
          Register API
        </Button>
      </div>
      <StudioTable headers={["Method", "Path", "Service", "Module", "Permission", "Status", ""]}>
        {apis.length === 0 && (
          <tr>
            <td colSpan={7} className="px-2 py-8 text-center text-body-2-regular text-text-secondary">
              No APIs registered yet. Register one to expose a service endpoint.
            </td>
          </tr>
        )}
        {apis.map((row) => (
          <tr key={String(row.id)} className="border-t border-separator-border">
            <td className="p-2 font-medium text-text-primary">{text(row, "method")}</td>
            <td>{text(row, "path")}</td>
            <td>{text(row, "service")}</td>
            <td>{text(row, "module_code")}</td>
            <td>{text(row, "permission")}</td>
            <td>
              <StatusBadge tone={tone(text(row, "status"))}>{text(row, "status")}</StatusBadge>
            </td>
            <td className="flex gap-1">
              <Button
                variant="ghost"
                size="xs"
                onClick={() =>
                  void mutate(async () => {
                    const result = await api.studioTestApi(String(row.id), {});
                    onTestResult(result.data);
                  }, "Request sent")
                }
              >
                Test
              </Button>
              {text(row, "status") === "draft" && (
                <Button
                  variant="ghost"
                  size="xs"
                  leadingIcon={RiCodeSSlashLine}
                  onClick={() =>
                    void mutate(
                      () => api.studioGenerateApi(String(row.id)),
                      "Handler generated and compiled. Test it, then activate.",
                    )
                  }
                >
                  Generate
                </Button>
              )}
              {text(row, "status") !== "active" && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    void mutate(
                      () => api.studioUpdateApi(String(row.id), { status: "active" }),
                      "API activated.",
                    )
                  }
                >
                  Activate
                </Button>
              )}
            </td>
          </tr>
        ))}
      </StudioTable>
      {testResult && (
        <pre className="mt-3 overflow-auto rounded-xl bg-background-secondary-default p-3 text-caption-1-regular">
          {JSON.stringify(testResult, null, 2)}
        </pre>
      )}
    </div>
  );
}
