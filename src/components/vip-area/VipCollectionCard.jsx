import React from 'react'
import { vipGalleryImages } from '../../../shared/vipGallery.js'

export default function VipCollectionCard({ item, categoryLabel, priority, onPreview }) {
  const images = vipGalleryImages(item)
  const [photo, setPhoto] = React.useState(0)
  const current = Math.min(photo, Math.max(0, images.length - 1))
  const move = delta => setPhoto((current + delta + images.length) % images.length)
  return <article className="vip-collection-card">
    <div className="vip-collection-media">
      <button type="button" className="vip-collection-open" onClick={() => onPreview(item, current)} aria-label={`Ampliar ${item.title}`}>
        {images.length ? <img src={images[current]} alt={item.title} loading={priority ? 'eager' : 'lazy'} decoding="async" draggable={false} /> : <span className="vip-collection-no-photo">Sem foto</span>}
      </button>
      {images.length > 1 && <>
        <button type="button" className="vip-card-photo-arrow vip-card-photo-prev" onClick={() => move(-1)} aria-label={`Foto anterior de ${item.title}`}>‹</button>
        <button type="button" className="vip-card-photo-arrow vip-card-photo-next" onClick={() => move(1)} aria-label={`Próxima foto de ${item.title}`}>›</button>
        <div className="vip-card-photo-count" aria-live="polite">{current + 1}/{images.length}</div>
      </>}
    </div>
    <button type="button" className="vip-collection-info" onClick={() => onPreview(item, current)}>
      <small>{categoryLabel}</small><span>{item.title}</span>
    </button>
  </article>
}
