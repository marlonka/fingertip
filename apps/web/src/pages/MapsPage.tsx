import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
} from 'react';
import type { AppLocale, MapsPrewalkResponse, TransitAlert } from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { ElapsedStopwatch } from '../components/ElapsedStopwatch';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import { formatRegionSpokenText, localizeClockBearing } from '../engine/orientationAids';
import type { TactileSessionController } from '../engine/TactileSessionController';
import { announceToAT } from '../platform/a11yAnnouncer';
import { ApiProblemError, fetchMapsPrewalk, isSafeHttpsUrl } from '../platform/apiClient';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { useVoiceStore } from '../state/voiceStore';
import type { CorePageProps } from './ExplorePage';

const BERLIN_PRESETS = [
  'Brandenburg Gate and Pariser Platz, Berlin',
  'Alexanderplatz and Fernsehturm, Berlin',
  'Berlin Hauptbahnhof',
  'Potsdamer Platz, Berlin',
] as const;

const COPY = {
  en: {
    title: 'Study a route before you go.',
    safetyHeading: 'Safety notice',
    tactileMapHeading: 'Tactile map',
    announceMapping: 'Mapping route',
    safetyBanner:
      'Pre-walk cognitive map. Built to study routes and landmarks before you go — never for live street crossing.',
    destinationLabel: 'Destination',
    destinationPlaceholder: 'Enter a square, station or neighborhood',
    originLabel: 'Starting point (optional)',
    originPlaceholder: 'Optional starting station',
    liveAlertsOpt: 'Include live BVG transit alerts',
    mapCta: 'Map',
    drafting: 'Mapping',
    alertsTitle: 'Live transit & elevator alerts',
    noAlerts: 'No active elevator outages reported along this corridor.',
    landmarksTitle: 'Clock-face landmarks',
    sourcesTitle: 'Google Maps grounding',
    offlineNotice: 'Offline. Loaded pre-seeded Berlin Mitte pre-walk plate.',
    errGeneral: 'Route request failed. Retry or choose a Berlin preset.',
    errJudgeLocked: 'Live pre-walk mapping requires judge unlock. Enter the passcode to continue.',
    errDestRequired: 'Destination required. Enter a square, station or neighborhood.',
    statusOperational: 'Operational',
    statusCaution: 'Caution',
    statusOutage: 'Outage',
    defaultClockBearing: "12 o'clock",
    defaultLandmarkHint: 'Pre-walk landmark',
    bvgSource: 'BVG source',
  },
  de: {
    title: 'Wege vorab ertasten.',
    safetyHeading: 'Sicherheitshinweis',
    tactileMapHeading: 'Tastkarte',
    announceMapping: 'Erstelle Route',
    safetyBanner:
      'Vorab-Tastkarte zum Einprägen von Wegen und Orten — nicht zum Überqueren von Straßen.',
    destinationLabel: 'Zielort',
    destinationPlaceholder: 'Platz, Bahnhof oder Stadtteil eingeben',
    originLabel: 'Startpunkt (optional)',
    originPlaceholder: 'Optionaler Startbahnhof',
    liveAlertsOpt: 'Aktuelle BVG-Aufzugsmeldungen einbeziehen',
    mapCta: 'Erstellen',
    drafting: 'Lädt',
    alertsTitle: 'Aktuelle BVG- & Aufzugsmeldungen',
    noAlerts: 'Keine aktuellen Aufzugsstörungen auf diesem Abschnitt gemeldet.',
    landmarksTitle: 'Orientierungspunkte (Uhrzeit)',
    sourcesTitle: 'Google Maps Quellen',
    offlineNotice: 'Offline. Gespeicherte Vorab-Tastkarte Berlin-Mitte geladen.',
    errGeneral: 'Kartenanfrage fehlgeschlagen. Erneut versuchen oder ein Berliner Ziel wählen.',
    errJudgeLocked: 'Live-Karten erfordern Freigabe. Passcode eingeben zum Fortfahren.',
    errDestRequired: 'Zielort fehlt. Platz, Bahnhof oder Stadtteil eingeben.',
    statusOperational: 'In Betrieb',
    statusCaution: 'Hinweis',
    statusOutage: 'Störung',
    defaultClockBearing: '12 Uhr',
    defaultLandmarkHint: 'Orientierungspunkt',
    bvgSource: 'BVG-Quelle',
  },
} as const;

