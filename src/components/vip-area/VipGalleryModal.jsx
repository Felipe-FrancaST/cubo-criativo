import { vipGalleryImages } from '../../../shared/vipGallery.js'
import { vipItemLabel } from '../../../shared/vipItemCategory.js'
import React from 'react'
import Modal from '../Modal.jsx'

export default function VipGalleryModal({
  item,
  items = [],
  onItemChange,
  onClose,
  onImageError,
  collectionPreview = false,
  initialIndex = 0,
}) {
  const [index, setIndex] = React.useState(0)
  const gesture = React.useRef(null)
  const images = vipGalleryImages(item)
  React.useEffect(() => setIndex(initialIndex), [item?.id, initialIndex])
  const selectedIndex = Math.min(index, Math.max(0, images.length - 1))
  const itemIndex = items.findIndex(
    (entry) => String(entry.id) === String(item?.id)
  )
  const canBrowse = items.length > 1 && itemIndex >= 0 && Boolean(onItemChange)
  const changeItem = (delta) => {
    if (!canBrowse) return
    setIndex(0)
    onItemChange(items[(itemIndex + delta + items.length) % items.length])
  }
  const move = (delta) => {
    const next = selectedIndex + delta
    if (!collectionPreview && canBrowse && (next < 0 || next >= images.length)) {
      changeItem(delta)
    } else if (images.length) {
      setIndex((next + images.length) % images.length)
    }
  }
  return (
    <Modal
      open={Boolean(item)}
      onClose={onClose}
      title={item?.title || 'Miniatura'}
      widthClass={collectionPreview ? "w-[96vw] sm:w-[90vw]" : "w-[94vw] sm:w-[600px]"}
      mobileLayout={collectionPreview ? "fullscreen" : "sheet"}
      maxWidth={collectionPreview ? "max-w-[1080px]" : "max-w-[600px]"}
      zIndexClass="z-[240]"
      bodyClassName="vip-gallery-body"
      panelClassName={`vip-gallery-panel${collectionPreview ? " vip-collection-preview" : ""}`}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault()
          event.stopPropagation()
          move(event.key === 'ArrowRight' ? 1 : -1)
        }
      }}
    >
      <div className="vip-gallery">
        <div
          className="vip-gallery-stage"
          onPointerDown={(event) => {
            if (event.target.closest('button') || event.isPrimary === false)
              return
            if (event.pointerType === 'mouse' && event.button !== 0) return
            event.currentTarget.setPointerCapture?.(event.pointerId)
            gesture.current = { x: event.clientX, y: event.clientY }
          }}
          onPointerCancel={() => {
            gesture.current = null
          }}
          onPointerUp={(event) => {
            const start = gesture.current
            gesture.current = null
            if (!start || (images.length < 2 && (collectionPreview || !canBrowse))) return
            const delta = event.clientX - start.x
            if (
              Math.abs(delta) > 40 &&
              Math.abs(delta) > Math.abs(event.clientY - start.y) * 1.2
            )
              move(delta < 0 ? 1 : -1)
          }}
        >
          {images.length ? (
            <img
              key={images[selectedIndex]}
              draggable={false}
              src={images[selectedIndex]}
              alt={`${item?.title}, imagem ${selectedIndex + 1} de ${images.length}`}
              onError={onImageError}
            />
          ) : (
            <p>Imagem indisponível.</p>
          )}
          {(images.length > 1 || (!collectionPreview && canBrowse)) && (
            <>
              <button
                type="button"
                className="vip-gallery-prev customer-icon-button"
                onClick={() => move(-1)}
                aria-label="Imagem anterior"
              >
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="m15 18-6-6 6-6" />
                </svg>
              </button>
              <button
                type="button"
                className="vip-gallery-next customer-icon-button"
                onClick={() => move(1)}
                aria-label="Próxima imagem"
              >
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="m9 6 6 6-6 6" />
                </svg>
              </button>
              <span className="vip-gallery-count" aria-live="polite">
                {images.length
                  ? `${selectedIndex + 1}/${images.length}`
                  : 'Sem foto'}
                {!collectionPreview && canBrowse ? ` · Peça ${itemIndex + 1} de ${items.length}` : ''}
              </span>
            </>
          )}
        </div>
        {images.length > 1 && (
          <div className="vip-preview-thumbnails" aria-label="Fotos da peça">
            {images.map((url, photoIndex) => (
              <button type="button" key={url} onClick={() => setIndex(photoIndex)} aria-label={`Ver imagem ${photoIndex + 1}`} aria-pressed={selectedIndex === photoIndex}>
                <img src={url} alt="" loading="lazy" draggable={false} />
              </button>
            ))}
          </div>
        )}
        {collectionPreview && item && <div className="vip-preview-meta">
          <div><small>{vipItemLabel(item)}</small><strong>{item.title}</strong></div>
          {canBrowse && <div className="vip-preview-piece-nav" aria-label="Navegar entre peças">
            <button type="button" onClick={() => changeItem(-1)} aria-label="Peça anterior">‹</button>
            <small>{itemIndex + 1} de {items.length}</small>
            <button type="button" onClick={() => changeItem(1)} aria-label="Próxima peça">›</button>
          </div>}
        </div>}
        {item?.description && (
          <p className="vip-gallery-description">{item.description}</p>
        )}
      </div>
    </Modal>
  )
}
