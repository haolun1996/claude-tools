/** A small RGB copy of a paste for terminals without pictures: `rgb` is base64, 3 bytes a pixel. */
export type StoredThumb = { width: number; height: number; rgb: string }

/** One `[Image #n]` tag of the draft, as its tile draws it. */
export type PastedImage = {
  n: number
  /** The PNG to draw: the cached paste or its converted copy; null when there is none. */
  path: string | null
  /** Pixel size; null when unknown, and the tile takes a default shape. */
  size: { width: number; height: number } | null
  /** Set when the terminal gets half blocks instead of a picture. */
  thumb: StoredThumb | null
}

declare module 'claude-code' {
  interface PluginState {
    'image-view': {
      images: Shaped<PastedImage[]>
    }
  }
}
