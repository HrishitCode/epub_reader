// Draws a 1080×1920 image for Instagram Stories, designed as a cloth-bound book
// cover: woven ground, spine down the left, stamped border.
//
// Why canvas and not a screenshot: the page is laid out for reading on a phone,
// with buttons and progress bars. A story needs its own layout, larger type, and
// clear space where Instagram puts its own controls.

export type Cloth = { bg: string; fg: string; accent: string }
export type CoverArt = { title: string | null; cover_url: string | null }
export type StoryBlock =
  | { kind: "text"; text: string; size: "big" | "title" | "body"; accent?: boolean; maxLines?: number }
  | { kind: "covers"; books: CoverArt[] }
  | { kind: "rows"; rows: [string, string][] }
export type StoryCard = { cloth: Cloth; blocks: StoryBlock[] }

const W = 1080, H = 1920
const SPINE = 84
const LEFT = 176, RIGHT = 988, WIDTH = RIGHT - LEFT, CENTER = (LEFT + RIGHT) / 2
// Instagram covers roughly the top 250 px and bottom 340 px with its own UI
const TOP = 280, BOTTOM = 1460, FOOTER_Y = 1545
const GAP = 40
const SERIF = `Georgia, "Times New Roman", serif`
const SIZES = { big: 250, title: 84, body: 46 }
const MIN_SIZES = { big: 90, title: 54, body: 38 }

type Ctx = CanvasRenderingContext2D
type Laid = { height: number; draw: (y: number) => void }

function ellipsize(ctx: Ctx, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text
  let s = text
  while (s && ctx.measureText(s + "…").width > width) s = s.slice(0, -1)
  return s.trimEnd() + "…"
}

function wrap(ctx: Ctx, text: string, width: number): string[] {
  const lines: string[] = []
  let line = ""
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = word }
    else line = next
  }
  if (line) lines.push(line)
  return lines
}

function layText(ctx: Ctx, b: Extract<StoryBlock, { kind: "text" }>, cloth: Cloth): Laid {
  const maxLines = b.maxLines ?? (b.size === "big" ? 1 : 3)
  let size = SIZES[b.size]
  let lines: string[]
  // Shrink until it fits the lines allowed and no single word sticks out
  for (;;) {
    ctx.font = `${size}px ${SERIF}`
    lines = wrap(ctx, b.text, WIDTH)
    const fits = lines.length <= maxLines && lines.every(l => ctx.measureText(l).width <= WIDTH)
    if (fits || size <= MIN_SIZES[b.size]) break
    size -= 4
  }
  if (lines.length > maxLines) lines = [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(" ")]
  lines = lines.map(l => ellipsize(ctx, l, WIDTH))
  const lineHeight = size * (b.size === "body" ? 1.38 : 1.12)
  return {
    height: lines.length * lineHeight,
    draw: y => {
      ctx.font = `${size}px ${SERIF}`
      ctx.fillStyle = b.accent ? cloth.accent : cloth.fg
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      lines.forEach((l, i) => ctx.fillText(l, CENTER, y + lineHeight * (i + 0.5)))
    },
  }
}

function layRows(ctx: Ctx, rows: [string, string][], cloth: Cloth): Laid {
  const ROW = 92
  return {
    height: rows.length * ROW,
    draw: y => rows.forEach(([label, value], i) => {
      const top = y + i * ROW
      ctx.globalAlpha = 0.3
      ctx.fillStyle = cloth.fg
      ctx.fillRect(LEFT, top, WIDTH, 2)
      ctx.globalAlpha = 1
      ctx.font = `42px ${SERIF}`
      ctx.textBaseline = "middle"
      ctx.textAlign = "left"
      ctx.fillText(label, LEFT, top + ROW / 2)
      const room = WIDTH - ctx.measureText(label).width - 40
      ctx.fillStyle = cloth.accent
      ctx.textAlign = "right"
      ctx.fillText(ellipsize(ctx, value, room), RIGHT, top + ROW / 2)
    }),
  }
}

type LoadedCover = CoverArt & { image: ImageBitmap | null }

function drawCover(ctx: Ctx, book: LoadedCover, w: number, h: number) {
  ctx.save()
  ctx.shadowColor = "rgba(0,0,0,0.45)"
  ctx.shadowBlur = 50
  ctx.shadowOffsetY = 26
  ctx.fillStyle = "#d9cfc4"
  ctx.fillRect(-w / 2, -h / 2, w, h)
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.rect(-w / 2, -h / 2, w, h)
  ctx.clip()
  if (book.image) {   // fill the cover, cropping what doesn't fit
    const scale = Math.max(w / book.image.width, h / book.image.height)
    const iw = book.image.width * scale, ih = book.image.height * scale
    ctx.drawImage(book.image, -iw / 2, -ih / 2, iw, ih)
  } else {
    const size = Math.round(w / 9)
    ctx.font = `${size}px ${SERIF}`
    ctx.fillStyle = "#3d2b1f"
    ctx.textAlign = "left"
    ctx.textBaseline = "alphabetic"
    const lines = wrap(ctx, book.title ?? "Untitled", w * 0.8).slice(0, 5)
    lines.forEach((l, i) => ctx.fillText(
      ellipsize(ctx, l, w * 0.84), -w * 0.4, h / 2 - w * 0.1 - (lines.length - 1 - i) * size * 1.25))
  }
  const hinge = ctx.createLinearGradient(-w / 2, 0, -w / 2 + w * 0.07, 0)
  hinge.addColorStop(0, "rgba(0,0,0,0.35)")
  hinge.addColorStop(1, "rgba(0,0,0,0)")
  ctx.fillStyle = hinge
  ctx.fillRect(-w / 2, -h / 2, w * 0.07, h)
  ctx.restore()
}

