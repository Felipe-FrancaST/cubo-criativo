import React from 'react'

const field = 'w-full rounded-xl bg-slate-950/60 border border-white/15 px-3 py-2 text-sm text-white min-w-0'
export default function AdminVipPrizes({ accessToken }) {
  const [rows, setRows] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [success, setSuccess] = React.useState('')
  const [globalDays, setGlobalDays] = React.useState('45')
  const load = React.useCallback(async () => {
    setError(''); setBusy(true)
    try {
      const response = await fetch('/api/admin?action=vip-prize-settings', { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Falha ao carregar prêmios.')
      setRows(data.rewards)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }, [accessToken])
  React.useEffect(() => { load() }, [load])
  const edit = (roll, patch) => { setSuccess(''); setRows(current => current.map(row => row.roll === roll ? { ...row, ...patch } : row)) }
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(''); setSuccess('')
    try {
      const response = await fetch('/api/admin?action=vip-prize-settings', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ rewards: rows }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Falha ao salvar prêmios.')
      setRows(data.rewards); setSuccess('Configuração salva. Válida para as próximas rolagens.')
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <section className="admin-surface p-4 md:p-6 space-y-5">
    <div><h2 className="text-xl font-bold text-white">Prêmios do D20</h2><p className="text-sm text-slate-400 mt-1">Configure o desconto e a validade de cada resultado. Cupons pessoais, de uso único, válidos na loja, personalizadas e assinaturas. O resultado 20 mantém a miniatura personalizada e pode incluir um cupom adicional.</p></div>
    {error && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-red-200 text-sm">{error}</p>}
    {success && <p role="status" className="rounded-xl bg-emerald-500/10 p-3 text-emerald-200 text-sm">{success}</p>}
    {!rows ? <button type="button" disabled={busy} onClick={load} className="rounded-xl px-4 py-2 ring-1 ring-white/15">{busy ? 'Carregando...' : 'Tentar novamente'}</button> : <form onSubmit={save} className="space-y-4">
      <fieldset disabled={busy} className="space-y-4 min-w-0">
        <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white/5 p-3"><label className="text-sm text-slate-300 flex-1 min-w-[120px]">Validade padrão (dias)<input className={field} type="number" min="1" max="3650" step="1" value={globalDays} onChange={e => setGlobalDays(e.target.value)} /></label><button type="button" className="rounded-xl bg-white/10 px-4 py-2 text-sm" disabled={!Number.isInteger(Number(globalDays)) || Number(globalDays) < 1 || Number(globalDays) > 3650} onClick={() => { setSuccess(''); setRows(current => current.map(row => ({...row, validity_days: Number(globalDays)}))) }}>Aplicar a todos</button></div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map(row => <div key={row.roll} className={`rounded-2xl border p-3 space-y-3 ${row.roll === 20 ? 'border-amber-300/40 bg-amber-400/5' : 'border-white/10 bg-white/[0.03]'}`}>
          <div className="flex items-center gap-2"><span className="grid place-items-center h-9 w-9 rounded-xl bg-cyan-400/10 text-cyan-200 font-bold">{row.roll}</span><span className="text-sm font-medium text-white">{row.roll === 20 ? 'Prêmio máximo + cupom opcional' : `Resultado ${row.roll}`}</span></div>
          <label className="block text-xs text-slate-300">Tipo de desconto<select className={field} value={row.type} onChange={e => edit(row.roll, {type:e.target.value, value:e.target.value === 'none' ? 0 : row.value || 5})}><option value="none">Sem cupom</option><option value="percent">Percentual (%)</option><option value="fixed_min">Valor fixo (R$)</option></select></label>
          {row.type !== 'none' && <div className="grid grid-cols-2 gap-2"><label className="text-xs text-slate-300">Desconto ({row.type === 'percent' ? '%' : 'R$'})<input required className={field} type="number" min="0.01" max={row.type === 'percent' ? 100 : 100000} step="0.01" value={row.value} onChange={e => edit(row.roll, {value:e.target.value})} /></label><label className="text-xs text-slate-300">Validade (dias)<input required className={field} type="number" min="1" max="3650" step="1" value={row.validity_days} onChange={e => edit(row.roll, {validity_days:e.target.value})} /></label></div>}
          {row.roll === 20 && <p className="text-xs text-amber-200">A solicitação do prêmio físico gera um aviso em Pedidos e um e-mail administrativo.</p>}
        </div>)}</div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-400">A validade começa na rolagem. Cupons já emitidos mantêm seu valor e prazo.</p><button type="submit" disabled={busy} className="rounded-xl bg-emerald-300 text-slate-950 font-semibold px-5 py-3 disabled:opacity-50">{busy ? 'Salvando...' : 'Salvar prêmios'}</button></div>
    </form>}
  </section>
}
