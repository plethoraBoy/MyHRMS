import { redirect } from "next/navigation";

/** Legacy deep link: organization creation now lives in the Organizations list action. */
export default function LegacyCreateOrganizationPage() {
  redirect("/platform/organizations");
}
