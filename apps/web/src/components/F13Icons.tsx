import type { JSX } from 'react';

export interface F13MarkProps {
  width?: number;
  height?: number;
  className?: string;
  label?: string;
}

const FINGERTIP_ESPRESSO_PATHS: readonly string[] = [
  'M320.6 419.6L311.5 449.0C302.5 477.9 273.6 505.9 245.3 515.8C235.7 519.2 220.9 523.7 210.9 520.3C193.8 514.5 192.6 490.0 209.9 485.1L230.7 479.1C269.6 468.0 274.6 431.6 286.2 399.6C311.8 329.1 371.6 270.4 443.7 248.8C577.4 208.8 712.1 294.7 742.6 428.6C749.9 460.8 752.6 494.4 748.3 527.2L743.2 562.7C739.0 592.9 747.5 620.3 777.1 633.5C791.0 639.8 814.2 640.4 813.2 661.1C812.5 678.8 796.7 681.6 782.4 678.3C753.1 671.6 726.0 649.4 712.6 622.7C693.0 583.7 710.0 540.7 711.1 500.0C712.7 441.3 693.6 384.1 652.9 341.0C631.9 318.8 607.2 301.1 578.5 290.3C471.6 250.0 354.0 311.5 320.6 419.6Z',
  'M283.7 778.4L319.8 766.5C411.5 736.3 497.4 657.9 538.1 570.7C558.1 527.8 585.2 453.0 523.0 431.1C495.0 421.2 467.8 441.8 459.6 467.7C453.1 488.1 448.0 507.9 438.1 526.9C414.8 571.9 376.7 612.6 332.7 638.0C315.2 648.1 228.0 690.4 212.8 664.4C207.6 655.5 209.5 639.2 221.2 636.0C235.7 631.9 250.8 629.8 265.2 625.1C327.8 604.8 386.6 556.8 411.4 494.5C420.3 472.1 422.3 447.7 436.2 427.7C467.6 382.6 528.2 379.3 568.7 412.7C606.3 443.6 604.0 496.3 591.7 538.5C555.7 662.1 448.3 763.8 328.4 805.8L296.8 816.1C269.4 824.6 257.9 786.9 283.7 778.4Z',
  'M672.5 525.9L668.1 558.7C666.0 573.8 666.2 589.7 669.1 604.7C677.3 647.9 711.9 689.8 753.1 705.6L777.5 714.9C795.0 721.6 791.2 749.8 772.9 752.5C765.1 753.7 745.3 745.7 738.0 742.7C698.8 726.3 665.1 695.8 646.1 657.5C632.6 630.4 627.7 604.1 627.8 574.2C627.9 550.2 634.8 526.8 636.0 502.9C638.4 452.3 625.3 409.2 583.1 378.5C519.6 332.3 437.5 352.3 400.0 420.4L395.1 431.1L383.9 466.8C364.9 526.5 312.3 573.3 253.3 591.8C241.8 595.5 226.1 599.8 213.9 598.1C193.4 595.2 193.6 564.6 213.8 560.6L234.3 556.5C279.7 547.5 319.6 515.5 339.4 474.0C346.0 460.1 349.7 444.6 354.3 430.1C388.5 323.0 516.2 278.4 607.4 347.2C664.2 389.9 681.8 458.1 672.5 525.9Z',
  'M787.3 503.2L785.3 470.3C783.9 446.5 778.6 422.5 771.1 400.0C738.4 302.3 662.6 228.1 560.2 207.7C474.1 190.6 383.5 220.6 321.7 282.2C297.6 306.3 275.8 335.0 262.6 366.7L250.4 396.1C240.8 418.9 208.2 408.2 214.6 382.5C217.4 371.4 222.7 360.7 227.7 350.5C242.4 321.1 260.1 293.4 282.0 268.8C354.5 187.7 463.8 149.8 570.8 170.9C634.3 183.4 701.7 221.0 743.4 271.1C786.7 323.2 813.6 386.7 821.8 453.8C823.7 469.3 825.9 485.9 824.3 501.6C822.0 525.9 788.7 525.9 787.3 503.2Z',
  'M720.2 202.6L692.8 183.4C677.4 172.5 660.2 163.8 643.0 156.2C576.6 127.2 501.5 121.1 431.2 138.9C401.0 146.6 370.0 157.7 343.7 174.8L310.5 196.2C290.1 209.5 269.1 186.7 283.7 170.3C295.3 157.4 319.8 143.7 335.1 135.4C456.8 69.3 610.7 76.5 723.9 157.5C731.4 162.9 741.0 168.9 746.2 176.9C757.4 194.3 737.5 214.7 720.2 202.6Z',
  'M605.0 839.8L557.0 794.8C539.5 778.4 513.9 785.1 496.7 797.1C459.9 822.6 424.2 850.4 382.1 866.9L356.7 876.8C327.4 888.3 309.8 854.8 342.3 840.6C381.0 823.8 417.4 807.1 451.7 782.3C477.5 763.7 498.0 744.4 531.1 745.5C577.5 747.1 599.9 785.9 633.8 812.3C647.7 823.2 664.8 832.2 679.3 841.3C685.4 845.1 689.1 846.3 692.1 852.1C698.1 863.6 691.0 881.9 676.1 880.4C658.0 878.7 617.9 852.0 605.0 839.8Z',
  'M505.5 466.7C514.0 464.7 525.2 471.6 526.4 480.6C529.7 507.0 516.0 535.0 504.9 558.0C462.1 646.6 376.7 714.4 282.5 740.9C268.9 744.8 240.4 755.8 233.7 734.5C229.9 722.0 236.8 712.1 248.7 708.4L286.4 697.1C372.4 670.3 453.4 600.9 481.0 513.5C485.4 499.6 489.6 470.4 505.5 466.7Z',
  'M508.2 881.2L459.0 913.0C449.9 918.9 438.3 927.2 426.8 926.8C411.0 926.3 403.0 906.5 413.0 894.8C415.8 891.5 422.8 888.0 425.0 886.8L453.3 870.6C484.6 851.4 519.0 818.9 555.9 846.1L573.4 859.2L610.5 889.1C632.0 906.7 612.8 936.4 589.4 921.6C573.1 911.3 559.2 899.0 544.1 886.9C533.6 878.4 521.0 872.9 508.2 881.2Z',
  'M584.1 648.8C605.4 642.7 611.6 670.7 619.0 683.9C638.8 719.2 672.1 751.2 708.4 768.7L740.7 783.6C752.8 789.3 756.6 805.8 746.9 815.5C734.2 828.3 708.8 814.4 696.3 807.6C652.2 783.4 611.7 749.8 586.0 705.8C578.6 693.1 557.9 656.3 584.1 648.8Z',
];

/**
 * Sleek F13-style geometric Fingertip emblem generated via the F13 Espresso API.
 * Strictly monochrome currentColor (adapts across all 5 F13 accessibility themes).
 */
export function FingertipMark({
  width = 20,
  height = 24,
  className = '',
  label,
}: F13MarkProps): JSX.Element {
  return (
    <svg
      width={width}
      height={height}
      viewBox="180 84 664 856"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {FINGERTIP_ESPRESSO_PATHS.map((d, idx) => (
        <path key={idx} d={d} fill="currentColor" fillRule="nonzero" />
      ))}
    </svg>
  );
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
