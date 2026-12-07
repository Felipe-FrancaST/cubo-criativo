import { couponAllowsCategory } from '../../shared/sellerCouponScope.js';
/**
 * Vercel Serverless Function
 * Route: /api/create-pix-payment
 *
 * Gera um pagamento Pix no Mercado Pago e grava o pedido no Supabase.
 *
 * Env vars (Vercel):
 * - MP_ACCESS_TOKEN=...
 * - MP_MODE=test|production (opcional; default=production)
 * - SUPABASE_URL=...
 * - SUPABASE_ANON_KEY=...
 * - SUPABASE_SERVICE_ROLE_KEY=...
 */

import crypto from "crypto";
import { getUserFromAuthHeader, supabaseAdmin } from "../supabase.js";
import { calcCouponDiscount } from "../couponGame.js";
import { getVipPlanById, listVipPlans, vipPlanDisplayName } from "../vipPlans.js";
import { buildOrderItemsForInsert, buildVipOrderItems, buildVipUpgradeOrderItems, resolveStoreItems, serializeResolvedItems } from "../orderPricing.js";
import { rateLimit } from '../rateLimit.js';
import { requireSelectedShipping, storeOrderShipping } from '../shipping.js';
import { resolveAffiliateForCheckout, maybeCreateAffiliateCommission, couponEligibleSubtotal } from '../affiliate.js';

export const config = { runtime: "nodejs" };

function safeBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return req.body;
}

function getBaseUrl(req) {
  const origin = req.headers.origin;
  if (origin) return origin;
  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return `${proto}://${host}`;
}

function getQueryParam(req, key) {
  try {
    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
    const url = new URL(req.url || '', `${proto}://${host}`);
    return url.searchParams.get(key);
  } catch {
    return null;
  }
}

async function getActiveVipCycleKey(sb) {
  try {
    const { data } = await sb.from('vip_cycle_control').select('active_cycle_key').eq('id', 'default').maybeSingle();
    const key = String(data?.active_cycle_key || '').trim();
    return key || null;
  } catch {
    return null;
  }
}

