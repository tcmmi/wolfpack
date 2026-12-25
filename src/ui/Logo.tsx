import { BOX, MARK, NAME, NAME_WIDTH } from '../../shared/logo'

// The Wolfpack mark, a wolf's head with a W cut through it, drawn in the current text colour.
export function Logo({ size = 18, className = "" }: { size?: number; className?: string }) {
  return (
    <svg className={`logo ${className}`} width={size} height={size} viewBox={BOX.join(' ')} aria-label="Wolfpack" role="img">
      <path d={MARK} fill="currentColor" fillRule="evenodd" />
    </svg>
  )
}

// The name as it is drawn beside the mark.
export function Name({ height = 14 }: { height?: number }) {
  return (
    <svg className="wordmark" width={height * NAME_WIDTH / 72} height={height} viewBox={`0 0 ${NAME_WIDTH} 72`} aria-hidden="true">
      <path d={NAME} fill="currentColor" fillRule="evenodd" />
    </svg>
  )
}
