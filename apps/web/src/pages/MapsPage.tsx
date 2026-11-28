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
import type { MapsPrewalkResponse } from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { TactileSvgCanvas } from '../components/TactileSvgCanvas';
import type { TactileSessionController } from '../engine/TactileSessionController';
import { ApiProblemError, fetchMapsPrewalk } from '../platform/apiClient';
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
    errJudgeLocked: 'Live pre-walk mapping requires judge unlock. Enter the passcode to continue.',
    statusOperational: 'Operational',
    statusCaution: 'Caution',
    statusOutage: 'Outage',
    defaultClockBearing: "12 o'clock",
    defaultLandmarkHint: 'Pre-walk landmark',
    bvgSource: 'BVG source',
  },
  de: {
    title: 'Wege vorab ertasten.',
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
    errJudgeLocked: 'Live-Karten erfordern Freigabe. Passcode eingeben zum Fortfahren.',
    statusOperational: 'In Betrieb',
    statusCaution: 'Hinweis',
    statusOutage: 'Störung',
    defaultClockBearing: '12 Uhr',
    defaultLandmarkHint: 'Orientierungspunkt',
    bvgSource: 'BVG-Quelle',
  },
} as const;

function isSafeHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function MapsPage({ onOpenExport, onOpenJudgeUnlock }: CorePageProps): JSX.Element {
  const destInputId = useId();
  const originInputId = useId();
  const controllerRef = useRef<TactileSessionController | null>(null);

  const locale = useA11yStore((s) => s.locale);
  const setPlate = usePlateStore((s) => s.setPlate);
  const getFallbackPlate = usePlateStore((s) => s.getFallbackPlate);
  const setLastSpokenText = useVoiceStore((s) => s.setLastSpokenText);

  const [destination, setDestination] = useState<string>(BERLIN_PRESETS[0]);
  const [origin, setOrigin] = useState<string>('');
  const [includeAlerts, setIncludeAlerts] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [notice, setNotice] = useState<string | null>(null);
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
        clockBearing: r.clockBearing ?? t.defaultClockBearing,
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

  useEffect(() => {
    if (!loading) return;
    const start = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      setElapsedMs(now - start);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [loading]);

  const runPrewalk = useCallback(
    async (destText: string) => {
      const cleaned = destText.trim();
      if (!cleaned) return;
      setLoading(true);
      setNotice(null);
      setElapsedMs(0);

      try {
        const res = await fetchMapsPrewalk({
          destination: cleaned,
          origin: origin.trim() || undefined,
          language: locale,
          appLocale: locale,
          includeLiveAlerts: includeAlerts,
        });
        setLiveData(res);
        setPlate(res.plate);
        setLastSpokenText(res.safetyNotice || t.safetyBanner);
        void controllerRef.current?.speakText(res.safetyNotice || t.safetyBanner, locale, 'barge_in');
      } catch (err: unknown) {
        if (err instanceof ApiProblemError && err.problem.status === 401) {
          setNotice(t.errJudgeLocked);
          onOpenJudgeUnlock?.();
        } else {
          setNotice(t.offlineNotice);
        }
      } finally {
        setLoading(false);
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

  return (
    <AppShell activeTab="maps" onOpenExport={onOpenExport} onOpenJudgeUnlock={onOpenJudgeUnlock}>
      <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col">
        {/* Mandatory Pre-Walk Cognitive Map Safety Banner */}
        <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-espresso)] px-3 py-2.5 text-[12px] text-[var(--ft-espresso-ink)] sm:px-5">
          <span className="mr-2 inline-block size-[6px] bg-[var(--ft-accent)]" aria-hidden="true" />
          <span>{data.safetyNotice || t.safetyBanner}</span>
        </div>

        {/* Route Form Band */}
        <section className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-4 sm:px-5">
          <h1 className="text-[20px] font-normal leading-[1.15] tracking-[0.24px] sm:text-[24px]">
            {t.title}
          </h1>

          <form
            onSubmit={handleSubmit}
            className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-[1fr_240px_auto]"
          >
            <div>
              <label htmlFor={destInputId} className="mb-1 block text-[11px] text-[var(--ft-ink-secondary)]">
                {t.destinationLabel}
              </label>
              <input
                id={destInputId}
                type="text"
                required
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder={t.destinationPlaceholder}
                className="min-h-[44px] w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[12px]"
              />
            </div>

            <div>
              <label htmlFor={originInputId} className="mb-1 block text-[11px] text-[var(--ft-ink-secondary)]">
                {t.originLabel}
              </label>
              <input
                id={originInputId}
                type="text"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                placeholder={t.originPlaceholder}
                className="min-h-[44px] w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[12px]"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={loading || destination.trim().length === 0}
                className="min-h-[44px] w-full border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-accent)] px-5 text-[12px] text-[var(--ft-accent-ink)] hover:bg-[var(--ft-accent-hover)] disabled:bg-[var(--ft-disabled)] md:w-auto"
              >
                {loading ? `${t.drafting} ${(elapsedMs / 1000).toFixed(1)} s` : t.mapCta}
              </button>
            </div>
          </form>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={includeAlerts}
                onChange={(e) => setIncludeAlerts(e.target.checked)}
                className="size-[13px] accent-[var(--ft-fg)]"
              />
              <span>{t.liveAlertsOpt}</span>
            </label>

            <div className="flex flex-wrap gap-1.5">
              {BERLIN_PRESETS.map((place, idx) => (
                <button
                  key={place}
                  type="button"
                  onClick={() => {
                    setDestination(place);
                    void runPrewalk(place);
                  }}
                  className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-2 py-1 text-[11px] text-[var(--ft-ink-secondary)] hover:bg-[var(--ft-surface-inset)] hover:text-[var(--ft-fg)]"
                >
                  <span className="f13-tnum mr-1">0{idx + 1}</span>
                  <span>{place.split(',')[0]}</span>
                </button>
              ))}
            </div>
          </div>

          {notice ? (
            <p
              role="status"
              className="mt-3 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-surface-inset)] px-3 py-2 text-[12px] text-[var(--ft-ink-secondary)]"
            >
              {notice}
            </p>
          ) : null}
        </section>

        {/* Map Canvas + Right Transit/Landmark Rail */}
        <div className="grid flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="f13-drafting-grid flex flex-col items-center p-4 sm:p-6">
            <div className="w-full max-w-[640px]">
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

          <aside className="flex flex-col border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] lg:border-l-[length:var(--ft-hairline-width)] lg:border-t-0">
            {/* Live BVG / Elevator Alerts */}
            <div className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-4">
              <h2 className="text-[12px] font-medium tracking-[0.24px]">{t.alertsTitle}</h2>
              {data.transitAlerts.length === 0 ? (
                <p className="mt-2 text-[12px] text-[var(--ft-ink-secondary)]">{t.noAlerts}</p>
              ) : (
                <ul className="mt-2 m-0 flex list-none flex-col gap-2 p-0">
                  {data.transitAlerts.map((alert, idx) => (
                    <li
                      key={`${alert.station}-${idx}`}
                      className="border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-2.5 text-[12px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">
                          {alert.station}
                          {alert.line ? ` (${alert.line})` : ''}
                        </span>
                        <span
                          className={`text-[11px] ${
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
                      <p className="mt-1 text-[11px] text-[var(--ft-ink-secondary)]">
                        {alert.summary}
                      </p>
                      {isSafeHttpsUrl(alert.sourceUrl) ? (
                        <a
                          href={alert.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-block text-[11px] underline underline-offset-2"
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
              <h2 className="text-[12px] font-medium tracking-[0.24px]">{t.landmarksTitle}</h2>
              <ul className="mt-2 m-0 list-none divide-y-[0.5px] divide-[var(--ft-hairline)] border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] p-0">
                {data.landmarks.map((lm, idx) => (
                  <li key={`${lm.name}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        const spoken = `${lm.name}. ${lm.clockBearing}. ${lm.distanceHint}. ${lm.note}`;
                        setLastSpokenText(spoken);
                        void controllerRef.current?.speakText(spoken, locale, 'barge_in');
                      }}
                      className="flex min-h-[48px] w-full flex-col items-start justify-center px-3 py-2 text-left hover:bg-[var(--ft-surface-inset)]"
                    >
                      <span className="flex w-full items-center justify-between text-[12px]">
                        <span className="font-medium">{lm.name}</span>
                        <span className="f13-tnum text-[11px] text-[var(--ft-ink-secondary)]">
                          {lm.clockBearing}
                        </span>
                      </span>
                      <span className="mt-0.5 text-[11px] text-[var(--ft-ink-secondary)]">
                        {lm.distanceHint} · {lm.note}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {/* Google Maps Grounding Citations (Mandatory translate="no") */}
            {data.mapsGroundingChunks.length > 0 ? (
              <div className="p-4">
                <h2 className="text-[12px] font-medium tracking-[0.24px]">{t.sourcesTitle}</h2>
                <ul className="mt-2 m-0 flex list-none flex-col gap-1.5 p-0 text-[11px]">
                  {data.mapsGroundingChunks
                    .filter((chunk) => isSafeHttpsUrl(chunk.uri))
                    .map((chunk) => (
                      <li key={chunk.uri}>
                        <a
                          href={chunk.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          translate="no"
                          className="underline underline-offset-2 hover:text-[var(--ft-ink-secondary)]"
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
