import React from 'react'
export default function VipCheckoutCoupon({ token, planId, subtotalCents, value, onChange, disabled }) {
  const [error, setError] = React.useState('')
  const request = React.useRef(0)
  React.useEffect(() => () => { request.current += 1 }, [])
  async function apply() {
    const code = value.code.trim().toUpperCase()
    if (!code || !planId || value.busy) return
    const id = ++request.current
    setError(''); onChange({ code, busy: true, applied: false, discount: 0 })
    try {
      const res = await fetch('/api/coupons?action=validate', {method:'POST', headers:{Authorization:`Bearer ${token}`, 'Content-Type':'application/json'}, body:JSON.stringify({code, subtotal:subtotalCents / 100, order_type:'vip', vip_plan_id:planId})})
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Cupom inválido.')
      if (id === request.current) onChange({code:data.coupon?.code || code, busy:false, applied:true, discount:Math.round(Number(data.discount || 0)*100)})
    } catch(e) { if (id === request.current) { setError(e.message); onChange({code,busy:false,applied:false,discount:0}) } }
  }
  return <div className="my-3 space-y-2"><label className="block text-sm text-slate-300">Cupom de desconto<input disabled={disabled || value.busy} value={value.code} onChange={e => { setError(''); onChange({code:e.target.value.toUpperCase(),busy:false,applied:false,discount:0}) }} placeholder="Digite seu cupom" className="block w-full rounded-xl bg-black/20 ring-1 ring-white/15 px-3 py-2 mt-1 text-white" /></label><div className="flex items-center gap-2"><button type="button" disabled={disabled || value.busy || !value.code.trim() || value.applied} onClick={apply} className="rounded-xl bg-cyan-300 text-black font-semibold px-3 py-2 text-sm disabled:opacity-50">{value.busy ? 'Validando...' : value.applied ? 'Aplicado' : 'Aplicar cupom'}</button>{value.code && <button disabled={disabled || value.busy} type="button" onClick={() => {setError(''); onChange({code:'',busy:false,applied:false,discount:0})}} className="text-sm text-slate-300 px-2">Remover</button>}</div>{error && <p role="alert" className="text-red-200 text-xs">{error}</p>}{value.applied && <p role="status" className="text-emerald-200 text-xs">Desconto de {(value.discount / 100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} aplicado.</p>}</div>
}
