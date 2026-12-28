// Finds the sentence a selected word sits in, so it can be saved with the lookup.

const MAX_SENTENCE = 500   // matches the check in supabase/quiz.sql

// The sentence of `text` that contains character `offset`.
export function sentenceAt(text: string, offset: number): string | null {
  // Epub files wrap lines mid-sentence, and the segmenter treats a newline as a
  // sentence end. Swapping one character for one keeps `offset` valid.
  text = text.replace(/\s/g, " ")
  let sentence = text
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    for (const s of new Intl.Segmenter("en", { granularity: "sentence" }).segment(text)) {
      if (offset < s.index + s.segment.length) { sentence = s.segment; break }
    }
  }
  const clean = sentence.replace(/\s+/g, " ").trim()
  return clean && clean.length <= MAX_SENTENCE ? clean : null
}

// Same, starting from a selection inside the book page.
export function sentenceFromRange(range: Range): string | null {
  const node = range.startContainer
  const el = node.nodeType === 1 ? (node as Element) : node.parentElement
  const block = el?.closest("p, li, blockquote, td, dd, h1, h2, h3, h4, h5, h6, div")
  if (!block) return null
  // Length of everything before the selection = its offset in the block's text
  const before = range.cloneRange()
  before.selectNodeContents(block)
  before.setEnd(range.startContainer, range.startOffset)
  return sentenceAt(block.textContent ?? "", before.toString().length)
}
