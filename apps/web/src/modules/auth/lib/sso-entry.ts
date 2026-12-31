/**
 * Which sign-in surfaces may offer the deployment's single identity provider.
 *
 * SSO/OIDC (including Microsoft Entra ID + Authenticator passwordless) is
 * configured once per deployment and is offered on both the tenant sign-in and
 * the platform-operator sign-in. The workspace slug is still required because
 * the backend uses it to select the tenant database and to scope account
 * linking; the platform page supplies the reserved "platform" workspace.
 */
export type LoginVariant = "tenant" | "platform";

const SSO_ENABLED_VARIANTS: ReadonlySet<LoginVariant> = new Set(["tenant", "platform"]);

export interface SsoEntryState {
  /** Whether the divider and provider button should render. */
  visible: boolean;
  /** Whether the provider button is disabled (e.g. no workspace entered). */
  disabled: boolean;
  /** Helper text shown directly under the button, or null. */
  hint: string | null;
}

export function ssoEntryState(
  providerEnabled: boolean,
  variant: LoginVariant,
  workspace: string,
): SsoEntryState {
  if (!providerEnabled || !SSO_ENABLED_VARIANTS.has(variant)) {
    return { visible: false, disabled: true, hint: null };
  }

  const needsWorkspace = workspace.trim().length === 0;
  return {
    visible: true,
    disabled: needsWorkspace,
    hint: needsWorkspace ? "Enter your workspace to use single sign-on." : null,
  };
}