function formatMapAnnouncement(
  landmarkCount: number,
  transitAlerts: readonly TransitAlert[],
  locale: AppLocale
): { message: string; hasOutage: boolean } {
  const outages = transitAlerts.filter((a) => a.status === 'outage');
  if (outages.length > 0) {
    const stations = outages
      .slice(0, 2)
      .map((o) => o.station)
      .join(', ');
    if (locale === 'de') {
      const noun = outages.length === 1 ? 'Aufzugsstörung' : 'Aufzugsstörungen';
      return {
        message: `${String(outages.length)} ${noun} bei ${stations}. ${String(landmarkCount)} Orientierungspunkte geladen.`,
        hasOutage: true,
      };
    }
    const noun = outages.length === 1 ? 'elevator outage' : 'elevator outages';
    return {
      message: `${String(outages.length)} ${noun} at ${stations}. ${String(landmarkCount)} landmarks mapped.`,
      hasOutage: true,
    };
  }

  if (locale === 'de') {
    return {
      message: `${String(landmarkCount)} Orientierungspunkte geladen. Keine Aufzugsstörungen gemeldet.`,
      hasOutage: false,
    };
  }
  return {
    message: `${String(landmarkCount)} landmarks mapped. No elevator outages reported.`,
    hasOutage: false,
  };
}

