export type CapacitorPlatform = 'android' | 'ios' | 'web';

interface CapacitorGlobal {
  readonly isNativePlatform?: () => boolean;
  readonly getPlatform?: () => string;
}

export function isNativeCapacitor(): boolean {
  try {
    const cap = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
    return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform();
  } catch {
    return false;
  }
}

export function getCapacitorPlatform(): CapacitorPlatform {
  try {
    const cap = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
    if (typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform()) {
      const platform = typeof cap.getPlatform === 'function' ? cap.getPlatform() : '';
      if (platform === 'android') {
        return 'android';
      }
      if (platform === 'ios') {
        return 'ios';
      }
    }
    return 'web';
  } catch {
    return 'web';
  }
}

/**
 * Only native Android implements `@capacitor/app`'s `App.exitApp()` (`Activity.finish()`).
 * iOS and Web disallow programmatic app/tab termination.
 */
export function canExitNativeApp(): boolean {
  return getCapacitorPlatform() === 'android';
}

export async function exitNativeApp(): Promise<boolean> {
  if (!canExitNativeApp()) {
    return false;
  }
  try {
    const { App: CapApp } = await import('@capacitor/app');
    await CapApp.exitApp();
    return true;
  } catch {
    return false;
  }
}
