import { useCallback, useEffect, useId, useMemo, useRef, useState, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { PlateCategory, PlateSummary } from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { F13FiducialDots } from '../components/F13Icons';
import { announceToAT } from '../platform/a11yAnnouncer';
import { fetchCommons, fetchPlateBySlug, resolveAssetUrl } from '../platform/apiClient';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import type { CorePageProps } from './ExplorePage';

type CategoryFilter = 'all' | PlateCategory;

export interface CommonsPageProps extends CorePageProps {
  initialSlug?: string;
}

const COPY = {
  en: {
    title: 'Open tactile commons.',
    searchLabel: 'Filter plates',
    searchPlaceholder: 'Search by subject or region',
    catLegend: 'Category',
    all: 'All',
    stem: 'STEM',
    landmarks: 'Landmarks',
    objects: 'Objects',
    maps: 'Maps',
    charts: 'Charts',
    postcard: 'Postcards',
    plateSingular: 'plate',
    platesCount: 'plates',
    regionsUnit: 'regions',
    exploreCta: 'Explore plate',
    postcardCta: 'Postcard',
    exportCta: 'Export',
    empty: 'No matching plates in this filter.',
    openingSlug: 'Opening plate',
    slugNotFound: 'Requested plate was not found. Choose a plate from the commons below.',
    loadFailed: 'Plate could not be loaded. Check your connection and retry.',
  },
  de: {
    title: 'Offene Tastbibliothek.',
    searchLabel: 'Tastblätter filtern',
    searchPlaceholder: 'Nach Motiv oder Bereich suchen',
    catLegend: 'Kategorie',
    all: 'Alle',
    stem: 'MINT',
    landmarks: 'Orte',
    objects: 'Objekte',
    maps: 'Karten',
    charts: 'Daten',
    postcard: 'Postkarten',
    plateSingular: 'Tastblatt',
    platesCount: 'Tastblätter',
    regionsUnit: 'Bereiche',
    exploreCta: 'Erkunden',
    postcardCta: 'Postkarte',
    exportCta: 'Exportieren',
    empty: 'Keine passenden Tastblätter in diesem Filter.',
    openingSlug: 'Tastblatt wird geöffnet',
    slugNotFound: 'Angefordertes Tastblatt wurde nicht gefunden. Wähle ein Tastblatt aus der Bibliothek.',
    loadFailed: 'Tastblatt konnte nicht geladen werden. Verbindung prüfen und erneut versuchen.',
  },
} as const;

function matchesPlateFilter(item: PlateSummary, category: CategoryFilter, q: string): boolean {
  if (category !== 'all' && item.category !== category) {
    return false;
  }
  if (!q) return true;
  return (
    item.title.toLowerCase().includes(q) ||
    (item.titleDe?.toLowerCase().includes(q) ?? false) ||
    item.overviewSummary.toLowerCase().includes(q) ||
    item.slug.toLowerCase().includes(q)
  );
}

export function CommonsPage({
  initialSlug,
  onOpenExport,
  onOpenJudgeUnlock,
}: CommonsPageProps): JSX.Element {
  const searchId = useId();
  const [, navigate] = useLocation();
  const pageRef = useRef<HTMLDivElement | null>(null);
  const plateAbortRef = useRef<AbortController | null>(null);

  const locale = useA11yStore((s) => s.locale);
  const commons = usePlateStore((s) => s.commons);
  const setCommons = usePlateStore((s) => s.setCommons);
  const setPlate = usePlateStore((s) => s.setPlate);
  const getFallbackCommons = usePlateStore((s) => s.getFallbackCommons);
  const getFallbackPlate = usePlateStore((s) => s.getFallbackPlate);

  const [category, setCategory] = useState<CategoryFilter>('all');
  const [query, setQuery] = useState<string>('');
  const [loadingSlug, setLoadingSlug] = useState<string | null>(null);
  const [missingSlug, setMissingSlug] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const t = COPY[locale];

  useEffect(() => {
    return () => {
      plateAbortRef.current?.abort();
    };
  }, []);

  // Deep-link /commons/:slug hydration — open the requested plate cleanly in Explore
  useEffect(() => {
    const slug = initialSlug?.trim();
    if (!slug) {
      setMissingSlug(null);
      return;
    }

    const ac = new AbortController();
    setMissingSlug(null);
    setLoadError(null);
    setLoadingSlug(slug);

    void fetchPlateBySlug(slug, ac.signal)
      .then((plate) => {
        if (ac.signal.aborted) return;
        setPlate(plate);
        navigate('/explore', { replace: true });
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        const hasFallback = getFallbackCommons().some((item) => item.slug === slug);
        if (hasFallback) {
          setPlate(getFallbackPlate(slug));
          navigate('/explore', { replace: true });
        } else {
          setMissingSlug(slug);
          announceToAT(`${t.slugNotFound} (${slug})`, 'high', pageRef.current, {
            allowDuringGradiumSpeech: true,
          });
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) {
          setLoadingSlug(null);
        }
      });

    return () => {
      ac.abort();
    };
  }, [initialSlug, getFallbackCommons, getFallbackPlate, navigate, setPlate, t.slugNotFound]);

  // Seed offline plates immediately, then hydrate full list once from /api/commons (0 Espresso calls)
  useEffect(() => {
    if (usePlateStore.getState().commons.length === 0) {
      setCommons(getFallbackCommons());
    }

    const ac = new AbortController();
    void fetchCommons(undefined, ac.signal)
      .then((list) => {
        if (!ac.signal.aborted && list.length > 0) {
          setCommons(list);
        }
      })
      .catch(() => {
        // Offline fallback commons list remains active.
      });

    return () => {
      ac.abort();
    };
  }, [getFallbackCommons, setCommons]);

  const baseList = useMemo<readonly PlateSummary[]>(
    () => (commons.length > 0 ? commons : getFallbackCommons()),
    [commons, getFallbackCommons]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return baseList.filter((item) => matchesPlateFilter(item, category, q));
  }, [baseList, category, query]);

  const handleCategoryChange = useCallback(
    (nextCategory: CategoryFilter, label: string, sourceEl?: Element | null) => {
      setCategory(nextCategory);
      const q = query.trim().toLowerCase();
      const count = baseList.filter((item) => matchesPlateFilter(item, nextCategory, q)).length;
      const unit = count === 1 ? t.plateSingular : t.platesCount;
      const announcement =
        nextCategory === 'all' ? `${count} ${unit}` : `${count} ${label} ${unit}`;
      announceToAT(announcement, 'normal', sourceEl ?? pageRef.current);
    },
    [baseList, query, t.plateSingular, t.platesCount]
  );

  const loadPlate = useCallback(
    async (slug: string, action: 'explore' | 'export') => {
      plateAbortRef.current?.abort();
      const ac = new AbortController();
      plateAbortRef.current = ac;

      setLoadingSlug(slug);
      setLoadError(null);
      let loaded = false;
      try {
        const plate = await fetchPlateBySlug(slug, ac.signal);
        if (ac.signal.aborted || plateAbortRef.current !== ac) return;
        setPlate(plate);
        loaded = true;
      } catch {
        if (ac.signal.aborted || plateAbortRef.current !== ac) return;
        const hasFallback = getFallbackCommons().some((item) => item.slug === slug);
        if (hasFallback) {
          setPlate(getFallbackPlate(slug));
          loaded = true;
        } else {
          setLoadError(t.loadFailed);
          announceToAT(t.loadFailed, 'high', pageRef.current, {
            allowDuringGradiumSpeech: true,
          });
        }
      } finally {
        if (plateAbortRef.current === ac) {
          setLoadingSlug(null);
        }
      }

      if (!loaded || ac.signal.aborted || plateAbortRef.current !== ac) return;
      if (action === 'explore') {
        navigate('/explore');
      } else {
        onOpenExport?.();
      }
    },
    [getFallbackCommons, getFallbackPlate, navigate, onOpenExport, setPlate, t.loadFailed]
  );

  const categories: ReadonlyArray<{ id: CategoryFilter; label: string }> = [
    { id: 'all', label: t.all },
    { id: 'stem', label: t.stem },
    { id: 'landmarks', label: t.landmarks },
    { id: 'objects', label: t.objects },
    { id: 'maps', label: t.maps },
    { id: 'charts', label: t.charts },
    { id: 'postcard', label: t.postcard },
  ];

  return (
    <AppShell
      activeTab="commons"
      onOpenExport={onOpenExport}
      onOpenJudgeUnlock={onOpenJudgeUnlock}
    >
      <div
        ref={pageRef}
        className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col bg-[var(--ft-deck-canvas)]"
      >
        {/* Header & Hairline Utility Strip */}
        <section className="border-b-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-[12px] py-4 sm:px-5">
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
            <h1 className="min-w-0 break-words text-[1.25rem] font-normal leading-[1.15] tracking-[0.24px] text-[var(--ft-fg)] sm:text-[1.5rem]">
              {t.title}
            </h1>
            <span className="f13-tnum shrink-0 text-[0.75rem] leading-[1.35] text-[var(--ft-ink-secondary)]">
              {filtered.length} {filtered.length === 1 ? t.plateSingular : t.platesCount}
            </span>
          </div>

          <div className="mt-3 flex min-w-0 flex-col gap-3 border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-3 md:flex-row md:items-center md:justify-between">
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="sr-only">{t.catLegend}</legend>
              <div className="flex min-w-0 flex-wrap border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                {categories.map((cat) => (
                  <label
                    key={cat.id}
                    className={`flex min-h-[48px] min-w-0 max-w-full flex-auto cursor-pointer items-center justify-center break-words border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] px-3 py-2 text-center text-[0.8125rem] leading-[1.35] transition-colors duration-150 focus-within:relative focus-within:z-10 focus-within:outline focus-within:outline-[2px] focus-within:outline-[var(--ft-focus-inner)] sm:flex-initial ${
                      category === cat.id
                        ? 'bg-[var(--ft-fg)] text-[var(--ft-bg)]'
                        : 'bg-[var(--ft-bg)] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="commons-category"
                      value={cat.id}
                      checked={category === cat.id}
                      onChange={(e) => handleCategoryChange(cat.id, cat.label, e.currentTarget)}
                      className="sr-only"
                    />
                    {cat.label}
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="w-full min-w-0 md:w-[260px] md:shrink-0">
              <label htmlFor={searchId} className="sr-only">
                {t.searchLabel}
              </label>
              <input
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="min-h-[48px] w-full min-w-0 border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-2 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-fg)]"
              />
            </div>
          </div>
        </section>

        {/* Register B Lithographic Specimen Tray Grid */}
        <section className="flex-1 p-[12px] sm:p-6">
          {loadingSlug && initialSlug ? (
            <p
              role="status"
              className="mb-4 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-3 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]"
            >
              {t.openingSlug}: {loadingSlug}
            </p>
          ) : null}
          {missingSlug ? (
            <p className="mb-4 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-3 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
              {t.slugNotFound} ({missingSlug})
            </p>
          ) : null}
          {loadError ? (
            <p className="mb-4 break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-alert-border)] bg-[var(--ft-bg)] px-4 py-3 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-alert-text)]">
              {loadError}
            </p>
          ) : null}
          {filtered.length === 0 ? (
            <p className="break-words border-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-6 text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-ink-secondary)]">
              {t.empty}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((item, idx) => {
                const indexStr = String(idx + 1).padStart(2, '0');
                const title = locale === 'de' && item.titleDe ? item.titleDe : item.title;
                const summary =
                  locale === 'de' && item.overviewSummaryDe
                    ? item.overviewSummaryDe
                    : item.overviewSummary;
                const photoUrl = resolveAssetUrl(item.photoUrl);
                const busy = loadingSlug === item.slug;

                return (
                  <article
                    key={item.id}
                    className="relative flex min-w-0 flex-col border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-deck-tray)] p-[12px] text-[var(--ft-deck-ink)] sm:p-4"
                  >
                    <F13FiducialDots variant="inner" />

                    {/* Nested Register B Paper Artboard */}
                    <div className="flex min-w-0 flex-1 flex-col justify-between border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-deck-paper)] p-[12px] sm:p-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] pb-2 text-[0.75rem] leading-[1.35] text-[var(--ft-deck-muted)]">
                          <span className="f13-tnum min-w-0 break-words">
                            {indexStr} · {item.kind}
                          </span>
                          <span className="f13-tnum shrink-0">
                            {item.regionCount} {t.regionsUnit}
                          </span>
                        </div>

                        {photoUrl ? (
                          <div className="mt-3 aspect-[16/10] w-full overflow-hidden border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-rule)] bg-[var(--ft-deck-plate)]">
                            <img
                              src={photoUrl}
                              alt={title}
                              loading="lazy"
                              className="h-full w-full object-contain"
                            />
                          </div>
                        ) : null}

                        <h2 className="mt-3 break-words text-[1rem] font-normal leading-[1.2] tracking-[0.12px] text-[var(--ft-deck-ink)]">
                          {title}
                        </h2>
                        <p className="mt-1.5 break-words text-[length:var(--ft-min-body-size)] leading-[1.35] text-[var(--ft-deck-muted)]">
                          {summary}
                        </p>
                      </div>

                      <div className="mt-4 flex min-w-0 flex-wrap items-stretch border-l-[length:var(--ft-hairline-width)] border-t-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void loadPlate(item.slug, 'explore')}
                          className="flex min-h-[48px] min-w-0 max-w-full flex-1 basis-auto items-center justify-center break-words border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-fg)] px-3 py-2 text-center text-[0.8125rem] leading-[1.35] text-[var(--ft-bg)] transition-opacity duration-150 hover:opacity-85 disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)] disabled:hover:opacity-100"
                        >
                          {t.exploreCta}
                        </button>
                        <Link
                          href={`/feel/${encodeURIComponent(item.slug)}`}
                          className="flex min-h-[48px] min-w-0 max-w-full flex-1 basis-auto items-center justify-center break-words border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-2 text-center text-[0.8125rem] leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)]"
                        >
                          {t.postcardCta}
                        </Link>
                        {onOpenExport ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void loadPlate(item.slug, 'export')}
                            className="flex min-h-[48px] min-w-0 max-w-full flex-1 basis-auto items-center justify-center break-words border-b-[length:var(--ft-hairline-width)] border-r-[length:var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-2 text-center text-[0.8125rem] leading-[1.35] text-[var(--ft-fg)] transition-colors duration-150 hover:bg-[var(--ft-surface-inset)] disabled:bg-[var(--ft-disabled)] disabled:text-[var(--ft-ink-secondary)]"
                          >
                            {t.exportCta}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}

export default CommonsPage;
