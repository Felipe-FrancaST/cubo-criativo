export const VIP_MAX_PHOTOS = 12

// Preserve the cover first, including old records without a gallery.
export function vipGalleryImages(item) {
  const gallery = Array.isArray(item?.gallery_images) ? item.gallery_images : []
  return [...new Set([item?.image_url, ...gallery]
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim()))]
}

export function vipGalleryPayload(images) {
  if (!Array.isArray(images) || !images.length || images.length > VIP_MAX_PHOTOS ||
      images.some(url => typeof url !== 'string' || !url.trim())) {
    throw new Error(`Selecione de 1 a ${VIP_MAX_PHOTOS} imagens válidas.`)
  }
  const gallery = vipGalleryImages({ gallery_images: images })
  return { image_url: gallery[0], gallery_images: gallery }
}
