-- Phase 5.6c — Drop redundant single-column index trên product_skus(product_id).
--
-- Lý do: composite `product_skus_product_id_status_idx` (product_id, status)
-- đã serve cùng access pattern qua leftmost-prefix matching. Giữ cả 2 lãng phí
-- 4.9 MB disk + double index maintenance trên INSERT/UPDATE. Verify qua
-- pg_stats: status n_distinct=1 → composite hiện không lợi hơn single về
-- selectivity, nhưng nếu sau này business soft-deactivate SKU (status=0)
-- composite mới phát huy → giữ composite, drop single là chắc chắn nhất.
--
-- Verify trước khi run: SELECT idx_scan FROM pg_stat_user_indexes WHERE
--   indexrelname = 'product_skus_product_id_idx'  (~300k scans, hot)
-- Sau khi drop, traffic sẽ flip sang composite. Re-check pg_stat sau 1 ngày.

DROP INDEX IF EXISTS "catalog"."product_skus_product_id_idx";
