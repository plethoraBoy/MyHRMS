# MyHRMS — Kubernetes manifests (minimal / local-k3s oriented)

Minimal plain-YAML manifests for deploying the MyHRMS Rust backend to Kubernetes.
They cover the 13 deployable HTTP services, PostgreSQL, Redis, and ClamAV.

> **Not deployed.** These manifests were only client-side validated (no `kubectl apply` to a server).

## Contents

| File | Purpose |
|---|---|
| `00-namespace.yaml` | `myhrms` namespace |
| `01-configmap.yaml` | Non-secret config (URLs, ports, APP_ENV, issuer, CORS, etc.) |
| `02-secret.example.yaml` | **Placeholders only** — copy to `secret.yaml` and fill in |
| `10-postgres.yaml` | PostgreSQL 17 StatefulSet + Service + 10Gi PVC |
| `11-redis.yaml` | Redis 7 Deployment + Service |
| `12-clamav.yaml` | ClamAV Deployment + Service (internal :3310, no host port) |
| `20-apps.yaml` | 13 app Deployments + ClusterIP Services |
| `30-ingress.yaml` | Ingress routing public traffic to `gateway` only |
| `README.md` | This file |

## Services / ports / probe contract

All 13 app services bind `BIND_ADDR=0.0.0.0:<port>` and expose:

- `GET /healthz` → `200` (liveness)
- `GET /readyz` → `200` (readiness)

| Service | Port | Notes |
|---|---:|---|
| gateway | 8080 | **Only public entry** (Ingress target). Also serves `/metrics`, `/openapi.json`. Needs `REDIS_URL` + all `*_URL` upstreams. |
| auth | 8081 | |
| organization | 8082 | Compose mounts the docker socket for tenant provisioning (dev-only); **not** included here. |
| people-workforce | 8083 | |
| communications | 8085 | |
| finance-payroll | 8087 | |
| talent-hiring | 8088 | |
| work-management | 8094 | Requires ClamAV (`CLAMAV_HOST=clamav`, `CLAMAV_PORT=3310`). Scans fail closed (503) until clamd is ready. |
| school-core | 8095 | |
| school-student | 8096 | |
| school-health | 8097 | |
| school-pharmacy | 8098 | |
| school-reporting | 8099 | |

In-cluster upstream URLs use `http://<service-name>:<port>` (set in `01-configmap.yaml`).

## Images (map from `docker compose build`)

`docker-compose.yml` builds each service as `myhrms-<service>` (e.g. `myhrms-gateway`,
`myhrms-auth`, ... `myhrms-school-reporting`). The manifests reference
`myhrms-<service>:latest` with `imagePullPolicy: IfNotPresent`.

For a real cluster, tag/push to your registry and override the image (kustomize image
override, or edit the `image:` fields), e.g.:

```powershell
docker compose build
# then tag/push, for example:
# docker tag myhrms-gateway:latest <registry>/myhrms-gateway:<tag>
# docker push <registry>/myhrms-gateway:<tag>
```

## Secrets (required before the apps can become ready)

`02-secret.example.yaml` contains **PLACEHOLDERS ONLY**. Do not commit real secrets.

1. Copy the example (the real file is gitignored):
   ```powershell
   Copy-Item deploy/k8s/02-secret.example.yaml deploy/k8s/secret.yaml
   ```
2. Edit `deploy/k8s/secret.yaml` and replace every `CHANGE_ME_*` value with strong random values.
   - `DATABASE_URL` must match `POSTGRES_USER/POSTGRES_DB` (ConfigMap) and `POSTGRES_PASSWORD` (Secret).
   - `JWT_SECRET` should be >= 48 random bytes.
3. Apply the secret (or use your secret manager / sealed-secrets / external-secrets):
   ```powershell
   kubectl apply -f deploy/k8s/secret.yaml
   ```

`deploy/k8s/secret.yaml` is ignored by the root `.gitignore` (added by this change).

**Fail-closed note:** `APP_ENV=production` is set in the ConfigMap. Services refuse to
start or fail readiness when required secrets are missing/weak or mandatory dependencies
are unavailable (e.g. ClamAV for `work-management`, Redis for gateway rate limiting).
This is intentional.

## Apply order

```powershell
# 1) namespace + config + secrets
kubectl apply -f deploy/k8s/00-namespace.yaml
kubectl apply -f deploy/k8s/01-configmap.yaml
kubectl apply -f deploy/k8s/secret.yaml            # your real secret (NOT the .example)

# 2) infrastructure
kubectl apply -f deploy/k8s/10-postgres.yaml
kubectl apply -f deploy/k8s/11-redis.yaml
kubectl apply -f deploy/k8s/12-clamav.yaml

# 3) app services + ingress
kubectl apply -f deploy/k8s/20-apps.yaml
kubectl apply -f deploy/k8s/30-ingress.yaml
```

Or apply the YAML files explicitly (avoids `README.md` being parsed as a resource):

