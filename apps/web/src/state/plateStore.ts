import { create } from 'zustand';
import {
  TACTILE_CONSTANTS,
  type HapticTelemetryKind,
  type TactilePlate,
} from '@fingertip/shared';
import { DEFAULT_HUMAN_HEART_PLATE } from './defaultHeartPlate';

export interface WonderTracePoint {
  tMs: number;
  xNorm: number;
  yNorm: number;
  regionId?: string;
  hapticKind: HapticTelemetryKind;
}

export interface PlateState {
  currentPlate: TactilePlate | null;
  activeRegionId: string | null;
  highlightedRegionIds: string[];
  isolatedRegionId: string | null;
  activeBpm: number;
  traceLog: WonderTracePoint[];
  audioUnlocked: boolean;
  setPlate(p: TactilePlate | null): void;
  setActiveRegion(id: string | null): void;
  setHighlightedRegions(ids: string[]): void;
  setIsolatedRegion(id: string | null): void;
  setActiveBpm(bpm: number): void;
  setAudioUnlocked(v: boolean): void;
  getFallbackPlate(): TactilePlate;
}

const FALLBACK_HUMAN_HEART: TactilePlate = DEFAULT_HUMAN_HEART_PLATE;

function clonePlate(plate: TactilePlate): TactilePlate {
  if (typeof structuredClone === 'function') {
    return structuredClone(plate);
  }
  return JSON.parse(JSON.stringify(plate)) as TactilePlate;
}

export const usePlateStore = create<PlateState>((set, get) => ({
  currentPlate: clonePlate(FALLBACK_HUMAN_HEART),
  activeRegionId: null,
  highlightedRegionIds: [],
  isolatedRegionId: null,
  activeBpm: TACTILE_CONSTANTS.RESTING_BPM,
  traceLog: [],
  audioUnlocked: false,

  setPlate(p: TactilePlate | null) {
    set({
      currentPlate: p,
      activeRegionId: null,
      highlightedRegionIds: [],
      isolatedRegionId: null,
      activeBpm: p?.livingAid.baseBpm ?? TACTILE_CONSTANTS.RESTING_BPM,
      traceLog: [],
    });
  },

  setActiveRegion(id: string | null) {
    if (get().activeRegionId !== id) {
      set({ activeRegionId: id });
    }
  },

  setHighlightedRegions(ids: string[]) {
    set({ highlightedRegionIds: ids });
  },

  setIsolatedRegion(id: string | null) {
    if (get().isolatedRegionId !== id) {
      set({ isolatedRegionId: id });
    }
  },

  setActiveBpm(bpm: number) {
    const safe = Number.isFinite(bpm) ? Math.round(Math.min(220, Math.max(40, bpm))) : TACTILE_CONSTANTS.RESTING_BPM;
    if (get().activeBpm !== safe) {
      set({ activeBpm: safe });
    }
  },

  setAudioUnlocked(v: boolean) {
    if (get().audioUnlocked !== v) {
      set({ audioUnlocked: v });
    }
  },

  getFallbackPlate(): TactilePlate {
    return clonePlate(FALLBACK_HUMAN_HEART);
  },
}));
