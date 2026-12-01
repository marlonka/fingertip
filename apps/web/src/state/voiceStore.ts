import { create } from 'zustand';

export type GeminiLiveState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export interface VoiceState {
  listening: boolean;
  speaking: boolean;
  muted: boolean;
  liveState: GeminiLiveState;
  zoomFactor: number;
  setListening(v: boolean): void;
  setSpeaking(v: boolean): void;
  setMuted(v: boolean): void;
  setLiveState(state: GeminiLiveState): void;
  setZoomFactor(factor: number): void;
}

export const useVoiceStore = create<VoiceState>((set, get) => ({
  listening: false,
  speaking: false,
  muted: false,
  liveState: 'idle',
  zoomFactor: 1,
  setListening: (listening) => {
    if (get().listening !== listening) set({ listening });
  },
  setSpeaking: (speaking) => {
    if (get().speaking !== speaking) set({ speaking });
  },
  setMuted: (muted) => {
    if (get().muted !== muted) set({ muted });
  },
  setLiveState: (liveState) => {
    if (get().liveState !== liveState) set({ liveState });
  },
  setZoomFactor: (factor) => {
    const zoomFactor = Number.isFinite(factor) && factor >= 1 ? factor : 1;
    if (get().zoomFactor !== zoomFactor) set({ zoomFactor });
  },
}));
