import type { JSX } from 'react';

export interface F13MarkProps {
  width?: number;
  height?: number;
  className?: string;
  label?: string;
}

/**
 * Verbatim F13 dual-bar geometric mark (aspect 15.0645 : 9.25862).
 * Never fill in yellow or wrap in rounded badges.
 */
export function F13Mark({
  width = 22,
  height = 13.52,
  className = '',
  label,
}: F13MarkProps): JSX.Element {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 15.0645 9.25862"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d="M15.0645 0V2.88701H0V0H15.0645Z" fill="currentColor" />
      <path
        d="M5.91308 3.61928C2.64953 3.61928 0 6.15277 0 9.25862H3.02804C3.02804 8.0045 3.9785 6.50629 5.79533 6.50629H15.0645V3.61928H5.91308Z"
        fill="currentColor"
      />
    </svg>
  );
}

export interface F13ChevronProps {
  className?: string;
  rotated?: boolean;
}

/** Verbatim 17x13 F13 dropdown / scroll chevron. */
export function F13ChevronDown({ className = '', rotated = false }: F13ChevronProps): JSX.Element {
  return (
    <svg
      width="17"
      height="13"
      viewBox="0 0 17 13"
      fill="none"
      aria-hidden="true"
      className={`transition-transform duration-150 ${rotated ? 'rotate-180' : ''} ${className}`}
    >
      <path d="M4 4L8.63 9L13 4" stroke="currentColor" />
    </svg>
  );
}

/** Verbatim 9x5 F13 compact version/select chevron. */
export function F13CompactChevron({
  className = '',
  rotated = false,
}: F13ChevronProps): JSX.Element {
  return (
    <svg
      viewBox="0 0 9 5"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
      className={`h-[5px] w-[9px] transition-transform duration-150 ${rotated ? 'rotate-180' : ''} ${className}`}
    >
      <path d="M0.5 0.5l4 3.5 4-3.5" />
    </svg>
  );
}

export interface F13CrosshairProps {
  className?: string;
}

/** Architectural '+' drafting crosshair (plain text glyph per F13 spec). */
export function F13Crosshair({ className = '' }: F13CrosshairProps): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none select-none text-[0.75rem] leading-none text-[var(--ft-muted)] ${className}`}
    >
      +
    </span>
  );
}

export interface F13FiducialDotsProps {
  /**
   * 'outer' = Register A web/app lightbox dots outside the frame.
   * 'inner' = Register B lithographic specimen tray dots inset inside corners.
   */
  variant?: 'outer' | 'inner';
  className?: string;
}

/** 4 circular registration dots (the sole circular ornament in F13). */
export function F13FiducialDots({
  variant = 'outer',
  className = '',
}: F13FiducialDotsProps): JSX.Element {
  if (variant === 'inner') {
    const dotClass =
      'pointer-events-none absolute size-[5px] md:size-[6px] rounded-full bg-[var(--ft-deck-ink)]';
    return (
      <>
        <span aria-hidden="true" className={`${dotClass} left-[5px] top-[5px] ${className}`} />
        <span aria-hidden="true" className={`${dotClass} right-[5px] top-[5px] ${className}`} />
        <span aria-hidden="true" className={`${dotClass} bottom-[5px] left-[5px] ${className}`} />
        <span aria-hidden="true" className={`${dotClass} bottom-[5px] right-[5px] ${className}`} />
      </>
    );
  }

  const dotClass =
    'pointer-events-none absolute size-[6px] md:size-[9px] rounded-full bg-[var(--ft-fg)]';
  return (
    <>
      <span
        aria-hidden="true"
        className={`${dotClass} -left-[9px] -top-[9px] sm:-left-[16px] sm:-top-[16px] md:-left-[20px] md:-top-[16px] ${className}`}
      />
      <span
        aria-hidden="true"
        className={`${dotClass} -right-[9px] -top-[9px] sm:-right-[16px] sm:-top-[16px] md:-right-[20px] md:-top-[16px] ${className}`}
      />
      <span
        aria-hidden="true"
        className={`${dotClass} -bottom-[9px] -left-[9px] sm:-bottom-[15px] sm:-left-[16px] md:-bottom-[15px] md:-left-[20px] ${className}`}
      />
      <span
        aria-hidden="true"
        className={`${dotClass} -bottom-[9px] -right-[9px] sm:-bottom-[15px] sm:-right-[16px] md:-bottom-[15px] md:-right-[20px] ${className}`}
      />
    </>
  );
}
