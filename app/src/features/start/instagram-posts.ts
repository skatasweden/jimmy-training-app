/**
 * The Instagram posts shown on the public start page — the newest nine on @finsksisu.se in
 * profile-grid order (read off the profile 2026-08-17). Instagram has no official "whole profile
 * feed" embed any more, so the list is curated by hand.
 *
 * The grid shows OUR copy of each post's thumbnail (app/public/foton/instagram/<code>.jpg, saved
 * from the profile — Jimmy's own posts) in the site's design; a click opens the official
 * Instagram embed in a player on top of the page, where reels play. Nothing on the page links
 * away to instagram.com except the explicit "follow" link.
 *
 * To refresh: open https://www.instagram.com/finsksisu.se/, copy the shortcodes of the posts you
 * want (the part after /p/ or /reel/ in the URL), save each post's thumbnail as
 * app/public/foton/instagram/<code>.jpg, and replace the entries below. Order = display order.
 * `alt` is a short Swedish description used for the tile image and the player title.
 */
export type InstagramPost = { kind: 'p' | 'reel'; code: string; alt: string }

export const INSTAGRAM_HANDLE = 'finsksisu.se'

export const INSTAGRAM_POSTS: readonly InstagramPost[] = [
  { kind: 'p', code: 'Dbayyxhslhl', alt: 'Jimmy och en simmare vid bassängkanten' },
  { kind: 'p', code: 'DUQrLihjHcd', alt: 'Tyngdlyftare i botten av ett ryck under tävling' },
  { kind: 'reel', code: 'DS2mO6FjNM7', alt: 'Knäböj i gymmet' },
  { kind: 'p', code: 'DSz6dApjSrB', alt: 'Jimmy coachar teknik i gymmet' },
  { kind: 'p', code: 'DQFAlUEDA0y', alt: 'Tränarteamet framför skärmen på en utbildning' },
  { kind: 'reel', code: 'DPyZv9AjNNJ', alt: 'Enbensövning för höft och bål' },
  { kind: 'reel', code: 'DPTPtkpjI31', alt: 'Rörlighetsövning i gymmet' },
  { kind: 'reel', code: 'DPHWy8LDOkr', alt: 'Styrkeövning med skivstång' },
  { kind: 'reel', code: 'DPB1Ny9jDFD', alt: 'Teknikträning i gymmet' },
]

export const instagramPermalink = (post: InstagramPost) =>
  `https://www.instagram.com/${post.kind}/${post.code}/`

export const instagramThumb = (post: InstagramPost) => `/foton/instagram/${post.code}.jpg`
