export type HardwareAction =
  | 'capture'
  | 'hold_to_ask'
  | 'depth_prev'
  | 'depth_next'
  | 'speak_overview'
  | 'toggle_tour'
  | 'around_me'
  | 'silence_speech'
  | 'show_shortcuts';

export type HardwareActionHandler = (action: HardwareAction) => void;

const BARE_CONTROL_MAX_HOLD_MS = 500;
const ALT_KEY_MAP: Record<string, HardwareAction> = {
  h: 'hold_to_ask', KeyH: 'hold_to_ask',
  c: 'capture', KeyC: 'capture',
  o: 'speak_overview', KeyO: 'speak_overview',
  t: 'toggle_tour', KeyT: 'toggle_tour',
  w: 'around_me', KeyW: 'around_me',
};

const subscribers = new Set<HardwareActionHandler>();
let attached = false;
let bareControlArmed = false;
let bareControlDownAtMs = 0;

const dispatch = (action: HardwareAction): void => {
  for (const handler of [...subscribers]) handler(action);
};

export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
}

const hasOpenDialog = (): boolean =>
  typeof document !== 'undefined' && document.querySelector('dialog[open]') !== null;

const isBlocked = (target: EventTarget | null): boolean =>
  hasOpenDialog() ||
  isEditableTarget(target) ||
  (typeof document !== 'undefined' && isEditableTarget(document.activeElement));

function resolveKeyAction(e: KeyboardEvent): HardwareAction | null {
  if (e.defaultPrevented || e.isComposing || e.repeat) return null;
  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '?') return 'show_shortcuts';
  if (!e.metaKey && !(e.ctrlKey && !e.altKey)) {
    if (e.key === '[') return 'depth_prev';
    if (e.key === ']') return 'depth_next';
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    return ALT_KEY_MAP[e.key.toLowerCase()] ?? ALT_KEY_MAP[e.code] ?? null;
  }
  return null;
}

const disarmControl = (): void => {
  bareControlArmed = false;
  bareControlDownAtMs = 0;
};

const onVolumeUp = (): void => {
  if (!hasOpenDialog()) dispatch('capture');
};
const onVolumeDown = (): void => {
  if (!hasOpenDialog()) dispatch('hold_to_ask');
};

function onKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Control') {
    if (e.repeat || e.altKey || e.metaKey || e.shiftKey || e.isComposing || isBlocked(e.target)) {
      disarmControl();
      return;
    }
    bareControlArmed = true;
    bareControlDownAtMs = performance.now();
    return;
  }
  if (bareControlArmed) disarmControl();
  if (isBlocked(e.target)) return;
  const action = resolveKeyAction(e);
  if (!action) return;
  e.preventDefault();
  dispatch(action);
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.key !== 'Control') return;
  const armed = bareControlArmed;
  const heldMs = bareControlDownAtMs > 0 ? performance.now() - bareControlDownAtMs : Number.POSITIVE_INFINITY;
  disarmControl();
  if (
    !armed || heldMs > BARE_CONTROL_MAX_HOLD_MS ||
    e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.shiftKey || isBlocked(e.target)
  ) {
    return;
  }
  dispatch('silence_speech');
}

const WIN_LISTENERS: ReadonlyArray<readonly [string, EventListener, AddEventListenerOptions?]> = [
  ['fingertip:volumeUp', onVolumeUp as EventListener],
  ['fingertip:volumeDown', onVolumeDown as EventListener],
  ['keydown', onKeyDown as EventListener],
  ['keyup', onKeyUp as EventListener],
  ['pointerdown', disarmControl],
  ['wheel', disarmControl, { passive: true }],
  ['blur', disarmControl],
];

export function subscribeHardwareActions(handler: HardwareActionHandler): () => void {
  if (typeof window === 'undefined') return () => {};
  subscribers.add(handler);
  if (!attached) {
    for (const [ev, fn, opts] of WIN_LISTENERS) window.addEventListener(ev, fn, opts);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', disarmControl);
    attached = true;
  }
  return () => {
    subscribers.delete(handler);
    if (subscribers.size === 0 && attached) {
      for (const [ev, fn] of WIN_LISTENERS) window.removeEventListener(ev, fn);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', disarmControl);
      disarmControl();
      attached = false;
    }
  };
}
