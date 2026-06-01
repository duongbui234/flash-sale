# Kubernetes Manifests — flash-sale-api

Phase 14 deliverable. Manifests only — cluster provisioning + CI/CD pipeline deferred.

## Layout

```
deploy/k8s/
├── base/                        # Canonical resources
│   ├── namespace.yaml
│   ├── serviceaccount.yaml
│   ├── configmap.yaml           # Non-secret env (TTL, channel name, shutdown budgets)
│   ├── secret.example.yaml      # TEMPLATE — copy to secret.yaml + fill real values (gitignored)
│   ├── service.yaml             # ClusterIP :3000
│   ├── deployment.yaml          # 3 replicas, rolling update, probes, securityContext, preStop
│   ├── pdb.yaml                 # minAvailable=2
│   ├── hpa.yaml                 # CPU 70% / mem 80% → scale 3..20
│   ├── ingress.yaml             # nginx + cert-manager TLS
│   └── kustomization.yaml
└── overlays/
    ├── dev/                     # replicas=1, smaller resources, api.dev.flashsale.vn
    ├── staging/                 # replicas=2, api.staging.flashsale.vn
    └── prod/                    # base defaults, api.flashsale.vn
```

## Prerequisites trên cluster

- nginx-ingress-controller
- cert-manager + ClusterIssuer `letsencrypt-prod`
- metrics-server (cho HPA)
- (Phase 16) External Secrets Operator hoặc Sealed Secrets thay thế `secret.yaml` git-tracked

## Build & push image

```bash
# From repo root
docker build -f backend/Dockerfile -t registry.example.com/flash-sale-api:v0.14.0 .
docker push registry.example.com/flash-sale-api:v0.14.0
```

## Deploy flow

```bash
# 1. One-time: create real secret
cp deploy/k8s/base/secret.example.yaml deploy/k8s/base/secret.yaml
# Edit with real values, then:
kubectl apply -f deploy/k8s/base/secret.yaml

# 2. Update image tag in overlay
cd deploy/k8s/overlays/prod
kustomize edit set image registry.example.com/flash-sale-api=registry.example.com/flash-sale-api:v0.14.0

# 3. Preview manifests (dry-run)
kubectl kustomize deploy/k8s/overlays/prod | kubectl apply --dry-run=client -f -

# 4. Apply
kubectl apply -k deploy/k8s/overlays/prod

# 5. Watch rollout
kubectl rollout status deployment/flash-sale-api -n flash-sale-prod

# 6. Rollback if needed
kubectl rollout undo deployment/flash-sale-api -n flash-sale-prod
```

## Shutdown timing (align với Phase 13 ShutdownService)

`terminationGracePeriodSeconds: 45` = 15s preStop sleep + 27s shutdown budget + 3s buffer.

| T (s) | Event |
|---|---|
| 0 | K8s sends termination signal + preStop hook starts (sleep 15) |
| 0-5 | Pod removed from Service endpoints, iptables propagation |
| 15 | preStop done → SIGTERM sent to container |
| 15-17 | ShutdownService Phase 1: ready=false, drain HTTP keepalive |
| 17-37 | ShutdownService Phase 2: wait in-flight, close consumers |
| 37-42 | ShutdownService Phase 3: close DB/Redis/RabbitMQ |
| 42 | Process exits cleanly |
| 45 | terminationGracePeriodSeconds — last-resort SIGKILL |

**preStop sleep is critical**: K8s removes endpoint and sends SIGTERM in parallel. Without preStop, the 0-5s window of iptables propagation can still route requests to a terminating pod. Sleeping 15s in preStop ensures cluster-wide endpoint propagation BEFORE the process starts shutting down.

## Tuning HPA

Default scales 3-20 pods based on CPU 70% / memory 80%. Adjust trong `base/hpa.yaml` hoặc qua patch trong overlay. Phase 15 sẽ add custom metric (RabbitMQ queue depth via KEDA).

## Verify locally (without cluster)

```bash
# Build base
kubectl kustomize deploy/k8s/base | head -50

# Build any overlay
kubectl kustomize deploy/k8s/overlays/dev
kubectl kustomize deploy/k8s/overlays/staging
kubectl kustomize deploy/k8s/overlays/prod
```

## Out of scope cho Phase 14 (defer)

- Cluster provisioning (kubeadm/EKS/GKE/AKS) — infra ops
- CI/CD pipeline build → push → kubectl apply — Phase 17 hoặc dedicated CI phase
- External Secrets Operator / Sealed Secrets — Phase 16 (security hardening)
- NetworkPolicy hardening — Phase 16
- Custom-metric HPA (queue depth, RPS) — Phase 15 + KEDA
- Service mesh (Istio/Linkerd) — Stage 3 microservices
