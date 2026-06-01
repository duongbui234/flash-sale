# ADR-018: ELK + Prometheus + Grafana observability stack

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 15

## Context

Phase 15 cần 3-pillar observability: metrics, logs, traces. Có nhiều stack options modern.

## Options

**A. Grafana stack (Loki + Tempo + Prometheus + Grafana):** Light, single-pane Grafana UI cho 3 pillars. Loki cheap storage. Modern.

**B. ELK + Prometheus + Grafana (CHỌN):** Elasticsearch + Logstash + Kibana cho logs, Prometheus + Grafana cho metrics, Elastic APM (qua APM Server) cho traces. 2 UI (Kibana + Grafana) nhưng "industry standard" cho enterprise. Phase 11 đã có ES → tận dụng.

**C. SaaS (Datadog / New Relic):** Operational simplicity nhưng cost cao + vendor lock-in.

## Decision

**Option B (ELK + Prom + Grafana).** Ngầm justify:
- Phase 11 đã chạy ES → reuse local, tách K8s
- Elastic APM hỗ trợ OTLP natively từ 8.0 — OTEL SDK Phase 13 work seamlessly
- Grafana visualize metrics; Kibana logs + APM traces

## Trade-offs

- 2 UI thay vì 1 (Loki/Tempo trong Grafana). Mitigation: dashboards link cross-tool.
- ELK heavier RAM (ES 1.5Gi+). Mitigation: local reuse, K8s separate cluster.
- Winston ES transport ship trực tiếp tới ES (không qua Logstash) cho simplicity; Logstash vẫn deploy cho Filebeat (K8s pod logs) và TCP JSON input. Đỡ Logstash bottleneck cho Winston path.

## Regret scenario

Nếu log volume cao + Loki cost <40% ELK → migrate logs sang Loki, giữ Kibana cho APM only. Reversibility: medium (winston transport swap + ingestion pipeline rewrite).