export function MapsPage({ onOpenExport, onOpenJudgeUnlock }: CorePageProps): JSX.Element {
  const destInputId = useId();
  const destErrorId = useId();
  const originInputId = useId();
  const controllerRef = useRef<TactileSessionController | null>(null);
  const announcedPlateKeyRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const locale = useA11yStore((s) => s.locale);
  const setPlate = usePlateStore((s) => s.setPlate);
  const getFallbackPlate = usePlateStore((s) => s.getFallbackPlate);
  const setLastSpokenText = useVoiceStore((s) => s.setLastSpokenText);

  const [destination, setDestination] = useState<string>(BERLIN_PRESETS[0]);
  const [origin, setOrigin] = useState<string>('');
  const [includeAlerts, setIncludeAlerts] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [runId, setRunId] = useState<number>(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [destError, setDestError] = useState<string | null>(null);
  const [liveData, setLiveData] = useState<MapsPrewalkResponse | null>(null);

  const t = COPY[locale];
  const fallbackPlate = useMemo(() => getFallbackPlate('berlin-mitte'), [getFallbackPlate]);
  const data = useMemo<MapsPrewalkResponse>(() => {
    if (liveData) return liveData;
    return {
      safetyNotice: t.safetyBanner,
      plate: fallbackPlate,
      landmarks: fallbackPlate.livingAid.regions.map((r) => ({
        name: locale === 'de' && r.labelDe ? r.labelDe : r.label,
        clockBearing: localizeClockBearing(r.clockBearing, locale) ?? t.defaultClockBearing,
        distanceHint: t.defaultLandmarkHint,
        note: locale === 'de' && r.descriptionDe ? r.descriptionDe : r.description,
      })),
      transitAlerts: fallbackPlate.transitAlerts ?? [],
      citations: fallbackPlate.citations,
      mapsGroundingChunks: [],
    };
  }, [fallbackPlate, liveData, locale, t]);

  useEffect(() => {
    setPlate(data.plate);
  }, [data.plate, setPlate]);

  // Announce loaded landmark count + any live BVG elevator outages concisely once per loaded plate
  useEffect(() => {
    const key = `${data.plate.id}:${String(data.landmarks.length)}:${String(data.transitAlerts.length)}:${locale}`;
    if (announcedPlateKeyRef.current === key) return;
    announcedPlateKeyRef.current = key;
    const summary = formatMapAnnouncement(data.landmarks.length, data.transitAlerts, locale);
    announceToAT(
      summary.message,
      summary.hasOutage ? 'high' : 'normal',
      undefined,
      summary.hasOutage ? { allowDuringGradiumSpeech: true } : undefined
    );
  }, [data.plate.id, data.landmarks.length, data.transitAlerts, locale]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
    };
  }, []);

  const runPrewalk = useCallback(
    async (destText: string) => {
      const cleaned = destText.trim();
      if (!cleaned) {
        setDestError(t.errDestRequired);
        announceToAT(t.errDestRequired, 'high', undefined, { allowDuringGradiumSpeech: true });
        return;
      }

      abortRef.current?.abort();
      controllerRef.current?.stopProgressPulse();
      const ac = new AbortController();
      abortRef.current = ac;

      setLoading(true);
      setNotice(null);
      setDestError(null);
      setRunId((n) => n + 1);
      controllerRef.current?.startProgressPulse({ speakStart: true, locale });
      announceToAT(t.announceMapping, 'normal', undefined, { allowDuringGradiumSpeech: true });

      try {
        const res = await fetchMapsPrewalk(
          {
            destination: cleaned,
            origin: origin.trim() || undefined,
            language: locale,
            appLocale: locale,
            includeLiveAlerts: includeAlerts,
          },
          ac.signal
        );
        if (ac.signal.aborted || abortRef.current !== ac) return;
        controllerRef.current?.stopProgressPulse();
        setLiveData(res);
        setPlate(res.plate);
        const summary = formatMapAnnouncement(res.landmarks.length, res.transitAlerts, locale);
        announcedPlateKeyRef.current = `${res.plate.id}:${String(res.landmarks.length)}:${String(res.transitAlerts.length)}:${locale}`;
        const spokenCue = `${res.safetyNotice || t.safetyBanner} ${summary.message}`;
        setLastSpokenText(spokenCue);
        if (useVoiceStore.getState().muted || !controllerRef.current) {
          announceToAT(
            summary.message,
            summary.hasOutage ? 'high' : 'normal',
            undefined,
            summary.hasOutage ? { allowDuringGradiumSpeech: true } : undefined
          );
        }
        void controllerRef.current?.speakText(spokenCue, locale, 'barge_in');
      } catch (err: unknown) {
        if (ac.signal.aborted || abortRef.current !== ac) return;
        if (err instanceof ApiProblemError && err.problem.status === 401) {
          setNotice(t.errJudgeLocked);
          announceToAT(t.errJudgeLocked, 'high', undefined, { allowDuringGradiumSpeech: true });
          onOpenJudgeUnlock?.();
        } else if (
          err instanceof ApiProblemError &&
          (err.problem.status === 400 || err.problem.status === 422)
        ) {
          const detail = err.problem.detail || t.errDestRequired;
          setDestError(detail);
          announceToAT(detail, 'high', undefined, { allowDuringGradiumSpeech: true });
        } else if (
          !(err instanceof ApiProblemError) ||
          err.problem.status === 0 ||
          err.problem.code === 'network_error'
        ) {
          setLiveData(null);
          setNotice(t.offlineNotice);
          announceToAT(t.offlineNotice, 'normal', undefined, { allowDuringGradiumSpeech: true });
        } else {
          const detail = err.problem.detail || t.errGeneral;
          setNotice(detail);
          announceToAT(detail, 'high', undefined, { allowDuringGradiumSpeech: true });
        }
      } finally {
        if (abortRef.current === ac) {
          controllerRef.current?.stopProgressPulse();
          setLoading(false);
        }
      }
    },
    [includeAlerts, locale, onOpenJudgeUnlock, origin, setLastSpokenText, setPlate, t]
  );

  const handleSubmit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      void runPrewalk(destination);
    },
    [destination, runPrewalk]
  );

  const statusText = (status: 'operational' | 'outage' | 'caution'): string => {
    if (status === 'outage') return t.statusOutage;
    if (status === 'caution') return t.statusCaution;
    return t.statusOperational;
  };

  const destHasError = Boolean(destError);

  return (
    <AppShell activeTab="maps" onOpenExport={onOpenExport} onOpenJudgeUnlock={onOpenJudgeUnlock}>
      <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col">
        {/* Route Form Band */}
        <section className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-[12px] py-2.5 sm:px-5 sm:py-3">
          <h1 className="break-words text-[1.25rem] font-normal leading-[1.15] tracking-[0.24px] sm:text-[1.5rem]">
            {t.title}
          </h1>

          {/* Mandatory Pre-Walk Cognitive Map Safety Notice (h2 directly follows h1 for clean Rotor order) */}
          <div className="mt-2 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-espresso)] px-3 py-2 text-[0.8125rem] leading-[1.35] text-[var(--ft-espresso-ink)]">
            <h2 className="visually-hidden">{t.safetyHeading}</h2>
            <span className="mr-2 inline-block size-[6px] bg-[var(--ft-accent)]" aria-hidden="true" />
            <span>{data.safetyNotice || t.safetyBanner}</span>
          </div>

          <form
            noValidate
            onSubmit={handleSubmit}
            className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-[1fr_240px_auto]"
          >
            <div className="min-w-0">
              <label htmlFor={destInputId} className="mb-1 block text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                {t.destinationLabel}
              </label>
              <input
                id={destInputId}
                type="text"
                required
                value={destination}
                aria-invalid={destHasError ? 'true' : 'false'}
                aria-describedby={destHasError ? destErrorId : undefined}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setDestination(nextVal);
                  if (destError && nextVal.trim().length > 0) {
                    setDestError(null);
                  }
                }}
                onBlur={(e) => {
                  if (e.currentTarget.matches(':user-invalid') || !e.currentTarget.value.trim()) {
                    setDestError(t.errDestRequired);
                  }
                }}
                placeholder={t.destinationPlaceholder}
                className="min-h-[48px] w-full min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[length:var(--ft-min-body-size)] leading-[1.35]"
              />
              {destError ? (
                <p id={destErrorId} role="alert" className="mt-1 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-alert-text)]">
                  {destError}
                </p>
              ) : null}
            </div>

            <div className="min-w-0">
              <label htmlFor={originInputId} className="mb-1 block text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                {t.originLabel}
              </label>
              <input
                id={originInputId}
                type="text"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                placeholder={t.originPlaceholder}
                className="min-h-[48px] w-full min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[length:var(--ft-min-body-size)] leading-[1.35]"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={loading || destination.trim().length === 0}
                className="min-h-[48px] w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-5 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)] disabled:border-[var(--ft-hairline)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] md:w-auto"
              >
                {loading ? (
                  <>
                    {t.drafting}{' '}
                    <ElapsedStopwatch active={loading} runId={runId} decimals={1} className="f13-tnum" />
                  </>
                ) : (
                  t.mapCta
                )}
              </button>
            </div>
          </form>

          <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2 text-[0.75rem] leading-[1.35]">
            <label className="inline-flex min-h-[48px] cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeAlerts}
                onChange={(e) => setIncludeAlerts(e.target.checked)}
                className="size-[16px] shrink-0 accent-[var(--ft-fg)]"
              />
              <span>{t.liveAlertsOpt}</span>
            </label>

            <div className="flex w-full min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto md:w-auto md:flex-wrap md:overflow-visible">
              {BERLIN_PRESETS.map((place, idx) => {
                const isSelected = destination.trim().toLowerCase() === place.toLowerCase();
                return (
                  <button
                    key={place}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setDestination(place);
                      setDestError(null);
                      void runPrewalk(place);
                    }}
                    className={`min-h-[48px] shrink-0 whitespace-nowrap border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2 text-left text-[0.75rem] leading-[1.35] transition-colors duration-150 md:whitespace-normal ${
                      isSelected
                        ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                        : 'text-[var(--ft-ink-secondary)] hover:bg-[var(--ft-surface-inset)] hover:text-[var(--ft-fg)]'
                    }`}
                  >
                    <span aria-hidden="true" className="f13-tnum mr-1">0{idx + 1}</span>
                    <span>{place.split(',')[0]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {notice ? (
            <p
              role="status"
              className="mt-2 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]"
            >
              {notice}
            </p>
          ) : null}
        </section>

        {/* Map Canvas + Right Transit/Landmark Rail */}
        <div className="f13-workbench-grid grid flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="f13-drafting-grid flex min-w-0 flex-col items-center p-3 sm:p-5">
            <div className="mx-auto w-full max-w-[560px] xl:max-w-[600px]">
              <h2 className="visually-hidden">{t.tactileMapHeading}</h2>
              <TactileSvgCanvas
                plate={data.plate}
                mode="interactive"
                showPhotoLayer={false}
                showRaycast
                showBezierAnchors
                onControllerReady={(ctrl) => {
                  controllerRef.current = ctrl;
                }}
              />
            </div>
          </div>

          <aside className="flex min-w-0 flex-col border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] lg:border-l-[length:var(--ft-hairline-width)] lg:border-t-0">
            {/* Live BVG / Elevator Alerts */}
            <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-4">
              <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">{t.alertsTitle}</h2>
              {data.transitAlerts.length === 0 ? (
                <p className="mt-2 break-words text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">{t.noAlerts}</p>
              ) : (
                <ul className="mt-2 m-0 flex list-none flex-col gap-2 p-0">
                  {data.transitAlerts.map((alert, idx) => (
                    <li
                      key={`${alert.station}-${idx}`}
                      className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-2.5 text-[length:var(--ft-min-body-size)] leading-[1.35]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 break-words font-medium">
                          {alert.station}
                          {alert.line ? ` (${alert.line})` : ''}
                        </span>
                        <span
                          className={`shrink-0 text-[0.75rem] leading-[1.35] ${
                            alert.status === 'outage'
                              ? 'text-[var(--ft-alert-text)]'
                              : alert.status === 'operational'
                                ? 'text-[var(--ft-success-text)]'
                                : 'text-[var(--ft-ink-secondary)]'
                          }`}
                        >
                          {statusText(alert.status)}
                        </span>
                      </div>
                      <p className="mt-1 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                        {alert.summary}
                      </p>
                      {isSafeHttpsUrl(alert.sourceUrl) ? (
                        <a
                          href={alert.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-flex min-h-[48px] items-center text-[0.75rem] leading-[1.35] underline underline-offset-2"
                        >
                          {t.bvgSource}
                        </a>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Clock-Face Landmarks */}
            <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-4">
              <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">{t.landmarksTitle}</h2>
              <ul className="mt-2 m-0 list-none divide-y-[length:var(--ft-hairline-width)] divide-[var(--ft-hairline)] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-0">
                {data.landmarks.map((lm, idx) => {
                  const localizedBearing =
                    localizeClockBearing(lm.clockBearing, locale) ?? lm.clockBearing;
                  return (
                    <li key={`${lm.name}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => {
                          const noteClean = formatRegionSpokenText(lm.name, lm.note, locale);
                          const labelPrefix = formatRegionSpokenText(lm.name, '', locale);
                          const dedupedNote =
                            labelPrefix.length > 0 && noteClean.startsWith(labelPrefix)
                              ? noteClean.slice(labelPrefix.length).trimStart()
                              : noteClean;
                          const hintClean = lm.distanceHint.replace(/!+/g, '.').trim();
                          const combinedDesc =
                            hintClean.length > 0 &&
                            !dedupedNote.toLowerCase().includes(hintClean.toLowerCase())
                              ? `${hintClean.replace(/\.+$/, '')}. ${dedupedNote}`.trim()
                              : dedupedNote;
                          const spoken = formatRegionSpokenText(
                            lm.name,
                            combinedDesc,
                            locale,
                            localizedBearing
                          );
                          setLastSpokenText(spoken);
                          if (useVoiceStore.getState().muted || !controllerRef.current) {
                            announceToAT(spoken, 'normal');
                          }
                          void controllerRef.current?.speakText(spoken, locale, 'barge_in');
                        }}
                        className="flex min-h-[48px] w-full flex-col items-start justify-center px-3 py-2 text-left hover:bg-[var(--ft-surface-inset)]"
                      >
                        <span className="flex w-full flex-wrap items-center justify-between gap-2 text-[length:var(--ft-min-body-size)] leading-[1.35]">
                          <span className="min-w-0 break-words font-medium">{lm.name}</span>
                          <span className="f13-tnum shrink-0 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                            {localizedBearing}
                          </span>
                        </span>
                        <span className="mt-0.5 break-words text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
                          {lm.distanceHint} · {lm.note}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Google Maps Grounding Citations (Mandatory translate="no") */}
            {data.mapsGroundingChunks.length > 0 ? (
              <div className="p-4">
                <h2 className="text-[0.875rem] font-medium leading-[1.35] tracking-[0.24px]">{t.sourcesTitle}</h2>
                <ul className="mt-2 m-0 flex list-none flex-col gap-1 p-0 text-[0.75rem] leading-[1.35]">
                  {data.mapsGroundingChunks
                    .filter((chunk) => isSafeHttpsUrl(chunk.uri))
                    .map((chunk) => (
                      <li key={chunk.uri} className="min-w-0">
                        <a
                          href={chunk.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          translate="no"
                          className="inline-flex min-h-[48px] max-w-full items-center break-words underline underline-offset-2 hover:text-[var(--ft-ink-secondary)]"
                        >
                          {chunk.title}
                        </a>
                      </li>
                    ))}
                </ul>
              </div>
            ) : null}
          </aside>
        </div>
      </div>
    </AppShell>
  );
}

export default MapsPage;
