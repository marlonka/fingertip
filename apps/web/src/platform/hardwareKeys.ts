export type HardwareAction =
  | 'capture'
  | 'hold_to_ask'
  | 'depth_prev'
  | 'depth_next'
  | 'toggle_region_list'
  | 'toggle_curtain'
  | 'speak_overview'
  | 'toggle_tour'
  | 'around_me'
  | 'silence_speech'
  | 'show_shortcuts';

export type HardwareActionHandler = (action: HardwareAction) => void;

const BARE_CONTROL_MAX_HOLD_MS = 500;

const subscribers = new Set<HardwareActionHandler>();
let listenersAttached = false;
let bareControlArmed = false;
let bareControlDownAtMs = 0;

function dispatchAction(action: HardwareAction): void {
  for (const handler of [...subscribers]) {
    handler(action);
  }
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }

  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return true;
  }

  if (target instanceof HTMLElement && target.isContentEditable) {
    return true;
  }

  return (
    target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !==
    null
  );
}

function hasOpenDialog(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return document.querySelector('dialog[open]') !== null;
}

function isInteractionBlocked(target: EventTarget | null): boolean {
  if (hasOpenDialog()) {
    return true;
  }
  return (
    isEditableTarget(target) ||
    (typeof document !== 'undefined' && isEditableTarget(document.activeElement))
  );
}

function resolveKeyboardAction(event: KeyboardEvent): HardwareAction | null {
  if (event.defaultPrevented || event.isComposing || event.repeat) {
    return null;
  }

  // Question mark opens the touch & keyboard guide outside inputs and dialogs.
  if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key === '?') {
    return 'show_shortcuts';
  }

  // Brackets step tactile depth without interfering with Cmd+[ / Ctrl+[ browser navigation.
  if (!event.metaKey && !(event.ctrlKey && !event.altKey)) {
    if (event.key === '[') {
      return 'depth_prev';
    }
    if (event.key === ']') {
      return 'depth_next';
    }
  }

  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    const key = event.key.toLowerCase();
    if (key === 'l' || event.code === 'KeyL') {
      return 'toggle_region_list';
    }
    if (key === 's' || event.code === 'KeyS') {
      return 'toggle_curtain';
    }
    if (key === 'h' || event.code === 'KeyH') {
      return 'hold_to_ask';
    }
    if (key === 'c' || event.code === 'KeyC') {
      return 'capture';
    }
    if (key === 'o' || event.code === 'KeyO') {
      return 'speak_overview';
    }
    if (key === 't' || event.code === 'KeyT') {
      return 'toggle_tour';
    }
    if (key === 'w' || event.code === 'KeyW') {
      return 'around_me';
    }
  }

  return null;
}

function onVolumeUp(): void {
  if (hasOpenDialog()) {
    return;
  }
  dispatchAction('capture');
}

function onVolumeDown(): void {
  if (hasOpenDialog()) {
    return;
  }
  dispatchAction('hold_to_ask');
}

function disarmBareControl(): void {
  bareControlArmed = false;
  bareControlDownAtMs = 0;
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Control') {
    if (
      event.repeat ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      event.isComposing ||
      isInteractionBlocked(event.target)
    ) {
      disarmBareControl();
      return;
    }
    bareControlArmed = true;
    bareControlDownAtMs = performance.now();
    return;
  }

  // Any other key pressed while Control is held disarms bare-Control speech silence (e.g. Ctrl+C).
  if (bareControlArmed) {
    disarmBareControl();
  }

  if (isInteractionBlocked(event.target)) {
    return;
  }

  const action = resolveKeyboardAction(event);
  if (!action) {
    return;
  }

  event.preventDefault();
  dispatchAction(action);
}

function onKeyUp(event: KeyboardEvent): void {
  if (event.key !== 'Control') {
    return;
  }
  const shouldSilence = bareControlArmed;
  const holdDurationMs = bareControlDownAtMs > 0 ? performance.now() - bareControlDownAtMs : Number.POSITIVE_INFINITY;
  disarmBareControl();
  if (
    !shouldSilence ||
    holdDurationMs > BARE_CONTROL_MAX_HOLD_MS ||
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    isInteractionBlocked(event.target)
  ) {
    return;
  }
  dispatchAction('silence_speech');
}

function attachWindowListeners(): void {
  if (listenersAttached || typeof window === 'undefined') {
    return;
  }
  window.addEventListener('fingertip:volumeUp', onVolumeUp);
  window.addEventListener('fingertip:volumeDown', onVolumeDown);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('pointerdown', disarmBareControl);
  window.addEventListener('wheel', disarmBareControl, { passive: true });
  window.addEventListener('blur', disarmBareControl);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', disarmBareControl);
  }
  listenersAttached = true;
}

function detachWindowListeners(): void {
  if (!listenersAttached || typeof window === 'undefined') {
    return;
  }
  window.removeEventListener('fingertip:volumeUp', onVolumeUp);
  window.removeEventListener('fingertip:volumeDown', onVolumeDown);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  window.removeEventListener('pointerdown', disarmBareControl);
  window.removeEventListener('wheel', disarmBareControl);
  window.removeEventListener('blur', disarmBareControl);
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', disarmBareControl);
  }
  disarmBareControl();
  listenersAttached = false;
}

/**
 * Bridges native Capacitor/WebView Volume hardware keys (`fingertip:volumeUp` /
 * `fingertip:volumeDown`) and eyes-free keyboard shortcuts (`[`, `]`, `Alt+L`,
 * `Alt+S`, `Alt+H`, `Alt+C`, `Alt+O`, `Alt+T`, `Alt+W`, bare `Control`, `?`)
 * through a single shared listener registry.
 */
export function subscribeHardwareActions(handler: HardwareActionHandler): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  subscribers.add(handler);
  attachWindowListeners();

  return () => {
    subscribers.delete(handler);
    if (subscribers.size === 0) {
      detachWindowListeners();
    }
  };
}
