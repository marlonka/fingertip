export type HardwareAction =
  | 'capture'
  | 'hold_to_ask'
  | 'depth_prev'
  | 'depth_next'
  | 'toggle_region_list'
  | 'toggle_curtain';

export type HardwareActionHandler = (action: HardwareAction) => void;

const subscribers = new Set<HardwareActionHandler>();
let listenersAttached = false;

function dispatchAction(action: HardwareAction): void {
  for (const handler of [...subscribers]) {
    handler(action);
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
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

function resolveKeyboardAction(event: KeyboardEvent): HardwareAction | null {
  if (event.defaultPrevented || event.isComposing || event.repeat) {
    return null;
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

function onKeyDown(event: KeyboardEvent): void {
  if (hasOpenDialog()) {
    return;
  }
  if (
    isEditableTarget(event.target) ||
    (typeof document !== 'undefined' && isEditableTarget(document.activeElement))
  ) {
    return;
  }

  const action = resolveKeyboardAction(event);
  if (!action) {
    return;
  }

  event.preventDefault();
  dispatchAction(action);
}

function attachWindowListeners(): void {
  if (listenersAttached || typeof window === 'undefined') {
    return;
  }
  window.addEventListener('fingertip:volumeUp', onVolumeUp);
  window.addEventListener('fingertip:volumeDown', onVolumeDown);
  window.addEventListener('keydown', onKeyDown);
  listenersAttached = true;
}

function detachWindowListeners(): void {
  if (!listenersAttached || typeof window === 'undefined') {
    return;
  }
  window.removeEventListener('fingertip:volumeUp', onVolumeUp);
  window.removeEventListener('fingertip:volumeDown', onVolumeDown);
  window.removeEventListener('keydown', onKeyDown);
  listenersAttached = false;
}

/**
 * Bridges native Capacitor/WebView Volume hardware keys (`fingertip:volumeUp` /
 * `fingertip:volumeDown`) and eyes-free keyboard shortcuts (`[`, `]`, `Alt+L`,
 * `Alt+S`, `Alt+H`, `Alt+C`) through a single shared listener registry.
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
