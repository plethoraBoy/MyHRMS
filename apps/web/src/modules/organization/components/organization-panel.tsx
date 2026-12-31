"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiBuilding2Line } from "@/lib/icons";
import { isPlatformWorkspace } from "@/lib/navigation";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { api, ApiError } from "@workspace/api-client/client";
import { useCompanies, useDepartments } from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";

/** Company and department management, owned by the organization module. */
export function OrganizationPanel() {
  const user = useAuth((state) => state.user);
  const queryClient = useQueryClient();
  const companies = useCompanies();
  const departments = useDepartments();

  const [companyName, setCompanyName] = useState("");
  const [companyCountry, setCompanyCountry] = useState("IN");
  const [companyTimezone, setCompanyTimezone] = useState("Asia/Kolkata");
  const [companyLocale, setCompanyLocale] = useState("en");
  const [companyCurrency, setCompanyCurrency] = useState("INR");
  const [companyOpen, setCompanyOpen] = useState(false);
  const [departmentName, setDepartmentName] = useState("");
  const [departmentCode, setDepartmentCode] = useState("");
  const [departmentCompany, setDepartmentCompany] = useState("");
  const [departmentOpen, setDepartmentOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const companyList = companies.data?.data ?? [];
  const departmentList = departments.data?.data ?? [];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["companies"] });
    queryClient.invalidateQueries({ queryKey: ["departments"] });
  };

  const createCompany = useMutation({
    mutationFn: () =>
      api.createCompany({
        name: companyName,
        country_code: companyCountry,
        timezone: companyTimezone || undefined,
        locale: companyLocale || undefined,
        currency: companyCurrency || undefined,
      }),
    onSuccess: () => {
      setCompanyName("");
      setFormError(null);
      setCompanyOpen(false);
      toast.success("Company created successfully.");
      refresh();
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : "Request failed"),
  });

  const createDepartment = useMutation({
    mutationFn: () =>
      api.createDepartment({
        company_id: departmentCompany,
        name: departmentName,
        code: departmentCode,
      }),
    onSuccess: () => {
      setDepartmentName("");
      setDepartmentCode("");
      setFormError(null);
      setDepartmentOpen(false);
      toast.success("Department created successfully.");
      refresh();
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : "Request failed"),
  });

  const departmentCount = (companyId: string) =>
    departmentList.filter((d) => d.company_id === companyId).length;
  const isPlatform = isPlatformWorkspace(user?.tenantSlug);
  if (!isPlatform) return null;

  return (
    <SectionCard title="Organization" description="Companies and departments.">
      {companies.isLoading ? (
        <div className="p-5"><Skeleton shape="text" className="w-2/3" /></div>
      ) : companyList.length === 0 ? (
        <EmptyState
          icon={RiBuilding2Line}
          title="No companies yet"
          body={isPlatform ? "Create a company to start adding employees." : "No company has been set up for this workspace yet."}
        />
      ) : (
        <ul className="divide-y divide-separator-border">
          {companyList.map((company) => (
            <li key={company.id} className="flex items-center gap-3 px-5 py-3">
              <span className="flex size-9 items-center justify-center rounded-xl bg-background-secondary-default">
                <RiBuilding2Line className="size-4.5 text-foreground-icon-secondary" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{company.name}</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  {company.country_code} · {departmentCount(company.id)} departments
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {isPlatform && (
      <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.organizationManage}>
        <div className="flex flex-wrap gap-2 border-t border-separator-border px-5 py-3">
          <DrawerTrigger isOpen={companyOpen} onOpenChange={setCompanyOpen}>
            <Button variant="secondary" size="small" leadingIcon={RiBuilding2Line}>
              Add company
            </Button>
            <Drawer placement="end" size="md" aria-label="Create company">
              <DrawerHeader title="Create company" description="A legal entity in your workspace." />
              <DrawerBody className="flex flex-col gap-4 py-2">
                <Input
                  label="Company name"
                  isRequired
                  value={companyName}
                  onChange={setCompanyName}
                  placeholder="e.g. ABC Company Pvt Ltd"
                />
                <Input
                  label="Country code"
                  isRequired
                  value={companyCountry}
                  onChange={(v) => setCompanyCountry(v.toUpperCase().slice(0, 2))}
                  hint="Two-letter ISO code, e.g. IN, US, GB."
                />
                <div className="grid grid-cols-3 gap-3">
                  <Input label="Timezone" value={companyTimezone} onChange={setCompanyTimezone} placeholder="Asia/Kolkata" />
                  <Input label="Locale" value={companyLocale} onChange={setCompanyLocale} placeholder="en" />
                  <Input label="Currency" value={companyCurrency} onChange={(v) => setCompanyCurrency(v.toUpperCase().slice(0, 3))} placeholder="INR" />
                </div>
                {formError && <p className="text-body-2-medium text-text-error-primary">{formError}</p>}
              </DrawerBody>
              <DrawerFooter>
                <Button
                  variant="primary"
                  disabled={!companyName.trim() || companyCountry.length !== 2 || createCompany.isPending}
                  onClick={() => createCompany.mutate()}
                >
                  {createCompany.isPending ? "Creating…" : "Create company"}
                </Button>
              </DrawerFooter>
            </Drawer>
          </DrawerTrigger>

          <DrawerTrigger isOpen={departmentOpen} onOpenChange={setDepartmentOpen}>
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiAddLine}
              disabled={companyList.length === 0}
            >
              Add department
            </Button>
            <Drawer placement="end" size="md" aria-label="Create department">
              <DrawerHeader title="Create department" description="Departments belong to a company." />
              <DrawerBody className="flex flex-col gap-4 py-2">
                <Select
                  label="Company"
                  placeholder="Select a company"
                  selectedKey={departmentCompany || null}
                  onSelectionChange={(key) => setDepartmentCompany(key ? String(key) : "")}
                >
                  {companyList.map((c) => (
                    <SelectItem key={c.id} id={c.id}>{c.name}</SelectItem>
                  ))}
                </Select>
                <Input label="Department name" isRequired value={departmentName} onChange={setDepartmentName} />
                <Input
                  label="Code"
                  isRequired
                  value={departmentCode}
                  onChange={(v) => setDepartmentCode(v.toUpperCase())}
                  hint="Unique per company, e.g. ENG."
                />
                {formError && <p className="text-body-2-medium text-text-error-primary">{formError}</p>}
              </DrawerBody>
              <DrawerFooter>
                <Button
                  variant="primary"
                  disabled={!departmentCompany || !departmentName.trim() || !departmentCode.trim() || createDepartment.isPending}
                  onClick={() => createDepartment.mutate()}
                >
                  {createDepartment.isPending ? "Creating…" : "Create department"}
                </Button>
              </DrawerFooter>
            </Drawer>
          </DrawerTrigger>
        </div>
      </PermissionGate>
      )}
    </SectionCard>
  );
}
