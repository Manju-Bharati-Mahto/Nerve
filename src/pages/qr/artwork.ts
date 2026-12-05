/**
 * Browser-side helpers for QR artwork: downloads and logo uploads.
 */

const safeName = (s: string) => s.replace(/[^\w.-]+/g, '_') || 'qr-code'

function save(href: string, name: string) {
  const a = document.createElement('a'); a.href = href; a.download = name; a.click()
}

export function downloadSvgText(svg: string, title: string) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  save(url, `${safeName(title)}.svg`)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Rasterise SVG text to a PNG at `width` px, keeping its aspect ratio (a caption frame makes it taller). */
export function downloadPngFromSvg(svg: string, title: string, width = 1200): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    const img = new Image()
    img.onload = () => {
      try {
        const ratio = img.naturalHeight / img.naturalWidth || 1
        const canvas = document.createElement('canvas')
        canvas.width = width; canvas.height = Math.round(width * ratio)
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        save(canvas.toDataURL('image/png'), `${safeName(title)}.png`)
        resolve()
      } catch {
        reject(new Error('This browser blocked the PNG export for this design — download the SVG or use Print instead.'))
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not render the artwork.')) }
    img.src = url
  })
}

/** The server's JSON limit is 100 KB; keep the encoded logo comfortably under it. */
const MAX_LOGO_CHARS = 90_000

/**
 * Turn an uploaded image into a small PNG data URI, embedded in the QR artwork.
 * (A web link can't be used: an SVG shown through <img> never loads outside images.)
 * Tries 256 → 192 → 128 px until it fits.
 */
export function logoFileToDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|svg\+xml|gif)$/.test(file.type)) {
      reject(new Error('Choose a PNG, JPG, WebP or SVG image.')); return
    }
    if (file.size > 8 * 1024 * 1024) { reject(new Error('That image is over 8 MB — choose a smaller one.')); return }
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      try {
        for (const max of [256, 192, 128, 96]) {
          const k = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max))
          const w = Math.max(1, Math.round((img.naturalWidth || max) * k))
          const h = Math.max(1, Math.round((img.naturalHeight || max) * k))
          const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h
          canvas.getContext('2d')!.drawImage(img, 0, 0, w, h)
          const data = canvas.toDataURL('image/png')
          if (data.length <= MAX_LOGO_CHARS) { resolve(data); return }
        }
        reject(new Error('That image is too detailed to embed — try a simpler logo.'))
      } catch {
        reject(new Error('Could not read that image.'))
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')) }
    img.src = url
  })
}
