import { useId, useMemo, useRef, type JSX, type MutableRefObject } from 'react';
import type { AppLocale } from '@fingertip/shared';
import { useDialogSync } from '../platform/useDialogSync';
import { useA11yStore } from '../state/a11yStore';

export interface GesturesHelpModalProps {
  open: boolean;
  onClose: () => void;
  previousFocusRef?: MutableRefObject<HTMLElement | null>;
}

interface ShortcutRow {
  readonly trigger: string;
  readonly action: string;
}

interface GesturesModalCopy {
  readonly title: string;
  readonly subtitle: string;
  readonly close: string;
  readonly touchHeading: string;
  readonly keyboardHeading: string;
  readonly touchRows: readonly ShortcutRow[];
  readonly keyboardRows: readonly ShortcutRow[];
}

function getGesturesCopy(locale: AppLocale): GesturesModalCopy {
  if (locale === 'de') {
    return {
      title: 'Tast- und Tastaturhilfe',
      subtitle: 'VoiceOver-, TalkBack-, Braillezeilen- und Tastaturbefehle für das Tastblatt.',
      close: 'Schließen',
      touchHeading: 'Berührungsgesten',
      keyboardHeading: 'Tastatur & Braillezeile',
      touchRows: [
        {
          trigger: 'VoiceOver / TalkBack',
          action:
            'Doppeltippe die Tastfläche für einen Überblick und um Bereiche durchzugehen, doppeltippe und halte bis zum Ton zum freien Nachfahren (Pass-Through), und doppeltippe die untere Sprechtaste einmal zum Sprechen und erneut zum Senden.',
        },
        {
          trigger: '1-Finger-Spur',
          action: 'Konturkanten, Materialklang und gesprochene Namen ertasten.',
        },
        {
          trigger: 'Finger ruhen lassen',
          action: 'Ausführliche Erklärung und Uhrzeitrichtung hören.',
        },
        {
          trigger: '2-Finger-Tipp',
          action: 'Sprachausgabe sofort stummschalten.',
        },
        {
          trigger: '2-Finger-Doppeltipp (Magic Tap)',
          action: 'Geführte Raum-Tour starten oder stoppen, sonst Überblick wiederholen.',
        },
        {
          trigger: 'Aufziehen / Zuziehen (1×–8×)',
          action:
            'Stufenlos zoomen, um feine Details wie Augen, Brillen und Linien zu ertasten.',
        },
        {
          trigger: '2-Finger-Verschieben',
          action: 'Im gezoomten Tastblatt stufenlos verschieben.',
        },
        {
          trigger: '3-Finger-Tipp / Zoom-Anzeige',
          action: 'Zoom auf 1× zurücksetzen.',
        },
        {
          trigger: '2-Finger-Wischen horizontal',
          action: 'Isolationsansicht zurücksetzen und zum ganzen Tastblatt zurückkehren.',
        },
        {
          trigger: '3-Finger-Dreifachtipp',
          action: 'OLED Screen Curtain (0-Nit-Bildschirmvorhang) umschalten.',
        },
        {
          trigger: 'Lautstärke hoch / runter (Schalter)',
          action:
            'Kameraauslöser oder Sprachfrage über unterstützte Schalter-Brücke auslösen (Alt+C / Alt+H auf Tastatur).',
        },
      ],
      keyboardRows: [
        {
          trigger: 'Pfeile / Pos1 / Ende',
          action: 'Bereiche in wahrnehmbarer Lesereihenfolge durchschalten.',
        },
        {
          trigger: 'Eingabe / Leertaste',
          action: 'Vollständige Beschreibung des aktiven Bereichs vorlesen.',
        },
        {
          trigger: 'O / Alt+O',
          action: 'Überblick über das Tastblatt und die Bereichszahl vorlesen.',
        },
        {
          trigger: 'T / Alt+T',
          action: 'Geführte Raum-Tour starten oder beenden.',
        },
        {
          trigger: 'W / Alt+W',
          action: 'Um mich: nächste Nachbarn mit Uhrzeitrichtung ansagen.',
        },
        {
          trigger: 'I',
          action: 'Aktiven Bereich isolieren oder zur Gesamtansicht zurück.',
        },
        {
          trigger: 'F',
          action: 'Richtungssonar zum aktiven Bereich umschalten.',
        },
        {
          trigger: 'Strg / Control',
          action: 'Sprachausgabe sofort beenden.',
        },
        {
          trigger: '+ / -',
          action: 'Tastblatt stufenweise vergrößern oder verkleinern (1×–8×).',
        },
        {
          trigger: '0',
          action: 'Zoom auf 1× zurücksetzen.',
        },
        {
          trigger: '[ / ]',
          action: 'Tast-Tiefe zwischen Rahmen, Bereichen und Fluss wechseln.',
        },
        {
          trigger: 'Alt+L',
          action: 'Barrierefreie Bereichsliste umschalten.',
        },
        {
          trigger: 'Alt+S',
          action: 'OLED Screen Curtain umschalten.',
        },
        {
          trigger: '?',
          action: 'Diese Tast- und Tastaturhilfe öffnen.',
        },
      ],
    };
  }

  return {
    title: 'Touch & keyboard guide',
    subtitle: 'VoiceOver, TalkBack, Braille display, and keyboard controls for the tactile plate.',
    close: 'Close',
    touchHeading: 'Touch gestures',
    keyboardHeading: 'Keyboard & Braille display',
    touchRows: [
      {
        trigger: 'VoiceOver / TalkBack',
        action:
          'Double-tap the canvas for an overview and to step through parts, double-tap and hold until the tone for Pass-Through tracing, and double-tap the bottom talk button once to speak and again to send.',
      },
      {
        trigger: '1-finger trace',
        action: 'Feel contour edges, material timbre, and spoken region labels.',
      },
      {
        trigger: 'Hold finger',
        action: 'Hear full region description and spatial bearing.',
      },
      {
        trigger: '2-finger tap',
        action: 'Silence speech immediately.',
      },
      {
        trigger: '2-finger double-tap (Magic Tap)',
        action: 'Start or stop Guided Spatial Tour, or repeat overview.',
      },
      {
        trigger: 'Pinch to zoom (1×–8×)',
        action: 'Zoom smoothly to feel fine contours such as eyes, glasses, and small details.',
      },
      {
        trigger: 'Two-finger pan',
        action: 'Pan smoothly across the zoomed tactile plate.',
      },
      {
        trigger: '3-finger tap / Zoom badge',
        action: 'Reset zoom to 1×.',
      },
      {
        trigger: '2-finger horizontal scrub',
        action: 'Reset isolation view and return to the full plate.',
      },
      {
        trigger: '3-finger triple-tap',
        action: 'Toggle OLED Screen Curtain for 0-nit private touch.',
      },
      {
        trigger: 'Volume Up / Down (switch)',
        action:
          'Trigger camera shutter or hold-to-ask via supported switch bridge (Alt+C / Alt+H on keyboard).',
      },
    ],
    keyboardRows: [
      {
        trigger: 'Arrows / Home / End',
        action: 'Step regions in perceptual reading order.',
      },
      {
        trigger: 'Enter / Space',
        action: 'Describe the active region in full.',
      },
      {
        trigger: 'O / Alt+O',
        action: 'Speak plate overview and region count.',
      },
      {
        trigger: 'T / Alt+T',
        action: 'Start or stop Guided Spatial Tour.',
      },
      {
        trigger: 'W / Alt+W',
        action: 'Announce Around me clock-face bearings.',
      },
      {
        trigger: 'I',
        action: 'Isolate active region or return to full plate.',
      },
      {
        trigger: 'F',
        action: 'Toggle directional sonar beacon to the active region.',
      },
      {
        trigger: 'Control',
        action: 'Silence speech immediately.',
      },
      {
        trigger: '+ / -',
        action: 'Zoom in or out on the tactile plate (1×–8×).',
      },
      {
        trigger: '0',
        action: 'Reset zoom to 1×.',
      },
      {
        trigger: '[ / ]',
        action: 'Step tactile depth across Frame, Regions, and Flow.',
      },
      {
        trigger: 'Alt+L',
        action: 'Toggle Accessible Region List.',
      },
      {
        trigger: 'Alt+S',
        action: 'Toggle OLED Screen Curtain.',
      },
      {
        trigger: '?',
        action: 'Open this touch and keyboard guide.',
      },
    ],
  };
}

