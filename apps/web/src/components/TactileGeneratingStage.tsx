import type { JSX } from 'react';
import { F13FiducialDots } from './F13Icons';

export interface TactileGeneratingStageProps {
  readonly subject?: string | null;
  readonly stageLabel?: string | null;
}

const BOUNCY_DOTS = [
  { id: 'dot-0', tone: 'grey', delay: 'f13-dot-delay-0' },
  { id: 'dot-1', tone: 'yellow', delay: 'f13-dot-delay-1' },
  { id: 'dot-2', tone: 'grey', delay: 'f13-dot-delay-2' },
  { id: 'dot-3', tone: 'yellow', delay: 'f13-dot-delay-3' },
  { id: 'dot-4', tone: 'grey', delay: 'f13-dot-delay-4' },
] as const;

function formatHeading(raw: string | null | undefined): string {
  const clean = (raw ?? '').replace(/!+/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Drafting illustration';
  return `Drafting ${clean.length > 48 ? `${clean.slice(0, 47).trimEnd()}…` : clean}`;
}

export function TactileGeneratingStage({
  subject,
  stageLabel,
}: TactileGeneratingStageProps): JSX.Element {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-ft-modal-overlay="true"
      data-ft-generating-stage="true"
      className="f13-generating-stage absolute inset-0 z-20 flex h-full w-full flex-col items-center justify-center bg-[var(--ft-bg)] px-6 text-center select-none"
    >
      <F13FiducialDots />

      <div className="flex flex-col items-center gap-7">
        <div
          aria-hidden="true"
          data-ft-generating-dots="true"
          className="flex h-[44px] items-center justify-center gap-[14px]"
        >
          {BOUNCY_DOTS.map((dot) => (
            <span
              key={dot.id}
              className={`f13-bouncy-dot f13-bouncy-dot--${dot.tone} ${dot.delay}`}
            />
          ))}
        </div>

        <div className="flex max-w-[300px] flex-col items-center gap-1.5">
          <p className="m-0 text-[0.9375rem] font-medium leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)]">
            {formatHeading(subject)}
          </p>
          <p className="m-0 text-[0.8125rem] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-ink-secondary)]">
            {stageLabel?.trim() || 'Shaping raised outlines'}
          </p>
        </div>
      </div>
    </div>
  );
}

export default TactileGeneratingStage;
