import { create } from 'zustand';
import { TACTILE_CONSTANTS, type TactilePlate } from '@fingertip/shared';
import { DEFAULT_HUMAN_HEART_PLATE } from './defaultHeartPlate';

export interface PlateState {
  currentPlate: TactilePlate | null;
  activeRegionId: string | null;
  highlightedRegionIds: string[];
  isolatedRegionId: string | null;
  activeBpm: number;
  audioUnlocked: boolean;
  setPlate(p: TactilePlate | null): void;
  setActiveRegion(id: string | null): void;
  setHighlightedRegions(ids: string[]): void;
  setIsolatedRegion(id: string | null): void;
  setActiveBpm(bpm: number): void;
  setAudioUnlocked(v: boolean): void;
  getFallbackPlate(): TactilePlate;
}

const clonePlate = (plate: TactilePlate): TactilePlate =>
  typeof structuredClone === 'function'
    ? structuredClone(plate)
    : (JSON.parse(JSON.stringify(plate)) as TactilePlate);

export const usePlateStore = create<PlateState>((set, get) => ({
  currentPlate: clonePlate(DEFAULT_HUMAN_HEART_PLATE),
  activeRegionId: null,
  highlightedRegionIds: [],
  isolatedRegionId: null,
  activeBpm: TACTILE_CONSTANTS.RESTING_BPM,
  audioUnlocked: false,

  setPlate(currentPlate) {
    set({
      currentPlate,
      activeRegionId: null,
      highlightedRegionIds: [],
      isolatedRegionId: null,
      activeBpm: currentPlate?.livingAid.baseBpm ?? TACTILE_CONSTANTS.RESTING_BPM,
    });
  },
  setActiveRegion: (activeRegionId) => {
    if (get().activeRegionId !== activeRegionId) set({ activeRegionId });
  },
  setHighlightedRegions: (highlightedRegionIds) => set({ highlightedRegionIds }),
  setIsolatedRegion: (isolatedRegionId) => {
    if (get().isolatedRegionId !== isolatedRegionId) set({ isolatedRegionId });
  },
  setActiveBpm: (bpm) => {
    const activeBpm = Number.isFinite(bpm)
      ? Math.round(Math.min(220, Math.max(40, bpm)))
      : TACTILE_CONSTANTS.RESTING_BPM;
    if (get().activeBpm !== activeBpm) set({ activeBpm });
  },
  setAudioUnlocked: (audioUnlocked) => {
    if (get().audioUnlocked !== audioUnlocked) set({ audioUnlocked });
  },
  getFallbackPlate: () => clonePlate(DEFAULT_HUMAN_HEART_PLATE),
}));
