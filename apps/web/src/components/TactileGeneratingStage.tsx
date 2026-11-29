import type { JSX } from 'react';

export interface TactileGeneratingStageProps {
  readonly subject?: string | null;
  readonly stageLabel?: string | null;
}

const BOUNCY_DOTS = [
  { id: 'dot-0', tone: 'grey' as const, delayClass: 'f13-dot-delay-0' },
  { id: 'dot-1', tone: 'yellow' as const, delayClass: 'f13-dot-delay-1' },
  { id: 'dot-2', tone: 'grey' as const, delayClass: 'f13-dot-delay-2' },
  { id: 'dot-3', tone: 'yellow' as const, delayClass: 'f13-dot-delay-3' },
  { id: 'dot-4', tone: 'grey' as const, delayClass: 'f13-dot-delay-4' },
] as const;

function formatSubjectHeading(raw: string | null | undefined): string {
  const clean = (raw ?? '')
    .replace(/!+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length === 0) {
    return 'Drafting illustration';
  }
  const truncated = clean.length > 48 ? `${clean.slice(0, 47).trimEnd()}…` : clean;
  return `Drafting ${truncated}`;
}

/**
 * Full-canvas F13 Signature loading stage shown while F13 Espresso generates a new
 * tactile illustration. Cleanly hides the previous plate beneath pure #FFFFFF paper
 * with smooth, GPU-accelerated grey and Signal Yellow bouncy points.
 */
export function TactileGeneratingStage({
  subject,
  stageLabel,
}: TactileGeneratingStageProps): JSX.Element {
  const heading = formatSubjectHeading(subject);
  const detail = stageLabel?.trim() || 'Shaping raised outlines';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-ft-modal-overlay="true"
      data-ft-generating-stage="true"
      className="f13-generating-stage absolute inset-0 z-20 flex h-full w-full flex-col items-center justify-center bg-[var(--ft-bg)] px-6 text-center select-none"
    >
      {/* Matching F13 corner fiducial marks so the paper sheet stays continuous */}
      <span aria-hidden="true" className="pointer-events-none absolute left-[6px] top-[6px] size-[6px] rounded-full bg-[var(--ft-fg)]" />
      <span aria-hidden="true" className="pointer-events-none absolute right-[6px] top-[6px] size-[6px] rounded-full bg-[var(--ft-fg)]" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-[6px] left-[6px] size-[6px] rounded-full bg-[var(--ft-fg)]" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-[6px] right-[6px] size-[6px] rounded-full bg-[var(--ft-fg)]" />

      <div className="flex flex-col items-center gap-7">
        {/* Smooth bouncy grey & Signal Yellow points */}
        <div
          aria-hidden="true"
          data-ft-generating-dots="true"
          className="flex h-[44px] items-center justify-center gap-[14px]"
        >
          {BOUNCY_DOTS.map((dot) => (
            <span
              key={dot.id}
              className={`f13-bouncy-dot ${
                dot.tone === 'yellow' ? 'f13-bouncy-dot--yellow' : 'f13-bouncy-dot--grey'
              } ${dot.delayClass}`}
            />
          ))}
        </div>

        <div className="flex max-w-[300px] flex-col items-center gap-1.5">
          <p className="m-0 text-[0.9375rem] font-medium leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)]">
            {heading}
          </p>
          <p className="m-0 text-[0.8125rem] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-ink-secondary)]">
            {detail}
          </p>
        </div>
      </div>
    </div>
  );
}

export default TactileGeneratingStage;
