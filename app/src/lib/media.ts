/** Mirrors server/media/engine.ts — the media kinds, the DTO summary shape and the server caps (the UI refuses early with the same numbers). */
export type MediaKind = 'image' | 'video'
export interface MediaSummary { mime: string; size_bytes: number }
export const MEDIA_LIMITS: Record<MediaKind, number> = { image: 8 * 1024 * 1024, video: 50 * 1024 * 1024 }