// One cover stands alone; several are fanned like a hand of cards
function layCovers(ctx: Ctx, books: LoadedCover[], maxHeight: number): Laid {
  const n = books.length
  const h = Math.min(maxHeight, n === 1 ? 640 : 440)
  const w = h * (2 / 3)
  const step = n > 1 ? Math.min(w * 0.8, (WIDTH - w) / (n - 1)) : 0
  const pad = n > 1 ? 36 : 0   // room for the tilted corners
  return {
    height: h + pad * 2,
    draw: y => books.forEach((b, i) => {
      const off = i - (n - 1) / 2
      ctx.save()
      ctx.translate(CENTER + off * step, y + pad + h / 2 + Math.abs(off) * 10)
      ctx.rotate((off * 5 * Math.PI) / 180)
      drawCover(ctx, b, w, h)
      ctx.restore()
    }),
  }
}

async function loadCover(book: CoverArt): Promise<LoadedCover> {
  if (!book.cover_url) return { ...book, image: null }
  try {
    // Fetched as data (not via <img>) so the canvas stays exportable. "reload"
    // skips a copy the page may have cached without cross-origin permission.
    const res = await fetch(book.cover_url, { cache: "reload" })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return { ...book, image: await createImageBitmap(await res.blob()) }
  } catch (err) {
    console.warn("Cover left out of story:", err)
    return { ...book, image: null }
  }
}

function drawBinding(ctx: Ctx, cloth: Cloth) {
  ctx.fillStyle = cloth.bg
  ctx.fillRect(0, 0, W, H)

  // Weave: a small repeating tile of over/under threads
  const tile = document.createElement("canvas")
  tile.width = tile.height = 6
  const tc = tile.getContext("2d")!
  tc.fillStyle = "rgba(255,255,255,0.05)"
  tc.fillRect(0, 0, 3, 2); tc.fillRect(3, 3, 3, 2)
  tc.fillStyle = "rgba(0,0,0,0.07)"
  tc.fillRect(3, 0, 3, 2); tc.fillRect(0, 3, 3, 2)
  ctx.fillStyle = ctx.createPattern(tile, "repeat")!
  ctx.fillRect(0, 0, W, H)

  // Light from the top left
  const light = ctx.createRadialGradient(W * 0.3, H * 0.2, 0, W * 0.3, H * 0.2, H)
  light.addColorStop(0, "rgba(255,255,255,0.10)")
  light.addColorStop(1, "rgba(0,0,0,0.20)")
  ctx.fillStyle = light
  ctx.fillRect(0, 0, W, H)

  // Spine, then the groove where the cover hinges
  const spine = ctx.createLinearGradient(0, 0, SPINE, 0)
  spine.addColorStop(0, "rgba(0,0,0,0.38)")
  spine.addColorStop(0.55, "rgba(0,0,0,0.08)")
  spine.addColorStop(0.8, "rgba(0,0,0,0.30)")
  spine.addColorStop(1, "rgba(255,255,255,0.10)")
  ctx.fillStyle = spine
  ctx.fillRect(0, 0, SPINE, H)

  // Stamped double border
  ctx.strokeStyle = cloth.accent
  const frame = (inset: number, width: number) => {
    ctx.lineWidth = width
    ctx.strokeRect(SPINE + inset, inset, W - SPINE - inset * 2, H - inset * 2)
  }
  frame(36, 5)
  frame(52, 2)
}

export async function renderStory(card: StoryCard, footer: string): Promise<Blob> {
  const { cloth } = card
  const canvas = document.createElement("canvas")
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Canvas isn't available")

  const covers = new Map<StoryBlock, LoadedCover[]>()
  for (const b of card.blocks) {
    if (b.kind === "covers") covers.set(b, await Promise.all(b.books.map(loadCover)))
  }

  drawBinding(ctx, cloth)

  // Text takes the room it needs; covers get what's left
  const room = BOTTOM - TOP - GAP * (card.blocks.length - 1)
  const fixed = new Map<StoryBlock, Laid>()
  for (const b of card.blocks) {
    if (b.kind === "text") fixed.set(b, layText(ctx, b, cloth))
    if (b.kind === "rows") fixed.set(b, layRows(ctx, b.rows, cloth))
  }
  const used = [...fixed.values()].reduce((n, l) => n + l.height, 0)
  const laid = card.blocks.map(b =>
    fixed.get(b) ?? layCovers(ctx, covers.get(b)!, Math.max(200, room - used - 72)))

  const total = laid.reduce((n, l) => n + l.height, 0) + GAP * (laid.length - 1)
  let y = TOP + Math.max(0, (BOTTOM - TOP - total) / 2)
  for (const l of laid) { l.draw(y); y += l.height + GAP }

  ctx.font = `38px ${SERIF}`
  ctx.fillStyle = cloth.accent
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(footer, CENTER, FOOTER_Y)

  // Not canvas.toBlob(): browsers run that when idle and can put it off for
  // seconds. This blocks for a few hundredths of a second but always finishes.
  const base64 = canvas.toDataURL("image/png").split(",")[1]
  if (!base64) throw new Error("Couldn't create the image")
  return new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type: "image/png" })
}
