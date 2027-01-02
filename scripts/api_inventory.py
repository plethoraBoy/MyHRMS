#!/usr/bin/env python3
"""Generate (and verify) each domain service's OpenAPI contract from its
actual axum router registrations.

Source of truth: `.route("...", get(handler).post(handler))` calls under
`backend/services/<service>/src`, plus `.nest(...)` prefixes for merged
sub-routers (organization studio). Permissions are read from the
`require(&user, "...")` / `require_platform_perm(...)` calls in each handler.

Outputs per service (except the gateway, which aggregates):
  backend/services/<svc>/openapi/<svc>.openapi.json   (served at runtime)
  backend/services/<svc>/openapi/<svc>.openapi.yaml   (human-readable twin)
plus docs/API_INVENTORY.md.

Usage:
  python scripts/api_inventory.py          # check: exit 1 on any drift
  python scripts/api_inventory.py --write  # regenerate all artefacts
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVICES_DIR = ROOT / "backend" / "services"
DOCS_DIR = ROOT / "docs"

TITLES = {
    "auth": "Auth",
    "organization": "Organization & Platform",
    "employee": "Employee",
    "leave": "Leave",
    "notification": "Notification",
    "attendance": "Attendance",
    "payroll": "Payroll",
    "recruitment": "Recruitment",
    "performance": "Performance",
    "learning": "Learning",
    "expense": "Expense",
    "servicedesk": "Service Desk",
    "onboarding": "Onboarding",
    "projects": "Projects",
    "connect": "MyHRMS Connect",
}

METHOD_ORDER = ["get", "post", "put", "patch", "delete", "head", "trace", "options"]

# Composite deployables: their binary merges these domain services' routers (and
# may also add local routes of their own). The OpenAPI spec must describe the
# full surface the composite actually serves, so inventory generation unions the
# component services' routes with any local composite routes.
COMPOSITES = {
    "communications": ["notification", "connect"],
    "finance-payroll": ["payroll", "expense"],
    "people-workforce": ["employee", "leave", "attendance", "onboarding"],
    "talent-hiring": ["recruitment", "performance", "learning"],
    "work-management": ["projects", "servicedesk"],
}

# Operations that do not take a bearer token (login codes, SSO handshake).
PUBLIC_PATHS = {
    ("post", "/api/v1/auth/login"),
    ("post", "/api/v1/auth/refresh"),
    ("get", "/api/v1/auth/sso/config"),
    ("get", "/api/v1/auth/sso/start"),
    ("get", "/api/v1/auth/sso/callback"),
    ("post", "/api/v1/auth/sso/exchange"),
    ("get", "/api/v1/auth/saml/metadata"),
    ("get", "/api/v1/auth/saml/login"),
    ("post", "/api/v1/auth/saml/login"),
    ("post", "/api/v1/auth/saml/acs"),
    ("post", "/api/v1/auth/access/invites/accept"),
}


def balanced(text, open_idx):
    """Return the substring inside the parens starting at open_idx ('(')."""
    depth = 0
    i = open_idx
    while i < len(text):
        c = text[i]
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return text[open_idx + 1 : i]
        i += 1
    raise ValueError("unbalanced parens")


def fn_bodies(files):
    """Map bare fn name -> (file stem, permission list, is_internal)."""
    out = {}
    fn_re = re.compile(
        r"^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)\s*\(", re.M
    )
    raw_bodies = {}
    for f in files:
        text = f.read_text(encoding="utf-8", errors="ignore")
        matches = list(fn_re.finditer(text))
        for idx, m in enumerate(matches):
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
            raw_bodies.setdefault(m.group(1), (f.stem, text[m.start() : end]))
    # Permissions may sit in a helper the handler delegates to (e.g.
    # get_employee -> fetch_scoped); propagate a few levels to a fixpoint.
    perms_by_fn = {}
    for name, (_stem, body) in raw_bodies.items():
        perms_by_fn[name] = set(
            re.findall(r"require(?:_platform_perm)?\([^)]*?\"([a-z0-9_.*-]+)\"", body)
        )
    for _ in range(4):
        changed = False
        for name, (_stem, body) in raw_bodies.items():
            for callee, callee_perms in list(perms_by_fn.items()):
                called = re.search(rf"(?<![A-Za-z0-9_]){re.escape(callee)}\s*\(", body)
                if callee != name and called and not callee_perms <= perms_by_fn[name]:
                    perms_by_fn[name] |= callee_perms
                    changed = True
        if not changed:
            break
    for name, (stem, body) in raw_bodies.items():
        internal = "InternalAuth" in body.split("{", 1)[0] if "{" in body else False
        out.setdefault(name, (stem, (sorted(perms_by_fn[name]), internal)))
    return out


def parse_routes(svc_dir):
    """Return list of (path, method, handler_expr) from every .route(...) call."""
    src_files = sorted((svc_dir / "src").rglob("*.rs"))
    # .nest("prefix", crate::<module>::routes()) -> prefix for that module file.
    nest_prefix = {}
    for f in src_files:
        text = f.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r'\.nest\(\s*"([^"]+)"\s*,\s*([^)]*?)::routes\(\)', text):
            module = m.group(2).strip().split("::")[-1]
            nest_prefix[module] = m.group(1)

    routes = []
    for f in src_files:
        text = f.read_text(encoding="utf-8", errors="ignore")
        prefix = nest_prefix.get(f.stem, "")
        for m in re.finditer(r"\.route\(\s*\"", text):
            quote = text.index('"', m.start())
            endq = text.index('"', quote + 1)
            path = text[quote + 1 : endq]
            call = balanced(text, text.index("(", m.start()))
            for mm in re.finditer(r"\b(get|post|put|patch|delete|head|trace|options)\s*\(", call):
                inner = balanced(call, call.index("(", mm.start()))
                handler = inner.strip().split(",")[0].strip()
                routes.append((prefix + path, mm.group(1), handler))
    return routes, src_files


def resolve_handler(expr, bodies):
    """('module::fn' | 'fn') -> (fn name, permissions, internal)."""
    parts = [p for p in expr.split("::") if p and p != "crate"]
    if not parts:
        return expr, [], False
    fn_name = parts[-1]
    module = parts[0] if len(parts) > 1 else None
    hit = bodies.get(fn_name)
    if hit is None:
        return fn_name, [], False
    stem, (perms, internal) = hit
    if module and stem != module and stem != "mod":
        # Bare-name collision across files: only trust module matches.
        return fn_name, [], internal
    return fn_name, perms, internal


def macro_handler_permissions(files):
    """Pick up permissions declared by macro invocations that generate handlers.

    Some handlers are generated (e.g. transition_handler!(approve_run, ..., "payroll.approve"))
    so there is no `fn` body to scan. We extract (fn_name, [perm]) from common
    macro shapes so the inventory reflects the real enforcement in the macro.
    """
    out = {}
    # transition_handler!(fn_name, method_ident, "perm.literal")
    pat = re.compile(r"\btransition_handler!\s*\(\s*(\w+)\s*,\s*\w+\s*,\s*\"([a-z0-9_.*-]+)\"\s*\)")
    for f in files:
        text = f.read_text(encoding="utf-8", errors="ignore")
        for m in pat.finditer(text):
            out.setdefault(m.group(1), set()).add(m.group(2))
    return out


def build_operations(svc):
    svc_dir = SERVICES_DIR / svc
    raw, files = parse_routes(svc_dir)
    bodies = fn_bodies(files)
    macro_perms = macro_handler_permissions(files)
    # Composites serve merged domain routers too; include their routes so the
    # composite's OpenAPI describes the surface it actually exposes.
    for component in COMPOSITES.get(svc, []):
        comp_dir = SERVICES_DIR / component
        comp_raw, comp_files = parse_routes(comp_dir)
        # Keep only API/internal routes; health/metrics are owned by the
        # composite binary and would duplicate across components.
        comp_raw = [
            (p, m, h) for (p, m, h) in comp_raw
            if p.startswith("/api/") or p.startswith("/internal/")
        ]
        raw = comp_raw + raw
        for k, v in fn_bodies(comp_files).items():
            bodies.setdefault(k, v)
        for k, v in macro_handler_permissions(comp_files).items():
            macro_perms.setdefault(k, set()).update(v)
    ops = {}  # path -> method -> (handler fn, perms, internal)
    duplicates = []
    for path, method, handler_expr in raw:
        fn_name, perms, internal = resolve_handler(handler_expr, bodies)
        if not perms and fn_name in macro_perms:
            perms = sorted(macro_perms[fn_name])
        slot = ops.setdefault(path, {})
        if method in slot:
            duplicates.append(f"{method.upper()} {path}")
        slot[method] = (fn_name, perms, internal)
    if duplicates:
        raise SystemExit(f"{svc}: duplicate route registrations: {sorted(set(duplicates))}")
    return ops


def is_public(path):
    return path.startswith("/api/") and not path.endswith("openapi.json")


def error_ref():
    return {"$ref": "#/components/schemas/Error"}


def success_response():
    return {
        "description": "Success envelope: { data, meta? }",
        "content": {
            "application/json": {
                "schema": {"$ref": "#/components/schemas/ApiResponse"}
            }
        },
    }


def operation(path, method, handler, perms):
    params = []
    for name in re.findall(r"\{(\w+)\}", path):
        params.append(
            {
                "name": name,
                "in": "path",
                "required": True,
                "schema": {"type": "string", "format": "uuid" if "id" in name else "string"},
            }
        )
    responses = {"200": success_response()}
    if path and "{" in path:
        responses["404"] = {"description": "Not found", "content": {"application/json": {"schema": error_ref()}}}
    if method != "get":
        responses["409"] = {"description": "Conflict", "content": {"application/json": {"schema": error_ref()}}}
        responses["422"] = {"description": "Validation failed", "content": {"application/json": {"schema": error_ref()}}}
    responses["401"] = {"description": "Authentication required", "content": {"application/json": {"schema": error_ref()}}}
    responses["403"] = {"description": "Permission denied", "content": {"application/json": {"schema": error_ref()}}}
    responses["500"] = {"description": "Internal error", "content": {"application/json": {"schema": error_ref()}}}

    summary = handler.replace("_", " ").strip().capitalize() if handler else f"{method} {path}"
    suffix = re.sub(r"[^0-9A-Za-z]+", "_", path).strip("_")
    op_id = f"{handler}_{method}_{suffix}" if handler else f"{method}_{suffix}"
    op = {"summary": summary, "operationId": op_id, "responses": responses}
    if params:
        op["parameters"] = params
    if perms:
        op["x-required-permissions"] = perms
    if (method, path) in PUBLIC_PATHS:
        op["security"] = []
    return op


def build_spec(svc, ops, path_filter=None, title=None):
    title = title or f"MyHRMS {TITLES.get(svc, svc)} API"
    paths = {}
    for path in sorted(ops):
        if not is_public(path):
            continue
        if path_filter and not path_filter(path):
            continue
        item = {}
        for method in METHOD_ORDER:
            if method in ops[path]:
                handler, perms, _internal = ops[path][method]
                item[method] = operation(path, method, handler, perms)
        if item:
            paths[path] = item
    return {
        "openapi": "3.0.3",
        "info": {
            "title": title,
            "version": "1.0.0",
            "description": (
                "Generated from the service's axum router by scripts/api_inventory.py; "
                "do not edit by hand. Authentication: Authorization: Bearer <JWT> on every "
                "operation not marked security: []. Tenant context comes from the signed "
                "tenant id claim in the token, never from request input. "
                "x-required-permissions lists the backend permission codes enforced by the "
                "handler (empty when the handler only needs an authenticated user). "
                "List endpoints accept ?page=&per_page= where the handler paginates. "
                "Internal (/internal/*) service-to-service routes are intentionally excluded."
            ),
        },
        "servers": [{"url": "/"}],
        "security": [{"bearerAuth": []}],
        "components": {
            "securitySchemes": {
                "bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}
            },
            "schemas": {
                "ApiResponse": {
                    "type": "object",
                    "required": ["data"],
                    "properties": {
                        "data": {},
                        "meta": {"type": "object", "additionalProperties": True},
                    },
                },
                "Error": {
                    "type": "object",
                    "required": ["error"],
                    "properties": {
                        "error": {
                            "type": "object",
                            "required": ["code", "message"],
                            "properties": {
                                "code": {
                                    "type": "string",
                                    "enum": [
                                        "AUTH_REQUIRED",
                                        "MFA_REQUIRED",
                                        "FORBIDDEN",
                                        "NOT_FOUND",
                                        "CONFLICT",
                                        "VALIDATION_ERROR",
                                        "ACCOUNT_LOCKED",
                                        "INTERNAL_ERROR",
                                    ],
                                },
                                "message": {"type": "string"},
                            },
                        }
                    },
                },
            },
        },
        "paths": paths,
    }


def yaml_scalar(v):
    if v is True:
        return "true"
    if v is False:
        return "false"
    if v is None:
        return "null"
    if isinstance(v, (int, float)):
        return str(v)
    return json.dumps(v, ensure_ascii=False)


def emit_yaml(value, indent=0):
    pad = "  " * indent
    if isinstance(value, dict):
        if not value:
            return pad + "{}"
        lines = []
        for k, v in value.items():
            key = yaml_scalar(str(k))
            if isinstance(v, dict) and v:
                lines.append(f"{pad}{key}:")
                lines.append(emit_yaml(v, indent + 1))
            elif isinstance(v, list) and v:
                lines.append(f"{pad}{key}:")
                lines.append(emit_yaml(v, indent + 1))
            else:
                lines.append(f"{pad}{key}: {emit_yaml(v, 0).strip()}")
        return "\n".join(lines)
    if isinstance(value, list):
        if not value:
            return pad + "[]"
        lines = []
        for item in value:
            if isinstance(item, (dict, list)) and item:
                sub = emit_yaml(item, indent + 1)
                sub_lines = sub.split("\n")
                first = sub_lines[0][len(pad) + 2 :]
                lines.append(f"{pad}- {first}")
                lines.extend(sub_lines[1:])
            else:
                lines.append(f"{pad}- {emit_yaml(item, 0).strip()}")
        return "\n".join(lines)
    return pad + yaml_scalar(value)


def artefacts(svc):
    """Yield (json_path, yaml_path, spec) for a service."""
    ops = build_operations(svc)
    out_dir = SERVICES_DIR / svc / "openapi"
    yield (out_dir / f"{svc}.openapi.json", out_dir / f"{svc}.openapi.yaml",
           build_spec(svc, ops))
    if svc == "organization":
        yield (out_dir / "platform.openapi.json", out_dir / "platform.openapi.yaml",
               build_spec(svc, ops, path_filter=lambda p: p.startswith("/api/v1/platform"),
                          title="MyHRMS Platform API"))


def inventory_md(all_ops):
    lines = [
        "# MyHRMS API inventory",
        "",
        "Generated by `scripts/api_inventory.py` from the axum routers in",
        "`backend/services/*/src`. Regenerate with `--write`; check mode fails",
        "on drift between routers and the committed OpenAPI artefacts. The",
        "gateway (`GET /openapi.json`) aggregates the per-service documents.",
        "",
    ]
    total_public = total_ops = total_internal = 0
    for svc in sorted(all_ops):
        ops = all_ops[svc]
        public_paths = [p for p in ops if is_public(p)]
        public_ops = sum(len(ops[p]) for p in public_paths)
        internal_paths = [p for p in ops if p.startswith("/internal/")]
        internal_ops = sum(len(ops[p]) for p in internal_paths)
        # Composites are deployment wrappers; count only routes not already
        # provided by a component service to keep totals non-duplicative.
        if svc in COMPOSITES:
            component_paths = set()
            for comp in COMPOSITES[svc]:
                component_paths.update(all_ops.get(comp, {}).keys())
            local_public = [p for p in public_paths if p not in component_paths]
            local_internal = [p for p in internal_paths if p not in component_paths]
            total_public += len(local_public)
            total_ops += sum(len(ops[p]) for p in local_public)
            total_internal += sum(len(ops[p]) for p in local_internal)
        else:
            total_public += len(public_paths)
            total_ops += public_ops
            total_internal += internal_ops
        note = " (composite deployable)" if svc in COMPOSITES else ""
        lines.append(f"## {TITLES.get(svc, svc)} (`{svc}`){note} — {public_ops} operations, {internal_ops} internal")
        lines.append("")
        # Doc endpoints served by this service.
        lines.append("| Method | Path | Handler | Required permissions |")
        lines.append("|---|---|---|---|")
        for path in sorted(public_paths):
            for method in METHOD_ORDER:
                if method not in ops[path]:
                    continue
                handler, perms, _ = ops[path][method]
                lines.append(
                    f"| {method.upper()} | `{path}` | `{handler}` | {', '.join(perms) or 'authenticated'} |"
                )
        if internal_paths:
            lines.append("")
            lines.append("Internal (token-protected, excluded from OpenAPI):")
            lines.append("")
            lines.append("| Method | Path |")
            lines.append("|---|---|")
            for path in sorted(internal_paths):
                for method in METHOD_ORDER:
                    if method in ops[path]:
                        lines.append(f"| {method.upper()} | `{path}` |")
        lines.append("")
    lines.insert(7, f"**Totals: {total_ops} public operations on {total_public} paths, "
                    f"{total_internal} internal operations.**")
    lines.append("## Gateway")
    lines.append("")
    lines.append("- `/api/v1/<domain>/...` routes by domain prefix to the owning service.")
    lines.append("- `/platform/api/v1/...` rewrites to the existing `/api/v1/platform/...` contract")
    lines.append("  (`tenants` -> `organizations`, `billing/invoices` -> `invoices`,")
    lines.append("  `monitoring/services` -> `service-health`).")
    lines.append("- `/openapi.json` and `/api/openapi.json` aggregate every service document;")
    lines.append("  unreachable services are listed under `x-unavailable-services`.")
    lines.append("- Canonical aliases with no second implementation: `/api/v1/organizations*`")
    lines.append("  (organization), `/api/v1/sessions*` (auth), `/api/v1/leave/requests*` (leave),")
    lines.append("  `/api/v1/payroll/cycles*` (payroll), employee history/employment/documents/")
    lines.append("  transfers/separations (employee).")
    lines.append("")
    return "\n".join(lines)


def main():
    write = "--write" in sys.argv
    services = sorted(p.name for p in SERVICES_DIR.iterdir() if p.is_dir() and p.name != "gateway")
    all_ops = {}
    failures = []

    for svc in services:
        all_ops[svc] = build_operations(svc)

    for svc in services:
        for json_path, yaml_path, spec in artefacts(svc):
            json_text = json.dumps(spec, indent=2, ensure_ascii=False) + "\n"
            yaml_text = emit_yaml(spec) + "\n"
            if write:
                json_path.parent.mkdir(parents=True, exist_ok=True)
                json_path.write_text(json_text, encoding="utf-8")
                yaml_path.write_text(yaml_text, encoding="utf-8")
            else:
                for path, expected in ((json_path, json_text), (yaml_path, yaml_text)):
                    actual = path.read_text(encoding="utf-8") if path.exists() else None
                    if actual != expected:
                        failures.append(f"drift: {path.relative_to(ROOT)} (run --write)")

    md_text = inventory_md(all_ops)
    md_path = DOCS_DIR / "API_INVENTORY.md"
    if write:
        md_path.write_text(md_text, encoding="utf-8")
    elif not md_path.exists() or md_path.read_text(encoding="utf-8") != md_text:
        failures.append("drift: docs/API_INVENTORY.md (run --write)")

    if failures:
        print("\n".join(failures))
        return 1
    total = 0
    for svc, v in all_ops.items():
        if svc in COMPOSITES:
            component_paths = set()
            for comp in COMPOSITES[svc]:
                component_paths.update(all_ops.get(comp, {}).keys())
            total += sum(
                len(v[m]) for m in v
                if is_public(m) and m not in component_paths
            )
        else:
            total += sum(len(v[m]) for m in v if is_public(m))
    print(f"OK: {len(services)} services, {total} public operations, no drift"
          + (" (written)" if write else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
