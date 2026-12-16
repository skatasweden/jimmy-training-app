import type { SVGProps } from 'react'

/** The session's own small icon set: 24 grid, stroke 2, `currentColor`, decorative (the button carries the label). */
function Icon({ children, size = 24, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      {children}
    </svg>
  )
}
type P = { size?: number; className?: string }

export const CheckIcon = (p: P) => <Icon {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Icon>
export const PlusIcon = (p: P) => <Icon {...p}><path d="M12 5v14M5 12h14" /></Icon>
export const MinusIcon = (p: P) => <Icon {...p}><path d="M5 12h14" /></Icon>
export const CloseIcon = (p: P) => <Icon {...p}><path d="M6 6l12 12M18 6L6 18" /></Icon>
export const ChevronDownIcon = (p: P) => <Icon {...p}><path d="M6 9.5l6 6 6-6" /></Icon>
export const ChevronLeftIcon = (p: P) => <Icon {...p}><path d="M14.5 6l-6 6 6 6" /></Icon>
export const ChevronRightIcon = (p: P) => <Icon {...p}><path d="M9.5 6l6 6-6 6" /></Icon>
export const MoreIcon = (p: P) => <Icon {...p}><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" /></Icon>
export const PlayIcon = (p: P) => <Icon {...p}><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></Icon>
export const PauseIcon = (p: P) => <Icon {...p}><path d="M8.5 5.5v13M15.5 5.5v13" strokeWidth={3} /></Icon>
export const NextIcon = (p: P) => <Icon {...p}><path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5" /></Icon>
export const ForwardIcon = (p: P) => <Icon {...p}><path d="M6 6l7 6-7 6zM17 6v12" /></Icon>
export const ClockIcon = (p: P) => <Icon {...p}><circle cx="12" cy="13" r="7.5" /><path d="M12 9v4l2.5 2M9.5 2.5h5" /></Icon>
export const SoundOnIcon = (p: P) => <Icon {...p}><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11" /></Icon>
export const SoundOffIcon = (p: P) => <Icon {...p}><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5" /></Icon>
export const VideoIcon = (p: P) => <Icon {...p}><rect x="3" y="6" width="13" height="12" rx="3" /><path d="M16 10.5l5-3v9l-5-3" /></Icon>
export const CameraIcon = (p: P) => <Icon {...p}><path d="M4 8.5h3l1.5-2.5h7L17 8.5h3v10H4z" /><circle cx="12" cy="13" r="3.5" /></Icon>
export const ImageIcon = (p: P) => <Icon {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle cx="9" cy="9.5" r="1.6" /><path d="M20.5 15.5l-4.5-4.5-8.5 8.5" /></Icon>
