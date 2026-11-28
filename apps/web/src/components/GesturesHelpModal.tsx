import { useEffect, useId, useMemo, useRef, type JSX } from 'react';
import type { AppLocale } from '@fingertip/shared';
import { useA11yStore } from '../state/a11yStore';

export interface GesturesHelpModalProps {
  open: boolean;
  onClose: () => void;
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
      title: 'Gesten- & Tastaturhilfe',
      subtitle: 'VoiceOver-, TalkBack-, Braillezeilen- und Tastaturbefehle für das Tastblatt.',
      close: 'Schließen',
      touchHeading: 'Berührungsgesten',
      keyboardHeading: 'Tastatur & Braillezeile',
      touchRows: [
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
          trigger: '2-Finger-Wischen horizontal',
          action: 'Isolationszoom zurücksetzen und zum ganzen Tastblatt zurückkehren.',
        },
        {
          trigger: '3-Finger-Dreifachtipp',
          action: 'OLED Screen Curtain (0-Nit-Bildschirmvorhang) umschalten.',
        },
        {
          trigger: 'Lautstärke hoch / runter',
          action: 'Bild aufnehmen oder gedrückt halten für Sprachfrage.',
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
          action: 'Around me: nächste Nachbarn mit Uhrzeitrichtung ansagen.',
        },
        {
          trigger: 'I',
          action: 'Aktiven Bereich auf 500% isolieren oder zurücksetzen.',
        },
        {
          trigger: 'F',
          action: 'Sonoice-Richtungssonar zum aktiven Bereich umschalten.',
        },
        {
          trigger: 'Strg / Control',
          action: 'Sprachausgabe sofort beenden.',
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
          action: 'Diese Gesten- und Tastaturhilfe öffnen.',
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
        trigger: '2-finger horizontal scrub',
        action: 'Reset isolation zoom and return to the full plate.',
      },
      {
        trigger: '3-finger triple-tap',
        action: 'Toggle OLED Screen Curtain for 0-nit private touch.',
      },
      {
        trigger: 'Volume Up / Down',
        action: 'Capture frame or hold to ask a spoken question.',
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
        action: 'Isolate active region at 500% zoom or reset.',
      },
      {
        trigger: 'F',
        action: 'Toggle Sonoice directional sonar beacon.',
      },
      {
        trigger: 'Control',
        action: 'Silence speech immediately.',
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

export function GesturesHelpModal({ open, onClose }: GesturesHelpModalProps): JSX.Element {
  const locale = useA11yStore((state) => state.locale);
  const copy = useMemo(() => getGesturesCopy(locale), [locale]);
  const titleId = useId();
  const touchHeadingId = useId();
  const keyboardHeadingId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.open) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dialog.showModal();
        closeBtnRef.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Safari light-dismiss fallback when HTMLDialogElement.prototype.closedBy is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') {
      return;
    }
    if ('closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const isOutside = (event: PointerEvent): boolean => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, [onClose]);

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
