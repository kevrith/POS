-- The Dashboard and Reports pages read sales and payments by date range every minute. Neither table had an index on
-- the date, so every such read walked the business's whole history and spilled to disk (Supabase "Disk IO Budget" warning).
--
-- IF NOT EXISTS: on a live database these can be created first, without blocking writes, in the SQL editor with
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS ... (same names); this migration is then a no-op there.

CREATE INDEX IF NOT EXISTS "Sale_businessId_createdAt_idx" ON "Sale"("businessId", "createdAt");

CREATE INDEX IF NOT EXISTS "Payment_createdAt_idx" ON "Payment"("createdAt");
