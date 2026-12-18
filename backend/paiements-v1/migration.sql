BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.invoice_payments
 ADD COLUMN IF NOT EXISTS request_id uuid,
 ADD COLUMN IF NOT EXISTS request_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS invoice_payments_request_uq
 ON public.invoice_payments(user_id,invoice_id,request_id);
COMMIT;
