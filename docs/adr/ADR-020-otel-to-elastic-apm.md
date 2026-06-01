# ADR-020: OTEL → Elastic APM cho tracing backend

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 15
**Related:** ADR-018

## Context

OTEL SDK đã instrument code (Phase 13). Cần backend nhận trace. Options.

## Options

**A. Jaeger all-in-one:** UI riêng :16686. Standalone, đơn giản.

**B. Elastic APM Server (CHỌN):** Single-pane với logs trong Kibana. Hỗ trợ OTLP natively từ 8.0. Reuse ELK ecosystem.

**C. Tempo (Grafana stack):** Loại bỏ vì stack quyết định ELK (ADR-018).

## Decision

**Option B.** OTEL SDK config `OTEL_EXPORTER_OTLP_ENDPOINT=http://apm-server:8200`. APM Server forward → ES. Kibana APM UI visualize traces + logs cùng lúc (link by trace_id).

## Trade-offs

- APM Server thêm 1 service. Mitigation: nhẹ (~256Mi RAM, OTLP pass-through).
- Trace storage trong ES — log volume + trace volume cùng cluster. Mitigation: ES tách K8s prod (ADR-018).
- APM Server 8.x cần Kibana cài "APM integration" trước khi index templates tồn tại — operational gotcha cho first-time setup. Documented trong K8s README.

## Regret scenario

Nếu trace volume cao → swap Tempo / Jaeger backend, OTEL SDK chỉ đổi endpoint env. Reversibility: very high (OTLP is standard).
