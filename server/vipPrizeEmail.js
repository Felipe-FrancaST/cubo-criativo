export async function notifyVipPrize(sb, row, { env = process.env, send = fetch } = {}) {
  if (!row?.claimed_at || Number(row.roll_value) !== 20) throw new Error('Solicitação inválida.');
  if (row.prize_email_sent_at) return;
  const to = String(env.ORDER_EMAIL_TO || '').split(/[;,\n]/).map(s => s.trim()).filter(Boolean);
  const from = String(env.RESEND_FROM || '').trim();
  const key = String(env.RESEND_API_KEY || '').trim();
  if (!key || !from || !to.length) throw new Error('Configure RESEND_API_KEY, RESEND_FROM e ORDER_EMAIL_TO.');
  // Only immutable identifiers in the payload, so concurrent retry requests share the same email.
  const response = await send('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(5000),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `vip-d20-${row.id}` },
    body: JSON.stringify({ from, to, subject: 'Cubo Criativo | Prêmio VIP solicitado — D20', text: `Um assinante tirou 20 e solicitou a miniatura personalizada.\nCiclo: ${row.cycle_key}\nCliente: ${row.user_id}\nSolicitação: ${row.id}\nAcesse Administração → Pedidos → Prêmios VIP para consultar o cliente e atender à solicitação.` }),
  });
  if (!response.ok) throw new Error(`Falha no envio do e-mail (${response.status}).`);
  const { error } = await sb.from('vip_present_rolls').update({ prize_email_sent_at: new Date().toISOString() }).eq('id', row.id).is('prize_email_sent_at', null);
  if (error) throw error;
}
