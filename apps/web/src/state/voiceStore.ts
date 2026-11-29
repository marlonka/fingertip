import { create } from 'zustand';

export interface VoiceState {
  listening: boolean;
  speaking: boolean;
  muted: boolean;
  interactionId: string | null;
  setListening(v: boolean): void;
  setSpeaking(v: boolean): void;
  setMuted(v: boolean): void;
  setInteractionId(id: string | null): void;
}

export const useVoiceStore = create<VoiceState>((set, get) => ({
  listening: false,
  speaking: false,
  muted: false,
  interactionId: null,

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
}));