export function GesturesHelpModal({
  open,
  onClose,
  previousFocusRef,
}: GesturesHelpModalProps): JSX.Element {
  const locale = useA11yStore((state) => state.locale);
  const copy = useMemo(() => getGesturesCopy(locale), [locale]);
  const titleId = useId();
  const touchHeadingId = useId();
  const keyboardHeadingId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useDialogSync(dialogRef, open, onClose, {
    initialFocusRef: closeBtnRef,
    restoreFocus: true,
    previousFocusRef,
  });

  const dialogExtraAttrs = { closedby: 'any' } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      lang={locale}
      {...dialogExtraAttrs}
      aria-labelledby={titleId}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(780px,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-0 text-[var(--ft-fg)] shadow-none backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[var(--ft-scrim)]"
    >
      <div className="flex min-w-0 flex-col">
        <div className="flex items-stretch justify-between border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
          <div className="flex min-w-0 flex-1 flex-col justify-center px-4 py-3">
            <h1
              id={titleId}
              className="break-words text-[1rem] font-normal leading-[1.25] tracking-[0.24px] text-[var(--ft-fg)]"
            >
              {copy.title}
            </h1>
            <p className="mt-1 break-words text-[0.8125rem] leading-[1.35] tracking-[0.24px] text-[var(--ft-ink-secondary)]">
              {copy.subtitle}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center border-l-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 text-[0.875rem] font-normal leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
          >
            {copy.close}
          </button>
        </div>

        <div className="grid grid-cols-1 divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)] md:grid-cols-2 md:divide-x-[length:var(--ft-hairline-width)] md:divide-y-0">
          <section aria-labelledby={touchHeadingId} className="min-w-0 p-4">
            <h2
              id={touchHeadingId}
              className="mb-3 text-[length:var(--ft-min-body-size)] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]"
            >
              {copy.touchHeading}
            </h2>
            <dl className="m-0 divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
              {copy.touchRows.map((row) => (
                <div key={row.trigger} className="grid grid-cols-1 gap-1 px-3 py-2.5">
                  <dt className="break-words text-[0.8125rem] font-medium leading-[1.35] tracking-[0.24px] text-[var(--ft-fg)]">
                    {row.trigger}
                  </dt>
                  <dd className="m-0 break-words text-[0.8125rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                    {row.action}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section aria-labelledby={keyboardHeadingId} className="min-w-0 p-4">
            <h2
              id={keyboardHeadingId}
              className="mb-3 text-[length:var(--ft-min-body-size)] font-medium leading-[1.3] tracking-[0.24px] text-[var(--ft-fg)]"
            >
              {copy.keyboardHeading}
            </h2>
            <dl className="m-0 divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
              {copy.keyboardRows.map((row) => (
                <div
                  key={row.trigger}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2"
                >
                  <dt className="shrink-0">
                    <kbd className="f13-tnum inline-block border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] px-1.5 py-0.5 font-sans text-[0.75rem] font-medium leading-[1.3] text-[var(--ft-fg)]">
                      {row.trigger}
                    </kbd>
                  </dt>
                  <dd className="m-0 min-w-[min(100%,11rem)] flex-1 break-words text-[0.8125rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                    {row.action}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </dialog>
  );
}

export default GesturesHelpModal;
