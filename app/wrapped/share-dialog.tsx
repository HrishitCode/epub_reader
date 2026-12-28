"use client"

import { useEffect, useRef, useState } from "react"
import { renderStory, type StoryCard } from "../lib/storyCard"

// Shows the finished story image, then hands it to the phone's share menu.
//
// A website can't open Instagram's story editor directly (that needs a native
// app), but it can share an image FILE, and Instagram offers "Story" for those.
// The image is made before the button is tapped because browsers only allow
// sharing straight after a tap — waiting for it to draw would lose that.
export default function ShareDialog({ card, year, onClose }: {
  card: StoryCard
  year: number
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [image, setImage] = useState<{ file: File; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Native <dialog>: traps focus and closes on Escape by itself
  useEffect(() => { if (!dialogRef.current?.open) dialogRef.current?.showModal() }, [])

  useEffect(() => {
    let url: string | null = null
    let stale = false
    renderStory(card, `My ${year} in books`)
      .then(blob => {
        if (stale) return
        url = URL.createObjectURL(blob)
        setImage({ file: new File([blob], `my-${year}-in-books.png`, { type: "image/png" }), url })
      })
      .catch(err => {
        console.error("Story image failed:", err)
        if (!stale) setError("Couldn't make the image. Close this and try again.")
      })
    return () => { stale = true; if (url) URL.revokeObjectURL(url) }
  }, [card, year])

  const canShare = !!image && !!navigator.canShare?.({ files: [image.file] })

  const share = async () => {
    if (!image) return
    setError(null)
    try {
      await navigator.share({ files: [image.file] })
    } catch (err) {
      if ((err as Error).name === "AbortError") return   // closed the share menu
      console.error("Sharing failed:", err)
      setError("Couldn't open the share menu. Save the image and add it to your story from Instagram.")
    }
  }

  const button = "min-h-12 flex items-center justify-center rounded-full px-6 text-base"
  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
      aria-label="Share to your story"
      className="m-auto w-[min(92vw,380px)] max-h-[94svh] rounded-2xl p-5 font-serif backdrop:bg-black/70"
      style={{ background: "#211a17", color: "#f7efe6" }}
    >
      <div className="flex flex-col gap-4">
        <div className="mx-auto aspect-[9/16] h-[min(56svh,520px)] rounded-lg overflow-hidden flex items-center justify-center" style={{ background: card.cloth.bg }}>
          {image
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={image.url} alt="Preview of your story" className="w-full h-full" />
            : !error && <p style={{ color: card.cloth.fg }}>Making your story…</p>}
        </div>

        {error
          ? <p role="alert" className="text-base">{error}</p>
          : <p className="text-base leading-snug text-center">
              {canShare || !image
                ? "Tap Share, pick Instagram, then Story."
                : "Save the image, then add it to your story from Instagram on your phone."}
            </p>}

        <div className="flex flex-col gap-2">
          {(canShare || !image) && (
            <button onClick={share} disabled={!image} className={`${button} disabled:opacity-50`} style={{ background: "#f7efe6", color: "#211a17" }}>
              Share
            </button>
          )}
          {image && (
            <a href={image.url} download={image.file.name} className={`${button} border`}
              style={canShare ? { borderColor: "#f7efe680" } : { background: "#f7efe6", color: "#211a17" }}>
              Save image
            </a>
          )}
          <button onClick={onClose} className={button}>Close</button>
        </div>
      </div>
    </dialog>
  )
}
