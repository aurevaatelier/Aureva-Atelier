-- Guest-order lookup by normalised e-mail (trim + lower-case), so historical orders match whatever
-- spelling was stored. Partial: only unclaimed (guest) orders are indexed. Additive; no data changes.
CREATE INDEX "orders_guest_email_norm_idx" ON "orders" (lower(btrim("email"))) WHERE "userId" IS NULL;
