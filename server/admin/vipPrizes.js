import { ADMIN_LEVEL, requireAdmin } from './adminAuth.js';
import { supabaseAdmin } from '../supabase.js';
import { loadVipPresentSettings, normalizeVipPresentSettings } from '../vipPresent.js';
import { notifyVipPrize } from '../vipPrizeEmail.js';

export async function handleVipPrizesAdmin(req, res, action, readBody) {
  const auth = await requireAdmin(req, action === 'vip-prize-settings' ? ADMIN_LEVEL.MANAGER : ADMIN_LEVEL.OPERATOR);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
  const sb = supabaseAdmin();
  if (action === 'vip-prize-settings') {
    if (req.method === 'GET') return res.status(200).json({ rewards: await loadVipPresentSettings(sb) });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método inválido.' });
    let rewards;
    try { rewards = normalizeVipPresentSettings((await readBody(req)).rewards); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    const { error } = await sb.from('vip_present_settings').upsert({ id: 1, rewards, updated_at: new Date().toISOString() });
    if (error) throw error;
    return res.status(200).json({ rewards });
  }
  const pending = q => q.eq('roll_value', 20).not('claimed_at', 'is', null).is('prize_resolved_at', null).in('claim_status', ['requested','contacting']);
  if (req.method === 'GET') {
    if (action === 'vip-prize-count') {
      const { count, error } = await pending(sb.from('vip_present_rolls').select('id', { count: 'exact', head: true }));
      if (error) throw error;
      return res.status(200).json({ count });
    }
    const page = Math.max(0, Math.min(10000, Math.trunc(Number(req.query?.page) || 0)));
    const { data, error, count } = await pending(sb.from('vip_present_rolls').select('id,user_id,cycle_key,claimed_at,prize_email_sent_at,reward_label', { count: 'exact' })).order('claimed_at', { ascending: false }).range(page * 25, page * 25 + 24);
    if (error) throw error;
    const ids = [...new Set((data || []).map(r => r.user_id))];
    const profiles = ids.length ? await sb.from('profiles').select('id,full_name,phone').in('id', ids) : { data: [] };
    if (profiles.error) throw profiles.error;
    const byId = new Map((profiles.data || []).map(r => [r.id, r]));
    return res.status(200).json({ requests: (data || []).map(r => ({ ...r, customer: byId.get(r.user_id) || null })), count, page });
  }
  if (req.method !== 'POST' || action !== 'vip-prize-requests') return res.status(405).json({ error: 'Método inválido.' });
  const body = await readBody(req);
  if (!['resolve','retry_email'].includes(body.operation) || !body.id) return res.status(400).json({ error: 'Ação inválida.' });
  const { data: row, error } = await pending(sb.from('vip_present_rolls').select('*')).eq('id', body.id).maybeSingle();
  if (error) throw error;
  if (!row) return res.status(404).json({ error: 'Solicitação não encontrada ou já atendida.' });
  if (body.operation === 'retry_email') {
    try { await notifyVipPrize(sb, row); }
    catch (error) { return res.status(502).json({ error: error.message }); }
  } else {
    const result = await pending(sb.from('vip_present_rolls').update({ prize_resolved_at: new Date().toISOString(), updated_at: new Date().toISOString() })).eq('id', row.id);
    if (result.error) throw result.error;
  }
  return res.status(200).json({ ok: true });
}
