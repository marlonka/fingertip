import { create } from 'zustand';

export interface VoiceState {
  listening: boolean;
  speaking: boolean;
  transcript: string;
  lastSpokenText: string;
  activeWord: string;
  connectedAsr: boolean;
  connectedTts: boolean;
  muted: boolean;
  interactionId: string | null;
  setListening(v: boolean): void;
  setSpeaking(v: boolean): void;
  setTranscript(t: string): void;
  setLastSpokenText(t: string): void;
  setActiveWord(w: string): void;
  setConnectionState(asr: boolean, tts: boolean): void;
  setMuted(v: boolean): void;
  setInteractionId(id: string | null): void;
}

export const useVoiceStore = create<VoiceState>((set, get) => ({
  listening: false,
  speaking: false,
  transcript: '',
  lastSpokenText: '',
  activeWord: '',
  connectedAsr: false,
  connectedTts: false,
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

  setTranscript(t: string) {
    if (get().transcript !== t) {
      set({ transcript: t });
    }
  },

  setLastSpokenText(t: string) {
    if (get().lastSpokenText !== t) {
      set({ lastSpokenText: t });
    }
  },

  setActiveWord(w: string) {
    if (get().activeWord !== w) {
      set({ activeWord: w });
    }
  },

  setConnectionState(asr: boolean, tts: boolean) {
    const state = get();
    if (state.connectedAsr !== asr || state.connectedTts !== tts) {
      set({ connectedAsr: asr, connectedTts: tts });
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
