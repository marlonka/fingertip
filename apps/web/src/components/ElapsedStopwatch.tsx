import { useEffect, useRef, type JSX } from 'react';

export interface ElapsedStopwatchProps {
  active: boolean;
  runId?: number;
  decimals?: number;
  suffix?: string;
  className?: string;
}

/**
 * Lightweight tabular-numeral elapsed stopwatch for long-running AI/export tasks.
 * Updates text imperatively via ref to avoid 10 Hz React re-renders and stays
 * `aria-hidden="true"` so screen readers do not chatter continuously.
 */
export function ElapsedStopwatch({
  active,
  runId = 0,
  decimals = 2,
  suffix = ' s',
  className = 'f13-tnum',
}: ElapsedStopwatchProps): JSX.Element {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = spanRef.current;
    if (!active) {
      if (el) {
        el.textContent = `${(0).toFixed(decimals)}${suffix}`;
      }
      return;
    }

    const start = performance.now();
    const update = () => {
      if (spanRef.current) {
        spanRef.current.textContent = `${((performance.now() - start) / 1000).toFixed(decimals)}${suffix}`;
      }
    };

    update();
    const id = window.setInterval(update, 100);
    return () => {
      window.clearInterval(id);
    };
  }, [active, runId, decimals, suffix]);

  return (
    <span ref={spanRef} aria-hidden="true" className={className}>
      {(0).toFixed(decimals)}
      {suffix}
    </span>
  );
}
