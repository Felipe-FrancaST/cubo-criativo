import { couponAllowsCategory } from '../../shared/sellerCouponScope.js';
import { getUserFromAuthHeader, supabaseAdmin } from '../supabase.js';
import { getGamePeriodInfo, makeCouponCode, calcCouponDiscount } from '../couponGame.js';
import { couponEligibleSubtotal } from '../affiliate.js';
import { rateLimit } from '../rateLimit.js';

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }

  // Fallback for Vercel/Node when body parser doesn't populate req.body
  const chunks = [];
  await new Promise((resolve) => {
    req.on('data', (c) => chunks.push(c));
    req.on('end', resolve);
    req.on('error', resolve);
  });
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw); } catch { return {}; }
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

async function getVipInfo(sb, userId) {
  const { data } = await sb.from('profiles').select('vip_until,vip_plan').eq('id', userId).maybeSingle();
  const until = data?.vip_until ? new Date(data.vip_until) : null;
  const isVip = Boolean(until && until.getTime() > Date.now());
  return { isVip, vip_until: data?.vip_until || null, vip_plan: data?.vip_plan || null };
}

async function handleGameStatus(req, res) {
  const user = await getUserFromAuthHeader(req);
  if (!user) return res.status(401).json({ error: 'Faça login para jogar.' });
  const sb = supabaseAdmin();
  const vip = await getVipInfo(sb, user.id);
  const period = await getGamePeriodInfo(sb, { isVip: vip.isVip });

  const { data: session } = await sb
    .from('coupon_game_sessions')
    .select('id, won, coupon_code, played_at, period_key, week_key')
    .eq('user_id', user.id)
    .eq('period_key', period.period_key)
    .order('played_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  let coupon = null;
  if (session?.coupon_code) {
    const { data } = await sb
      .from('coupons')
      .select('code,label,discount_type,discount_value,min_order_value,expires_at,active,used_count,max_uses')
      .eq('code', session.coupon_code)
      .maybeSingle();
    coupon = data || null;
  }

  return res.status(200).json({
    can_play: !session,
    played: !!session,
    session: session || null,
    weekly_reward: period.weekly_reward,
    period_key: period.period_key,
    vip,
    coupon,
  });
}

async function handleGameComplete(req, res) {
  const user = await getUserFromAuthHeader(req);
  if (!user) return res.status(401).json({ error: 'Faça login para jogar.' });
  const sb = supabaseAdmin();
  const body = await readJsonBody(req);
  const won = !!body.won;
  const score = Number(body.score || 0);
  const attempts = Number(body.attempts || 0);
  const duration_ms = Number(body.duration_ms || 0);
  const vip = await getVipInfo(sb, user.id);
  const period = await getGamePeriodInfo(sb, { isVip: vip.isVip });

  const { data: existing } = await sb
    .from('coupon_game_sessions')
    .select('id, coupon_code, won')
    .eq('user_id', user.id)
    .eq('period_key', period.period_key)
    .maybeSingle();

  if (existing) {
    return res.status(200).json({ already_played: true, session: existing, weekly_reward: period.weekly_reward, period_key: period.period_key, vip });
  }

  let couponRow = null;
  let couponCode = null;
  if (won) {
    const perfectGame = score >= 1000;
    const reward = perfectGame
      ? { label: '20% OFF (Cubo Game Perfeito)', type: 'percent', percent_off: 20, min_order_value: 0 }
      : period.weekly_reward;
    for (let i = 0; i < 5; i++) {
      couponCode = makeCouponCode();
      const expires = new Date();
      expires.setUTCDate(expires.getUTCDate() + 3);
      const ins = await sb.from('coupons').insert({
        code: couponCode,
        user_id: user.id,
        label: reward.label,
        discount_type: reward.type,
        discount_value: reward.percent_off ?? reward.amount_off ?? 0,
        min_order_value: reward.min_order_value ?? 0,
        expires_at: expires.toISOString(),
        active: true,
        max_uses: 1,
        used_count: 0,
        source: perfectGame ? 'memory_game_perfect' : 'memory_game',
        week_key: period.week_key,
      }).select('*').maybeSingle();
      if (!ins.error && ins.data) { couponRow = ins.data; break; }
    }
    if (!couponRow) throw new Error('Não foi possível gerar cupom');
  }

  const { data: session, error: sessErr } = await sb.from('coupon_game_sessions').insert({
    user_id: user.id,
    week_key: period.week_key,
    period_key: period.period_key,
    won,
    score,
    attempts,
    duration_ms,
    coupon_code: couponCode,
    reward_type: period.weekly_reward.type,
    reward_label: period.weekly_reward.label,
  }).select('*').single();
  if (sessErr) throw sessErr;

  return res.status(200).json({
    ok: true,
    session,
    weekly_reward: period.weekly_reward,
    period_key: period.period_key,
    vip,
    coupon: couponRow ? {
      code: couponRow.code,
      label: couponRow.label,
      discount_type: couponRow.discount_type,
      discount_value: couponRow.discount_value,
      min_order_value: couponRow.min_order_value,
      expires_at: couponRow.expires_at,
    } : null,
  });
}

async function handleValidate(req, res) {
  const user = await getUserFromAuthHeader(req);
  if (!user) return res.status(401).json({ error: 'Faça login para usar cupom.' });
  const body = await readJsonBody(req);
  const code = String(body.code || '').trim().toUpperCase();
  const subtotal = Number(body.subtotal || 0);
  const orderType = String(body.order_type || 'shop').toLowerCase();
  const vipPlanId = String(body.vip_plan_id || '').trim();
  const productIds = Array.isArray(body.product_ids) ? body.product_ids.map((x) => String(x)) : [];
  const items = Array.isArray(body.items) ? body.items : [];
  if (!code) return res.status(400).json({ error: 'Informe o cupom.' });

  const sb = supabaseAdmin();
  const { data: coupon, error } = await sb.from('coupons').select('*').eq('code', code).maybeSingle();
  if (error) throw error;
  if (!coupon) return res.status(404).json({ error: 'Cupom não encontrado.' });
    const cpfGate = await ensureCouponCpfAllowed(sb, { coupon, currentUser: user });
  const appliesTo = String(coupon.applies_to || 'products').toLowerCase();
  const isVip = orderType === 'vip';
  const allowed = couponAllowsCategory(appliesTo, isVip ? 'vip' : orderType === 'custom' ? 'custom' : 'shop');
  const allowedPlans = Array.isArray(coupon.vip_plan_ids) ? coupon.vip_plan_ids.map(String) : [];
  const allowedProducts = Array.isArray(coupon.product_ids) ? coupon.product_ids.map(String) : [];
  if (!allowed || (isVip && allowedPlans.length && !allowedPlans.includes(vipPlanId))) return res.status(400).json({ error: 'Este cupom não é válido para esta compra.' });
  if (!isVip && allowedProducts.length && !productIds.some((id) => allowedProducts.includes(id))) return res.status(400).json({ error: 'Este cupom não é válido para os produtos do carrinho.' });
  if (!cpfGate.ok) return res.status(cpfGate.status).json({ error: cpfGate.error });

  const eligibleSubtotal = couponEligibleSubtotal({ coupon, total: subtotal, items: items.length ? items : productIds.map(id=>({id,qty:1,price:subtotal})) , vipPlanId });
  if (!(eligibleSubtotal > 0)) return res.status(400).json({ error: 'Este cupom não é válido para os itens do pedido.' });
  const result = calcCouponDiscount({ subtotal: eligibleSubtotal, coupon });
  result.final_total = Number((subtotal - result.discount).toFixed(2));
  if (!result.valid) {
    if (result.reason === 'minimo') {
      return res.status(400).json({ error: `Pedido mínimo para este cupom: R$ ${Number(result.min_order_value).toFixed(2).replace('.', ',')}` });
    }
    return res.status(400).json({ error: 'Cupom inválido, expirado ou já usado.' });
  }

  return res.status(200).json({ ok: true, coupon: { code: coupon.code, label: coupon.label }, ...result });
}


async function handleMyCoupons(req, res) {
  const user = await getUserFromAuthHeader(req);
  if (!user) return res.status(401).json({ error: 'Faça login para ver seus cupons.' });
  const sb = supabaseAdmin();

  // Também removemos cupons já resgatados pelo usuário (mesmo que used_count não tenha sido atualizado)
  let redeemedSet = new Set();
  try {
    const reds = await sb
      .from('coupon_redemptions')
      .select('coupon_code')
      .eq('user_id', user.id);
    const arr = reds?.data || [];
    redeemedSet = new Set(arr.map((r) => String(r?.coupon_code || '').trim().toUpperCase()).filter(Boolean));
  } catch {
    // ignore (tabela pode não existir em alguns ambientes)
  }

  const [own, claimed] = await Promise.all([
    sb.from('coupons')
      .select('code,label,discount_type,discount_value,min_order_value,expires_at,active,used_count,max_uses,source,created_at')
      .eq('user_id', user.id).order('created_at', { ascending: false }),
    sb.from('affiliate_coupon_claims').select('coupon_code').eq('user_id', user.id),
  ]);
  if (own.error) throw own.error;
  if (claimed.error) throw claimed.error;
  const claimedCodes = [...new Set((claimed.data || []).map(c => String(c.coupon_code || '').trim().toUpperCase()).filter(Boolean))];
  let shared = [];
  if (claimedCodes.length) {
    const sharedResult = await sb.from('coupons')
      .select('code,label,discount_type,discount_value,min_order_value,expires_at,active,used_count,max_uses,source,created_at')
      .in('code', claimedCodes);
    if (sharedResult.error) throw sharedResult.error;
    shared = (sharedResult.data || []).map(c => ({ ...c, source: 'affiliate_referral' }));
  }
  const unique = new Map();
  for (const coupon of [...(own.data || []), ...shared]) {
    const key = String(coupon.code || '').trim().toUpperCase();
    if (key && !unique.has(key)) unique.set(key, coupon);
  }
  const now = Date.now();
  const rows = [...unique.values()].filter(c => {
    const exp = c?.expires_at ? new Date(c.expires_at).getTime() : 0;
    const expired = exp && (!Number.isFinite(exp) || exp <= now);
    const used = Number(c?.used_count || 0) >= (Number(c?.max_uses) || 1);
    const redeemed = redeemedSet.has(String(c?.code || '').trim().toUpperCase());
    return c.active !== false && !expired && !used && !redeemed;
  }).sort((a,b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0));
  return res.status(200).json({ coupons: rows });
}

export default async function handler(req, res) {
  
  if (!rateLimit(req, res, { key: 'api:coupons', limit: 40, windowMs: 60000 })) return;
  try {
    const action = String(req.query?.action || '').toLowerCase();
    if (!action) return res.status(400).json({ error: 'Ação não informada.' });

    if (action === 'game-status') {
      if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
      return await handleGameStatus(req, res);
    }
    if (action === 'game-complete') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
      return await handleGameComplete(req, res);
    }
    if (action === 'validate') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
      return await handleValidate(req, res);
    }
    if (action === 'my-coupons') {
      if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
      return await handleMyCoupons(req, res);
    }

    return res.status(404).json({ error: 'Ação inválida.' });
  } catch (e) {
    console.error('coupons api', e);
    return res.status(500).json({ error: e?.message || String(e) });
  }
}