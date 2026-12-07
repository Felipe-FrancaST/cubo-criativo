-- Execute antes de publicar. Não altera valores nem validade de cupons existentes.
BEGIN;
CREATE TABLE IF NOT EXISTS public.vip_present_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  rewards jsonb NOT NULL CHECK (jsonb_typeof(rewards) = 'array' AND jsonb_array_length(rewards) = 20),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vip_present_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vip_present_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.vip_present_settings TO service_role;
ALTER TABLE public.vip_present_rolls ADD COLUMN IF NOT EXISTS prize_email_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS prize_resolved_at timestamptz;
CREATE INDEX IF NOT EXISTS vip_present_claim_alert_idx ON public.vip_present_rolls (claimed_at DESC) WHERE roll_value = 20 AND claimed_at IS NOT NULL;
UPDATE public.coupons SET applies_to = 'both' WHERE source = 'vip_present_d20' AND applies_to IS DISTINCT FROM 'both';

-- Cupom e rolagem são gravados na mesma transação. Serializa rolagens concorrentes do mesmo ciclo.
CREATE OR REPLACE FUNCTION public.create_vip_present_roll_atomic(p_roll jsonb, p_coupon jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  r public.vip_present_rolls%ROWTYPE;
  c public.coupons%ROWTYPE;
  previous public.vip_present_rolls%ROWTYPE;
BEGIN
  r := jsonb_populate_record(NULL::public.vip_present_rolls, p_roll);
  PERFORM pg_advisory_xact_lock(hashtextextended(r.user_id::text || ':' || r.cycle_key::text, 0));
  SELECT * INTO previous FROM public.vip_present_rolls WHERE user_id = r.user_id AND cycle_key = r.cycle_key LIMIT 1;
  IF FOUND THEN RETURN jsonb_build_object('already_rolled', true, 'row', to_jsonb(previous)); END IF;
  IF p_coupon IS NOT NULL AND p_coupon <> 'null'::jsonb THEN
    c := jsonb_populate_record(NULL::public.coupons, p_coupon);
    IF c.user_id IS DISTINCT FROM r.user_id OR c.code IS DISTINCT FROM r.coupon_code THEN RAISE EXCEPTION 'Cupom incompatível com a rolagem'; END IF;
    INSERT INTO public.coupons (code,user_id,label,discount_type,discount_value,min_order_value,expires_at,active,max_uses,used_count,source,week_key,applies_to,product_ids,vip_plan_ids)
    VALUES (c.code,c.user_id,c.label,c.discount_type,c.discount_value,c.min_order_value,c.expires_at,c.active,c.max_uses,c.used_count,c.source,c.week_key,c.applies_to,c.product_ids,c.vip_plan_ids);
  END IF;
  INSERT INTO public.vip_present_rolls (user_id,cycle_key,roll_value,reward_kind,reward_label,coupon_code,claim_status)
  VALUES (r.user_id,r.cycle_key,r.roll_value,r.reward_kind,r.reward_label,r.coupon_code,r.claim_status) RETURNING * INTO r;
  RETURN jsonb_build_object('already_rolled', false, 'row', to_jsonb(r));
END;
$$;
REVOKE ALL ON FUNCTION public.create_vip_present_roll_atomic(jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_vip_present_roll_atomic(jsonb,jsonb) TO service_role;
COMMIT;
NOTIFY pgrst, 'reload schema';