```powershell
kubectl apply -f deploy/k8s/00-namespace.yaml -f deploy/k8s/01-configmap.yaml -f deploy/k8s/secret.yaml `
  -f deploy/k8s/10-postgres.yaml -f deploy/k8s/11-redis.yaml -f deploy/k8s/12-clamav.yaml `
  -f deploy/k8s/20-apps.yaml -f deploy/k8s/30-ingress.yaml
```

## Ingress / TLS

`30-ingress.yaml` routes `hrms.example.local` → `gateway:8080` (the only public entry).
Replace the host, set the correct `ingressClassName`/annotations for your controller
(k3s/Traefik is the default shown), and create the TLS secret named `myhrms-tls`
(or wire cert-manager).

## Validation (client-side only, no cluster changes applied)

Validated against the local k3s container (`kiri-k8s`, `kubectl v1.37.1+k3s1`, context `default`)
using client dry-run (does **not** contact/apply to the server):

```powershell
docker cp deploy/k8s kiri-k8s:/tmp/myhrms-k8s
docker exec kiri-k8s sh -c 'kubectl apply --dry-run=client -f /tmp/myhrms-k8s/00-namespace.yaml -f /tmp/myhrms-k8s/01-configmap.yaml -f /tmp/myhrms-k8s/02-secret.example.yaml -f /tmp/myhrms-k8s/10-postgres.yaml -f /tmp/myhrms-k8s/11-redis.yaml -f /tmp/myhrms-k8s/12-clamav.yaml -f /tmp/myhrms-k8s/20-apps.yaml -f /tmp/myhrms-k8s/30-ingress.yaml'
```

Actual result (verbatim summary):

```text
namespace/myhrms created (dry run)
configmap/myhrms-config created (dry run)
secret/myhrms-secrets created (dry run)
service/postgres created (dry run)
statefulset.apps/postgres created (dry run)
service/redis created (dry run)
deployment.apps/redis created (dry run)
service/clamav created (dry run)
deployment.apps/clamav created (dry run)
service/gateway created (dry run)
deployment.apps/gateway created (dry run)
service/auth created (dry run)
deployment.apps/auth created (dry run)
service/organization created (dry run)
deployment.apps/organization created (dry run)
service/people-workforce created (dry run)
deployment.apps/people-workforce created (dry run)
service/communications created (dry run)
deployment.apps/communications created (dry run)
service/finance-payroll created (dry run)
deployment.apps/finance-payroll created (dry run)
service/talent-hiring created (dry run)
deployment.apps/talent-hiring created (dry run)
service/work-management created (dry run)
deployment.apps/work-management created (dry run)
service/school-core created (dry run)
deployment.apps/school-core created (dry run)
service/school-student created (dry run)
deployment.apps/school-student created (dry run)
service/school-health created (dry run)
deployment.apps/school-health created (dry run)
service/school-pharmacy created (dry run)
deployment.apps/school-pharmacy created (dry run)
service/school-reporting created (dry run)
deployment.apps/school-reporting created (dry run)
ingress.networking.k8s.io/myhrms-gateway created (dry run)
```

**35 resources, 0 errors** (client dry-run). No manifests were applied to the cluster.

## Hardening additions (item 12)

- `40-pdb.yaml` — one `PodDisruptionBudget` per Deployment (`maxUnavailable: 1`).
- `41-networkpolicy.yaml` — default-deny ingress, an explicit same-namespace
  allow (preserves gateway→service and service→postgres/redis/clamav calls), and
  an ingress-controller (`kube-system` Traefik) → gateway allow on 8080. Egress
  stays open for external email/SMS/S3/AI providers; tighten later.
- `30-ingress.yaml` — cert-manager + Traefik/nginx annotations (replace the
  `letsencrypt-prod` ClusterIssuer or remove them for a manual TLS secret).
- `kustomization.yaml` — single place to set the registry path/tag for all 13
  images. Validate/render with:

```powershell
docker cp deploy/k8s kiri-k8s:/tmp/k8s
docker exec kiri-k8s kubectl apply --dry-run=client -k /tmp/k8s
```

The plain-file validation in the next section still works without Kustomize.
These manifests are a starting point, not a production-hardened release
(no egress policies, no HPA, no registry pull secrets, no backup CronJob).

## Assumptions / notes

- Plain manifests (no Helm/kustomize required). `kubectl apply --dry-run=client -f deploy/k8s/` over the whole directory will fail because `README.md` is not a Kubernetes resource; validate/apply the `*.yaml` files explicitly as shown above.
- Postgres/Redis/ClamAV use the same image digest pins as `docker-compose.yml`. ClamAV needs time on first boot to download signatures; its readiness probe allows for this and `work-management` fails closed until scans work.
- `organization`'s dev-only docker-socket mount (tenant provisioning host engine) is intentionally omitted; configure that separately if needed.
- The gateway is the only Ingress target. Internal services remain `ClusterIP` only.
- `APP_ENV=production` + placeholder secrets means pods will not become healthy until real secrets are supplied — by design.
