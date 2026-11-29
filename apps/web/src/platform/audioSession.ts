/**
 * Safari-only Audio Session API bridge (`navigator.audioSession`; absent in Chromium and Android WebView).
 *
 * WebKit rejects `getUserMedia({ audio })` with `InvalidStateError` — without ever showing the
 * microphone permission prompt — while the session type is anything other than 'auto' or
 * 'play-and-record'. The 'playback' type (loudspeaker routing that ignores the ringer switch) may
 * therefore only be applied while no microphone capture is held.
 */
type AudioSessionType = 'auto' | 'playback' | 'play-and-record';

interface AudioSessionNavigator {
  audioSession?: { type: string };
}

let captureHolds = 0;

function setAudioSessionType(type: AudioSessionType): void {
  if (typeof navigator === 'undefined') {
    return;
  }
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (!session || session.type === type) {
    return;
  }
  try {
    session.type = type;
  } catch {
    // Ignore unsupported audioSession transitions.
  }
}

/** Requests loudspeaker 'playback' routing; ignored while a microphone capture hold is active. */
export function requestPlaybackAudioSession(): void {
  if (captureHolds > 0) {
    return;
  }
  setAudioSessionType('playback');
}

/**
 * Switches to 'play-and-record' so microphone capture is permitted and keeps touch-driven
 * playback requests from reverting it. Call the returned function once capture has stopped.
 */
export function acquireCaptureAudioSession(): () => void {
  captureHolds += 1;
  setAudioSessionType('play-and-record');
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    captureHolds = Math.max(0, captureHolds - 1);
  };
}
