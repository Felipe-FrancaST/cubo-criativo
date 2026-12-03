import React from 'react'
import Modal from '../../../components/Modal.jsx'
import { vipItemCategory } from '../../../../shared/vipItemCategory.js'
import { VIP_MAX_PHOTOS, vipGalleryImages } from '../../../../shared/vipGallery.js'

function PhotoPreview({ entry }) {
  const [url, setUrl] = React.useState(typeof entry === 'string' ? entry : '')
  React.useEffect(() => {
    if (typeof entry === 'string') { setUrl(entry); return }
    const objectUrl = URL.createObjectURL(entry)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [entry])
  return url ? <img src={url} alt="" draggable={false} className="h-full w-full object-contain" /> : null
}

export function VipPhotoPicker({ entries, onChange, disabled, inputId }) {
  const [error, setError] = React.useState('')
  const drag = React.useRef(null)
  const [over, setOver] = React.useState(null)
  function add(event) {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length) return
    if (files.some(file => !file.type.startsWith('image/') || file.size > 10 * 1024 * 1024)) {
      setError('Envie apenas imagens de até 10 MB cada.'); return
    }
    if (entries.length + files.length > VIP_MAX_PHOTOS) {
      setError(`Limite de ${VIP_MAX_PHOTOS} fotos por peça. Remova fotos ou selecione menos arquivos.`); return
    }
    setError(''); onChange([...entries, ...files])
  }
  function reorder(from, to) {
    if (from === null || from === to || disabled || from < 0 || from >= entries.length) return
    const next = [...entries]; next.splice(to, 0, next.splice(from, 1)[0]); onChange(next)
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label className="cursor-pointer rounded-xl bg-white/10 px-4 py-3 text-sm font-medium text-white hover:bg-white/15">
        Adicionar fotos
        <input id={inputId} className="sr-only" type="file" accept="image/*" multiple onChange={add} disabled={disabled || entries.length >= VIP_MAX_PHOTOS} />
      </label>
      <span className="text-xs text-slate-400">{entries.length}/{VIP_MAX_PHOTOS} fotos · até 10 MB cada</span>
    </div>
    <p className="text-xs text-slate-400">Arraste as fotos para ordenar. A primeira é a capa. No teclado, foque uma foto e use Alt + ← ou →.</p>
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
      {entries.map((entry, index) => <div key={`${typeof entry === 'string' ? entry : entry.name}-${index}`}
        className={`relative aspect-square overflow-hidden rounded-lg bg-black/30 ring-1 ${over === index ? 'ring-teal-300' : 'ring-white/10'}`}
        tabIndex={disabled ? -1 : 0} aria-label={`Foto ${index + 1}${index === 0 ? ', capa' : ''}`}
        draggable={!disabled} onDragStart={event => { drag.current = index; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)) }}
        onDragOver={event => { if (drag.current !== null && !disabled) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(index) } }}
        onDrop={event => { event.preventDefault(); reorder(drag.current, index); drag.current = null; setOver(null) }}
        onDragEnd={() => { drag.current = null; setOver(null) }}
        onKeyDown={event => { if (event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); reorder(index, Math.max(0, Math.min(entries.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1)))) } }}>
        <PhotoPreview entry={entry} />
        <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] text-white">{index === 0 ? 'Capa' : index + 1}</span>
        <button type="button" disabled={disabled} onClick={() => { setError(''); onChange(entries.filter((_, i) => i !== index)) }} className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-full bg-black/75 text-white" aria-label={`Remover foto ${index + 1}`}>×</button>
      </div>)}
    </div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
  </div>
}

export default function VipPhotoEditor({ item, onSave, onClose }) {
  const [entries, setEntries] = React.useState(() => vipGalleryImages(item))
  const [fields, setFields] = React.useState(() => ({
    title: item.title || '', description: item.description || '', cycle_key: item.cycle_key || '',
    item_type: vipItemCategory(item), sort_order: item.sort_order ?? 1000,
  }))
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const change = (key, value) => setFields(prev => ({ ...prev, [key]: value }))
  const inputClass = 'mt-1.5 w-full rounded-xl bg-black/20 px-3 py-3 text-sm text-white ring-1 ring-white/10'
  async function submit(event) {
    event.preventDefault()
    if (busy || !entries.length) return
    setBusy(true); setError('')
    try { await onSave(item, entries, fields); onClose() }
    catch (e) { setError(e.message || 'Falha ao salvar a peça.') }
    finally { setBusy(false) }
  }
  return <Modal open onClose={onClose} title="Editar peça VIP" maxWidth="max-w-[760px]" busy={busy} zIndexClass="z-[240]">
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="text-xs text-slate-300 sm:col-span-2">Nome<input required minLength={2} className={inputClass} value={fields.title} onChange={e => change('title', e.target.value)} /></label>
        <label className="text-xs text-slate-300">Categoria<select className={inputClass} value={fields.item_type} onChange={e => change('item_type', e.target.value)}><option value="miniature">Miniatura</option><option value="boss">Boss</option><option value="construction">Construção</option></select></label>
        <label className="text-xs text-slate-300">Ciclo (opcional)<input type="month" className={inputClass} value={fields.cycle_key} onChange={e => change('cycle_key', e.target.value)} /></label>
        <label className="text-xs text-slate-300">Ordem de exibição<input type="number" required min="0" max="2147483647" step="1" className={inputClass} value={fields.sort_order} onChange={e => change('sort_order', e.target.value)} /></label>
        <label className="text-xs text-slate-300 sm:col-span-2">Descrição<textarea rows={3} className={inputClass} value={fields.description} onChange={e => change('description', e.target.value)} /></label>
      </fieldset>
      <div className="border-t border-white/10 pt-4"><h4 className="mb-3 text-sm font-semibold text-white">Galeria de imagens</h4><VipPhotoPicker entries={entries} onChange={setEntries} disabled={busy} /></div>
      {error && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" disabled={busy} onClick={onClose} className="rounded-xl border border-white/10 px-4 py-3 text-sm text-slate-200 disabled:opacity-50">Cancelar</button>
        <button type="submit" disabled={busy || !entries.length} className="rounded-xl bg-teal-300 px-4 py-3 font-semibold text-slate-950 disabled:opacity-50">{busy ? 'Salvando...' : 'Salvar alterações'}</button>
      </div>
    </form>
  </Modal>
}

export function VipDeleteConfirm({ item, onDelete, onClose }) {
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  async function confirm() {
    if (busy) return
    setBusy(true); setError('')
    try { await onDelete(item); onClose() }
    catch (e) { setError(e.message || 'Falha ao excluir a peça.') }
    finally { setBusy(false) }
  }
  return <Modal open onClose={onClose} title="Excluir peça VIP" maxWidth="max-w-[460px]" busy={busy} zIndexClass="z-[240]">
    <div className="space-y-4">
      <p className="text-sm text-slate-200">Excluir <strong>{item.title}</strong> da biblioteca e de sua coleção? Esta ação não pode ser desfeita.</p>
      <p className="text-xs text-slate-400">Peças já escolhidas por assinantes são protegidas contra exclusão.</p>
      {error && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-200">{error}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" disabled={busy} onClick={onClose} className="rounded-xl border border-white/10 px-4 py-3 text-sm text-slate-200">Cancelar</button>
        <button type="button" disabled={busy} onClick={confirm} className="rounded-xl bg-red-500/20 px-4 py-3 text-sm font-semibold text-red-100 ring-1 ring-red-500/40 disabled:opacity-50">{busy ? 'Excluindo...' : 'Excluir peça'}</button>
      </div>
    </div>
  </Modal>
}