function normalizeText(v) {
  return String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

function findPlanByProfileValue(plans, profilePlan) {
  const q = normalizeText(profilePlan);
  if (!q) return null;
  return (plans || []).find((p) => {
    const candidates = [p?.id, p?.slug, p?.name, p?.short_name, p?.title].map(normalizeText);
    return candidates.some((c) => c && (c === q || q.includes(c) || c.includes(q)));
  }) || null;
}


function toNumberBRL(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error("Valor inválido");
  return Number(n.toFixed(2));
}

async function mpFetch(token, url, opts = {}) {
  const resp = await fetch(url, {
    ...opts,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}


function normalizeCpf(value) {
  return String(value || '').replace(/\D/g, '');
}

async function getUserCpf(sb, userId) {
  const { data } = await sb.from("profiles").select("cpf").eq("id", userId).maybeSingle();
  return normalizeCpf(data?.cpf);
}

async function couponAlreadyUsedByCpf(sb, { couponCode, cpf }) {
  const normalized = normalizeCpf(cpf);
  if (!couponCode || !normalized) return false;
  const { data: reds } = await sb.from("coupon_redemptions").select("user_id").eq("coupon_code", couponCode);
  const ids = [...new Set((reds || []).map((r) => r.user_id).filter(Boolean))];
  if (!ids.length) return false;
  const { data: profs } = await sb.from("profiles").select("id,cpf").in("id", ids);
  return (profs || []).some((p) => normalizeCpf(p.cpf) === normalized);
}

async function ensureCouponCpfAllowed(sb, { coupon, currentUser }) {
  if (coupon.source === 'vip_present_d20' && String(coupon.user_id) !== String(currentUser.id)) return { ok: false, status: 403, error: 'Este cupom VIP pertence a outra conta.' };
  const currentCpf = await getUserCpf(sb, currentUser.id);
  if (!currentCpf) return { ok: false, status: 400, error: "Complete seu CPF no perfil para usar cupom." };

  if (coupon.user_id) {
    const ownerCpf = await getUserCpf(sb, coupon.user_id);
    if (ownerCpf && ownerCpf !== currentCpf) {
      return { ok: false, status: 403, error: "Esse cupom pertence a outro CPF." };
    }
  }

  const alreadyUsedByCpf = await couponAlreadyUsedByCpf(sb, { couponCode: coupon.code, cpf: currentCpf });
  if (alreadyUsedByCpf) {
    return { ok: false, status: 400, error: "Este cupom já foi utilizado por este CPF." };
  }

  return { ok: true, currentCpf };
}

export default async function handler(req, res) {
  
  if (!rateLimit(req, res, { key: 'api:create-pix', limit: 20, windowMs: 60000 })) return;
  try {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed. Use POST." });
    }

    const token = String(process.env.MP_ACCESS_TOKEN || "").trim();
    if (!token) return res.status(500).json({ error: "Missing MP_ACCESS_TOKEN" });

    const user = await getUserFromAuthHeader(req);
    if (!user) return res.status(401).json({ error: "Faça login para gerar Pix." });

    const body = safeBody(req);

    // Compat: /api/create-vip-upgrade-pix-payment foi unificado neste endpoint para reduzir o número de Functions no plano Hobby.
    const modeParam = String(getQueryParam(req, 'mode') || '').trim().toLowerCase();
    if (modeParam === 'vip_upgrade') {
      const sb = supabaseAdmin();
      const origin = String(process.env.APP_URL || '').trim() || getBaseUrl(req);

      const toPlanId = String(body?.to_plan_id || body?.vip_plan_id || '').trim();
      if (!toPlanId) return res.status(400).json({ error: 'Plano de destino inválido.' });

      // Checa VIP ativo e pega plano atual
      const { data: prof } = await sb
        .from('profiles')
        .select('vip_until,vip_plan,full_name,phone,cpf,birthdate,address_line1,address_number,neighborhood,city,state,zip')
        .eq('id', user.id)
        .maybeSingle();
      const vipUntil = prof?.vip_until ? new Date(prof.vip_until).getTime() : 0;
      if (!vipUntil || vipUntil <= Date.now()) {
        return res.status(403).json({ error: 'Você precisa estar com VIP ativo para fazer upgrade.' });
      }

      // Exige dados completos (mesma regra da assinatura)
      const requiredFields = ['full_name','phone','cpf','birthdate','address_line1','address_number','neighborhood','city','state','zip'];
      const missing = requiredFields.filter((k) => !String(prof?.[k] || '').trim());
      if (missing.length) {
        return res.status(400).json({ error: 'Profile incomplete', code: 'profile_incomplete', missing });
      }

      const plans = await listVipPlans(sb);
      const ordered = [...plans].sort((a, b) => (Number(a?.sort_order) || 0) - (Number(b?.sort_order) || 0));

      // Preferência: plano atual pela assinatura ativa, se existir
      let currentPlanId = null;
      try {
        const { data: sub } = await sb
          .from('vip_subscriptions')
          .select('plan_id,ends_at,status')
          .eq('user_id', user.id)
          .eq('status', 'active')
          .order('ends_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (sub?.plan_id) currentPlanId = String(sub.plan_id);
      } catch {}

      const currentPlan = (currentPlanId ? ordered.find((p) => String(p?.id) === currentPlanId) : null) || findPlanByProfileValue(ordered, prof?.vip_plan) || ordered[0];
      const toPlan = ordered.find((p) => String(p?.id) === String(toPlanId));
      if (!toPlan) return res.status(400).json({ error: 'Plano de destino não encontrado.' });

      const fromPrice = Number(currentPlan?.price_brl || 0);
      const toPrice = Number(toPlan?.price_brl || 0);
      const diff = Number((toPrice - fromPrice).toFixed(2));
      if (!Number.isFinite(diff) || diff <= 0) {
        return res.status(400).json({ error: 'Este upgrade não está disponível.' });
      }

      const upgradeCouponCode = String(body.coupon_code || '').trim().toUpperCase();
      let upgradeDiscount = 0;
      if (upgradeCouponCode) {
        const { data: coupon, error } = await sb.from('coupons').select('*').eq('code', upgradeCouponCode).maybeSingle();
        if (error) throw error;
        if (!coupon) return res.status(400).json({ error: 'Cupom não encontrado.' });
        const gate = await ensureCouponCpfAllowed(sb, { coupon, currentUser: user });
        if (!gate.ok) return res.status(gate.status).json({ error: gate.error });
        const allowedPlans = Array.isArray(coupon.vip_plan_ids) ? coupon.vip_plan_ids.map(String) : [];
        if (!couponAllowsCategory(coupon.applies_to, 'vip') || (allowedPlans.length && !allowedPlans.includes(String(toPlan.id)))) return res.status(400).json({ error: 'Este cupom não é válido para este plano.' });
        const calc = calcCouponDiscount({ subtotal: diff, coupon });
        if (!calc.valid) return res.status(400).json({ error: 'Cupom inválido, expirado ou já usado.' });
        upgradeDiscount = calc.discount;
      }
      const upgradeTotal = Number((diff - upgradeDiscount).toFixed(2));
      const orderId = crypto.randomUUID();
      const activeVipCycleKey = await getActiveVipCycleKey(sb);

      const { error: orderErr } = await sb.from('orders').insert({
        id: orderId,
        user_id: user.id,
        status: 'pending',
        currency: 'BRL',
        total: upgradeTotal,
        coupon_code: upgradeCouponCode || null,
        coupon_discount: upgradeDiscount,
        payment_provider: 'mercado_pago',
        production_status: 'upgrade',
        order_type: 'vip_upgrade',
        vip_plan_id: toPlan.id,
        customer_email: String(user.email || '').trim(),
        customer_name: prof?.full_name || null,
        customer_phone: prof?.phone || null,
      });
      if (orderErr) {
        console.error('order insert error', orderErr);
        return res.status(500).json({ error: 'Não foi possível criar o pedido de upgrade.' });
      }

      const upgradeItems = buildVipUpgradeOrderItems({ currentPlan, toPlan, diff });
      const upgradeOrderItems = buildOrderItemsForInsert(orderId, upgradeItems);
      if (upgradeOrderItems.length) {
        const { error: itemsErr } = await sb.from('order_items').insert(upgradeOrderItems);
        if (itemsErr) console.error('upgrade order_items insert error', itemsErr);
      }

      const idempotencyKey = crypto.randomUUID();
      const paymentResp = await mpFetch(token, 'https://api.mercadopago.com/v1/payments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          transaction_amount: upgradeTotal,
          description: `Upgrade VIP ${String(currentPlan?.short_name || currentPlan?.name || 'VIP')} → ${String(toPlan?.short_name || toPlan?.name || 'VIP')}`.slice(0, 120),
          payment_method_id: 'pix',
          payer: { email: String(user.email || '').trim() },
          external_reference: orderId,
          metadata: {
            order_id: orderId,
            user_id: user.id,
            order_type: 'vip_upgrade',
            vip_plan_id: toPlan.id,
            vip_upgrade_from: currentPlan?.id || null,
            vip_upgrade_to: toPlan.id,
            coupon_code: upgradeCouponCode || null,
            coupon_discount: upgradeDiscount,
            items_json: serializeResolvedItems(upgradeItems),
          },
          notification_url: `${origin}/api/mp-webhook`,
        }),
      });

      if (!paymentResp.ok) {
        console.error('mp create upgrade payment error', paymentResp.data);
        await sb.from('orders').update({ status: 'failed' }).eq('id', orderId);
        return res.status(paymentResp.status || 500).json({ error: 'Mercado Pago error' });
      }

      const payment = paymentResp.data || {};
      const tx = payment.point_of_interaction?.transaction_data || {};
      await sb.from('orders').update({ provider_payment_id: String(payment.id || '') }).eq('id', orderId);

      return res.status(200).json({
        order_id: orderId,
        id: String(payment.id || ''),
        status: payment.status,
        qr_code: tx.qr_code || null,
        qr_code_base64: tx.qr_code_base64 || null,
        ticket_url: tx.ticket_url || null,
      });
    }

    const mode = String(process.env.MP_MODE || "production").trim().toLowerCase();

    const requestedAmount = Number(body.amount);
    const couponCode = String(body.coupon_code || "").trim().toUpperCase();
    const affiliateSlug = String(body.affiliate_slug || "").trim();
    const visitorId = String(body.visitor_id || "").trim();
    const origin = String(body.origin || "").trim() || getBaseUrl(req);

    // IMPORTANTÍSSIMO:
    // O sistema exige login para gerar Pix. Então SEMPRE usamos o e-mail real do usuário autenticado.
    // Isso evita que o front envie CPF/telefone no campo "email" e quebre o envio do email do cliente.
    // (Já vimos vários pedidos com customer_email inválido por causa disso.)
    let payerEmail = String(user.email || "").trim();
    if (!payerEmail) return res.status(400).json({ error: "Missing user email" });

    // Em sandbox/test, o Mercado Pago pode exigir compradores de teste.
    // Se você realmente precisar sobrescrever, envie body.email APENAS em modo test.
    if (mode === "test") {
      const override = String(body.email || "").trim();
      payerEmail = override || payerEmail || "test@testuser.com";
    }

    const vipPlanId = String(body.vip_plan_id || '').trim();
    const items = Array.isArray(body.items) ? body.items : [];
    const sb = supabaseAdmin();
    const affiliateResolution = await resolveAffiliateForCheckout(sb, { affiliateSlug, visitorId, couponCode, orderType: vipPlanId ? 'vip' : 'shop', userId: user.id });

    // Assinatura VIP aceita cupom quando o cupom estiver configurado para VIP. e força o preço do plano (configurável)
    let vipPlan = null;
    let resolvedOrderItems = [];
    if (vipPlanId) {
      vipPlan = await getVipPlanById(sb, vipPlanId);
      if (!vipPlan) return res.status(400).json({ error: 'Plano VIP inválido.' });
      resolvedOrderItems = buildVipOrderItems(vipPlan);
    } else {
      const resolved = await resolveStoreItems(sb, items);
      if (!resolved.ok) {
        return res.status(resolved.status || 400).json({ error: resolved.error, code: resolved.code || null });
      }
      resolvedOrderItems = resolved.items;
    }

    let subtotal = Number(resolvedOrderItems.reduce((sum, item) => sum + ((Number(item.unit_price) || 0) * (Number(item.qty) || 0)), 0).toFixed(2));
    if (!Number.isFinite(subtotal) || subtotal <= 0) {
      return res.status(400).json({ error: "Não foi possível calcular o valor do pedido. Atualize o carrinho e tente novamente." });
    }

    let finalAmount = subtotal;
    let couponApplied = null;
    if (couponCode) {
      const { data: coupon } = await sb.from("coupons").select("*").eq("code", couponCode).maybeSingle();
      if (!coupon) return res.status(400).json({ error: "Cupom não encontrado." });
      const cpfGate = await ensureCouponCpfAllowed(sb, { coupon, currentUser: user });
      if (!cpfGate.ok) return res.status(cpfGate.status).json({ error: cpfGate.error });
      const appliesTo = String(coupon.applies_to || 'products').toLowerCase();
      const isVipPurchase = Boolean(vipPlanId);
      const allowed = couponAllowsCategory(appliesTo, isVipPurchase ? 'vip' : 'shop');
      const allowedPlans = Array.isArray(coupon.vip_plan_ids) ? coupon.vip_plan_ids.map(String) : [];
      if (!allowed || (isVipPurchase && allowedPlans.length && !allowedPlans.includes(String(vipPlanId)))) return res.status(400).json({ error: 'Este cupom não é válido para esta compra.' });
      const eligibleSubtotal = couponEligibleSubtotal({ coupon, total: subtotal, items, vipPlanId });
      if (!(eligibleSubtotal > 0)) return res.status(400).json({ error: 'Este cupom não é válido para os itens do pedido.' });
      const calc = calcCouponDiscount({ subtotal: eligibleSubtotal, coupon });
      calc.final_total = Number((subtotal - calc.discount).toFixed(2));
      if (!calc.valid) return res.status(400).json({ error: "Cupom inválido, expirado ou já usado." });
      finalAmount = calc.final_total;
      couponApplied = { code: coupon.code, discount: calc.discount, label: coupon.label || coupon.code };
    }

    const { data: shippingProfile, error: shippingProfileError } = await sb.from('profiles')
      .select('zip').eq('id', user.id).maybeSingle();
    if (shippingProfileError) throw shippingProfileError;
    const shipping = await requireSelectedShipping(sb, {
      profile: shippingProfile, serviceId: body.shipping_service_id, expectedShippingCents: body.expected_shipping_cents, quotedDestinationZip: body.quoted_destination_zip, type: vipPlanId ? 'vip' : 'shop',
      items: resolvedOrderItems, plan: vipPlan,
    });
    finalAmount = Number((finalAmount + shipping.total_cents / 100).toFixed(2));
    finalAmount = Number(Number(finalAmount).toFixed(2));
    // O valor final do pedido é sempre recalculado no servidor com base no Supabase.
    // Não bloqueamos mais o Pix quando o frontend estiver com preço antigo no carrinho,
    // porque promoções, ajustes de preço e cupons devem sempre respeitar o valor do banco.
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return res.status(400).json({ error: "O desconto deixou o valor do pedido inválido para Pix." });
    }

    const orderId = crypto.randomUUID();
    const activeVipCycleKey = vipPlanId ? (await getActiveVipCycleKey(sb)) : null;

    // tenta puxar nome/telefone do profile (se existir)
    const { data: prof } = await sb
      .from("profiles")
      .select("full_name,phone,cpf")
      .eq("id", user.id)
      .maybeSingle();

    if (vipPlanId) {
      // Para assinatura VIP, exigimos dados completos (mesmo padrão do cartão)
      const { data: profFull } = await sb
        .from('profiles')
        .select('full_name, phone, cpf, birthdate, address_line1, address_number, neighborhood, city, state, zip')
        .eq('id', user.id)
        .maybeSingle();
      const requiredFields = ['full_name','phone','cpf','birthdate','address_line1','address_number','neighborhood','city','state','zip'];
      const missing = requiredFields.filter((k) => !String(profFull?.[k] || '').trim());
      if (missing.length) {
        return res.status(400).json({ error: 'Profile incomplete', code: 'profile_incomplete', missing });
      }
    }

    let orderInsert = await sb.from("orders").insert({
      id: orderId,
      user_id: user.id,
      status: "pending",
      currency: "BRL",
      total: finalAmount,
      payment_provider: "mercado_pago",
      production_status: vipPlanId ? 'editavel' : 'recebido',
      order_type: vipPlanId ? 'vip' : 'shop',
      vip_plan_id: vipPlanId || null,
      // Sempre salva o email do usuário autenticado.
      customer_email: payerEmail,
      customer_name: prof?.full_name || null,
      customer_phone: prof?.phone || null,
      coupon_code: couponApplied?.code || null,
      coupon_discount: couponApplied?.discount || 0,
      affiliate_id: affiliateResolution?.affiliate?.id || null,
      affiliate_source: affiliateResolution?.source || null,
      affiliate_visitor_id: affiliateResolution?.source === 'link' ? affiliateResolution.visitorId : null,
    });
    // Falhar explicitamente se a migração de afiliados ainda não foi aplicada.
    // Nunca gravar o pedido sem a atribuição para evitar perda de comissão.

    if (orderInsert?.error) {
      console.error("supabase order insert error", orderInsert.error);
      return res.status(500).json({ error: "Não foi possível criar o pedido." });
    }

    await storeOrderShipping(sb, { orderId, userId: user.id, shipping });
    let affiliateCommission = null;
    if (affiliateResolution?.affiliate?.id) {
      let firstVip = true;
      if (vipPlanId) {
        const prior = await sb.from('orders').select('id').eq('user_id', user.id).eq('order_type', 'vip').eq('status', 'paid').limit(1);
        firstVip = !(prior?.data || []).length;
      }
      affiliateCommission = await maybeCreateAffiliateCommission(sb, { order: { id: orderId, order_type: vipPlanId ? 'vip' : 'shop' }, subtotal, affiliateId: affiliateResolution.affiliate.id, orderType: vipPlanId ? 'vip' : 'shop', isFirstVipSubscription: firstVip });
      if (affiliateCommission?.id) await sb.from('orders').update({ affiliate_commission: affiliateCommission.commission_value }).eq('id', orderId);
    }

    const cleaned = resolvedOrderItems.map((it) => ({
      product_id: String(it.product_id || '').trim() || null,
      name: String(it.name || 'Item').trim(),
      qty: Number(it.qty) || 1,
      scale: String(it.scale || '').trim() || null,
      img: String(it.img || '').trim() || null,
      unit_price_brl: Number(Number(it.unit_price || 0).toFixed(2)),
      unit_price_cents: Math.round((Number(it.unit_price || 0) || 0) * 100),
    }));

    const orderItemsForInsert = cleaned.filter((it) => it.product_id || !vipPlanId);

    if (orderItemsForInsert.length) {
      // Preferência: schema novo (snapshot em cents)
      const payloadNew = orderItemsForInsert.map((it) => ({
        order_id: orderId,
        product_id: it.product_id,
        product_name: it.name,
        scale: it.scale,
        qty: it.qty,
        unit_price_cents: it.unit_price_cents,
        product_image_url: it.img,
      }));

      const attemptNew = await sb.from("order_items").insert(payloadNew);
      if (attemptNew?.error) {
        // Fallback: schema antigo
        const payloadOld = orderItemsForInsert.map((it) => ({
          order_id: orderId,
          product_id: it.product_id,
          name: it.name,
          scale: it.scale,
          qty: it.qty,
          unit_price: it.unit_price_brl,
          img: it.img,
        }));
        const attemptOld = await sb.from("order_items").insert(payloadOld);
        if (attemptOld?.error) console.error("supabase order_items insert error", attemptOld.error);
      }
    }

    // 2) Cria pagamento Pix
    const idempotencyKey = crypto.randomUUID();
    const paymentResp = await mpFetch(token, "https://api.mercadopago.com/v1/payments", {
      method: "POST",
      headers: {
        "X-Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        transaction_amount: finalAmount,
        description: String(body.description || (vipPlanId ? 'Assinatura Cubo Level 1 RPG' : "Pagamento via Pix")).slice(0, 120),
        payment_method_id: "pix",
        payer: {
          email: payerEmail,
        },
        external_reference: orderId,
        metadata: {
          order_id: orderId,
          user_id: user.id,
          order_type: vipPlanId ? 'vip' : 'shop',
          vip_plan_id: vipPlanId || null,
          vip_cycle_key: activeVipCycleKey || null,
          coupon_code: couponApplied?.code || null,
          coupon_discount: couponApplied?.discount || 0,
          affiliate_id: affiliateResolution?.affiliate?.id || null,
          affiliate_source: affiliateResolution?.source || null,
          visitor_id: affiliateResolution?.visitorId || visitorId || null,
          items_json: serializeResolvedItems(resolvedOrderItems),
          shipping_service_id: shipping.selected.service_id,
          shipping_cents: shipping.total_cents,
        },
        notification_url: `${origin}/api/mp-webhook`,
      }),
    });

    if (!paymentResp.ok) {
      console.error("mp create payment error", paymentResp.data);
      await sb.from("orders").update({ status: "failed" }).eq("id", orderId);
      return res.status(paymentResp.status || 500).json({
        error: paymentResp.data || { message: "Mercado Pago error" },
      });
    }

    const payment = paymentResp.data || {};
    const tx = payment.point_of_interaction?.transaction_data || {};

    // grava id do pagamento
    await sb
      .from("orders")
      .update({ provider_payment_id: String(payment.id || "") })
      .eq("id", orderId);

    return res.status(200).json({
      order_id: orderId,
      id: String(payment.id),
      status: payment.status, // normalmente "pending"
      qr_code: tx.qr_code || null,
      qr_code_base64: tx.qr_code_base64 || null,
      ticket_url: tx.ticket_url || null,
      external_reference: payment.external_reference || null,
    });
  } catch (err) {
    console.error("create-pix-payment error", err);
    return res.status(500).json({ error: err?.message || String(err) });
  }
}