import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';

export interface UseDialogSyncOptions {
  initialFocusRef?: RefObject<HTMLElement | null>;
  hitTargetRef?: RefObject<HTMLElement | null>;
  restoreFocus?: boolean;
  previousFocusRef?: MutableRefObject<HTMLElement | null>;
}

/**
 * Synchronizes a native `<dialog>` element with React `open` state, providing:
 * - `showModal()` / `close()` lifecycle and optional initial focus
 * - Light-dismiss (`pointerdown`/`pointerup`) outside `hitTargetRef ?? dialogRef`
 *   (always active when `hitTargetRef` is provided for full-bleed drawer sheets,
 *   and active as a Safari fallback when `HTMLDialogElement.prototype.closedBy` is unsupported)
 * - Ref-stabilized `'close'` listener so inline `onClose` callbacks never churn listeners
 * - Optional capture & restoration of previous focus without stealing focus from a chained dialog
 */
export function useDialogSync(
  dialogRef: RefObject<HTMLDialogElement | null>,
  open: boolean,
  onClose: () => void,
  options?: UseDialogSyncOptions
): void {
  const initialFocusRef = options?.initialFocusRef;
  const hitTargetRef = options?.hitTargetRef;
  const previousFocusRef = options?.previousFocusRef;
  const shouldRestoreFocus = options?.restoreFocus ?? previousFocusRef !== undefined;

  const onCloseRef = useRef(onClose);
  const openRef = useRef(open);
  const shouldRestoreFocusRef = useRef(shouldRestoreFocus);
  const internalPreviousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    shouldRestoreFocusRef.current = shouldRestoreFocus;
  }, [shouldRestoreFocus]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.open) {
        if (shouldRestoreFocus && typeof document !== 'undefined') {
          const activeEl =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          if (previousFocusRef) {
            if (!previousFocusRef.current) {
              previousFocusRef.current = activeEl;
            }
          } else {
            internalPreviousFocusRef.current = activeEl;
          }
        }
        dialog.showModal();
        initialFocusRef?.current?.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [dialogRef, open, initialFocusRef, shouldRestoreFocus, previousFocusRef]);

  // Light-dismiss outside `hitTargetRef` (all browsers) or outside `<dialog>` when Safari lacks `closedBy`
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') {
      return;
    }
    const hasCustomHitTarget = hitTargetRef !== undefined;
    if (!hasCustomHitTarget && 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const isOutside = (event: PointerEvent): boolean => {
      const target = hitTargetRef?.current ?? dialog;
      const rect = target.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      if (!dialog.open || event.button !== 0) {
        pressedOutside = false;
        return;
      }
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
  }, [dialogRef, hitTargetRef]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const handleClose = () => {
      dialog.returnValue = '';
      if (openRef.current) {
        onCloseRef.current();
      }
      if (shouldRestoreFocusRef.current) {
        const hasAnotherOpenDialog =
          typeof document !== 'undefined' && document.querySelector('dialog[open]') !== null;
        if (hasAnotherOpenDialog) {
          if (!previousFocusRef) {
            internalPreviousFocusRef.current = null;
          }
          return;
        }
        const targetPrevRef = previousFocusRef ?? internalPreviousFocusRef;
        const prev = targetPrevRef.current;
        targetPrevRef.current = null;
        if (prev && prev.isConnected) {
          prev.focus();
        }
      }
    };

    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, [dialogRef, previousFocusRef]);
}
