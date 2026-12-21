/**
 * Build-target aware URL helpers.
 *
 * The web deployment uses path parameters (`/students/123`). The native shell
 * is a static export, which cannot prerender arbitrary identifiers, so it uses
 * the equivalent query form (`/students/view?id=123`). Both targets share the
 * same pages and business logic; only the URL shape differs.
 *
 * NEXT_PUBLIC_APP_TARGET is inlined at build time, so the branch that does not
 * apply is removed from the bundle.
 */
export function isNativeTarget(): boolean {
  return process.env.NEXT_PUBLIC_APP_TARGET === "native";
}

/** Detail URL for a resource: path param on the web, query param natively. */
export function detailHref(base: string, id: string): string {
  const encoded = encodeURIComponent(id);
  return isNativeTarget() ? `${base}/view?id=${encoded}` : `${base}/${encoded}`;
}
