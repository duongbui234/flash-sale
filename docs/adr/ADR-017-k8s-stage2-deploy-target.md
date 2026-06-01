# ADR-017: K8s as Stage 2 Deploy Target

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 14

## Context

Stage 2 (Production Hardening) cần zero-downtime deploy + multi-instance scaling. Options range from PM2 cluster trên single VM tới full K8s với HPA.

## Options

**A. PM2 cluster mode** (suggested trong original impl_phase14.md): Đơn giản, single VM. Nhược: vertical scaling only, không có built-in multi-host failover.

**B. Docker Compose multi-host:** Slightly more complex. No native rolling update.

**C. Kubernetes (CHỌN):** Industry-standard orchestration. Ưu: declarative, HPA, multi-host, PDB, mature ecosystem. Nhược: ops overhead.

## Decision

**Option C.** K8s cho Stage 2. Phase 13 đã ship probes (`/health/{live,ready}`) + graceful shutdown (ShutdownService 27s budget). Phase 14 deliverable: Kustomize manifests dưới `deploy/k8s/` với rolling update strategy (maxUnavailable=0, maxSurge=1), PDB (minAvailable=2), HPA (CPU 70% / mem 80%, 3-20 replicas), security contexts (non-root uid 1001, readOnlyRootFilesystem, drop ALL caps).

`terminationGracePeriodSeconds: 45` = 15s preStop sleep + 27s shutdown + 3s buffer. preStop sleep critical để kube-proxy drain endpoints trước khi SIGTERM.

Cluster provisioning (kubeadm/EKS/GKE), CI/CD pipeline, External Secrets — defer tới phases sau.

## Trade-offs

- **Ops complexity:** K8s learning curve. Mitigation: standard manifests, documented commands trong `deploy/k8s/README.md`.
- **Cost:** Control plane overhead (~$70/mo managed services). Mitigation: justified by HA + autoscale value at flash sale traffic.

## Regret scenario

Nếu team < 3 engineers và traffic < 1K RPS sustained: K8s overkill. Reversibility: manifests work locally với kind/minikube; có thể downgrade về docker-compose mà không mất application code.

## Phase 14 deliverables

```
backend/Dockerfile             # Multi-stage (deps/build/runtime), tini, non-root
deploy/k8s/base/               # Canonical (8 resources)
deploy/k8s/overlays/dev/       # 1 replica, smaller resources
deploy/k8s/overlays/staging/   # 2 replicas
deploy/k8s/overlays/prod/      # base defaults
deploy/k8s/README.md           # Deploy + rollback flow + shutdown timing
```
