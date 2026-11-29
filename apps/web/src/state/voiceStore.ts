import { create } from 'zustand';

export type GeminiLiveState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export interface VoiceState {
  listening: boolean;
  speaking: boolean;
  muted: boolean;
  interactionId: string | null;
  liveState: GeminiLiveState;
  zoomFactor: number;
  setListening(v: boolean): void;
  setSpeaking(v: boolean): void;
  setMuted(v: boolean): void;
  setInteractionId(id: string | null): void;
  setLiveState(state: GeminiLiveState): void;
  setZoomFactor(factor: number): void;
}

export const useVoiceStore = create<VoiceState>((set, get) => ({
  listening: false,
  speaking: false,
  muted: false,
  interactionId: null,
  liveState: 'idle',
  zoomFactor: 1,

  setListening(v: boolean) {
    if (get().listening !== v) {
      set({ listening: v });
    }
  },

  setSpeaking(v: boolean) {
    if (get().speaking !== v) {
      set({ speaking: v });
    }
  },

  setMuted(v: boolean) {
    if (get().muted !== v) {
      set({ muted: v });
    }
  },

  setInteractionId(id: string | null) {
    if (get().interactionId !== id) {
      set({ interactionId: id });
    }
  },

  setLiveState(state: GeminiLiveState) {
    if (get().liveState !== state) {
      set({ liveState: state });
    }
  },

  setZoomFactor(factor: number) {
    const normalized = Number.isFinite(factor) && factor >= 1 ? factor : 1;
    if (get().zoomFactor !== normalized) {
      set({ zoomFactor: normalized });
    }
  },
}));
