import React from 'react'
export default function AdminVipPrizeRequests({ accessToken, count, onChange }) {
  const [rows, setRows] = React.useState([])
  const [total, setTotal] = React.useState(0)
  const [page, setPage] = React.useState(0)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [confirm, setConfirm] = React.useState(null)
  const [open, setOpen] = React.useState(false)
  const load = React.useCallback(async () => {
    setError(''); setBusy(true)
    try {
      const res = await fetch(`/api/admin?action=vip-prize-requests&page=${page}`, { headers: {Authorization:`Bearer ${accessToken}`}, cache:'no-store' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Não foi possível carregar as solicitações.')
      setRows(data.requests); setTotal(data.count)
      if (page > 0 && !data.requests.length) setPage(page - 1)
    } catch(e) { setError(e.message) } finally { setBusy(false) }
  }, [accessToken, page])
  React.useEffect(() => { if (open || count > 0) load() }, [load, count, open])
  async function act(id, operation) {
    setBusy(true); setError('')
    try {
      const res = await fetch('/api/admin?action=vip-prize-requests', {method:'POST', headers:{Authorization:`Bearer ${accessToken}`, 'Content-Type':'application/json'}, body:JSON.stringify({id,operation})})
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Não foi possível concluir a ação.')
      setConfirm(null); await load(); onChange?.()
    } catch(e) { setError(e.message) } finally { setBusy(false) }
  }
  return <section className={`rounded-2xl border p-4 space-y-3 ${count > 0 ? 'border-amber-300/40 bg-amber-400/5' : 'border-white/10'}`}>
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold text-white flex items-center gap-2"><span className="material-icons text-amber-300" aria-hidden="true">redeem</span>Prêmios VIP — D20 {count > 0 && <span className="rounded-full bg-amber-300 px-2 text-slate-950 text-xs">{count} pendente(s)</span>}</h3><p className="text-xs text-slate-400">Solicitações de miniatura personalizada, não são pedidos pagos.</p></div><button type="button" onClick={() => setOpen(v => !v)} className="rounded-xl ring-1 ring-white/15 px-3 py-2 text-sm">{open ? 'Recolher' : 'Ver solicitações'}</button></div>
    {(open || count > 0) && <div className="space-y-3">{error && <p role="alert" className="text-sm text-red-200">{error}</p>}{busy && <p role="status" className="text-sm text-slate-400">Carregando...</p>}{!busy && !error && !rows.length && <p className="text-sm text-slate-400">Nenhum prêmio aguardando atendimento.</p>}
      {rows.map(row => <article key={row.id} className="rounded-xl border border-white/10 bg-slate-950/40 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"><div className="min-w-0"><p className="font-semibold text-white break-words">{row.customer?.full_name || row.user_id}</p><p className="text-sm text-slate-300">{row.customer?.phone || 'Telefone não cadastrado'} · Ciclo {row.cycle_key}</p><p className="text-xs text-slate-400">Solicitado em {new Date(row.claimed_at).toLocaleString('pt-BR')}</p><p className={`text-xs ${row.prize_email_sent_at ? 'text-emerald-200' : 'text-amber-200'}`}>{row.prize_email_sent_at ? 'E-mail enviado ao administrador' : 'E-mail ainda não confirmado'}</p></div><div className="flex flex-wrap gap-2">{!row.prize_email_sent_at && <button type="button" disabled={busy} onClick={() => act(row.id,'retry_email')} className="rounded-xl ring-1 ring-white/15 px-3 py-2 text-sm">Reenviar aviso</button>}{confirm === row.id ? <><button disabled={busy} type="button" onClick={() => act(row.id,'resolve')} className="rounded-xl bg-emerald-300 text-black px-3 py-2 text-sm">Confirmar atendimento</button><button type="button" onClick={() => setConfirm(null)} className="rounded-xl px-3 py-2 text-sm">Cancelar</button></> : <button type="button" onClick={() => setConfirm(row.id)} className="rounded-xl bg-emerald-300/10 text-emerald-200 px-3 py-2 text-sm">Marcar atendido</button>}</div></article>)}
      {total > 25 && <div className="flex justify-between text-sm"><button type="button" disabled={page === 0 || busy} onClick={() => setPage(p=>p-1)}>Anterior</button><span>{page+1} / {Math.ceil(total/25)}</span><button type="button" disabled={(page+1)*25>=total || busy} onClick={() => setPage(p=>p+1)}>Próxima</button></div>}
    </div>}
  </section>
}
