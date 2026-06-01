# ADR-019: Kustomize manifests (không Helm) cho observability stack

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 15
**Related:** ADR-017 (Phase 14 K8s deploy target)

## Context

K8s deploy stack có 2 approaches: Helm chart (kube-prometheus-stack — chuẩn industry) hoặc Kustomize manifests (control hoàn toàn, không CRD overhead).

## Options

**A. kube-prometheus-stack Helm:** ~30+ resources, Operator CRDs, monitoring rules built-in. Nặng nhưng "best practice".

**B. Kustomize manifests (CHỌN):** Đồng bộ Phase 14 pattern. Mỗi resource một YAML file riêng. Dev đọc + debug dễ hơn.

## Decision

**Option B (Kustomize).** Project mid-size, ít engineer, ưu tiên "đọc hiểu rõ" hơn "best practice complex". Phase 14 đã thiết lập pattern này cho backend deploy.

## Trade-offs

- Không có ServiceMonitor CRD auto-discovery — Phase 15 dùng `kubernetes_sd_configs` + annotations thay (cũng work, ít abstraction hơn).
- Manual rule sync khi upstream community rules update. Mitigation: pin upstream rules source khi import.
- Built-in dashboards (e.g., Node Exporter Full) phải import manually qua Grafana UI thay vì có sẵn trong Helm.

## Regret scenario

Khi K8s deploy scale lên Stage 3 microservices (multi-service monitoring) → switch sang Operator + ServiceMonitor cleaner. Reversibility: medium-high (Operator có thể migrate from raw manifests).
