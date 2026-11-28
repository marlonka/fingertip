import { useCallback, useEffect, useId, useMemo, useState, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { PlateCategory, PlateSummary } from '@fingertip/shared';
import { AppShell } from '../components/AppShell';
import { F13FiducialDots } from '../components/F13Icons';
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
    subtitle:
      'Zero-cost tactile plates ready for touch exploration, DIN 32976 swell-paper export and 3D plaque fabrication.',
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
    platesCount: 'plates',
    regionsUnit: 'regions',
    exploreCta: 'Explore plate',
    postcardCta: 'Postcard',
    exportCta: 'Export',
    empty: 'No matching plates in this filter.',
    openingSlug: 'Opening plate',
    slugNotFound: 'Requested plate was not found. Choose a plate from the commons below.',
  },
  de: {
    title: 'Offene Tastbibliothek.',
    subtitle:
      'Sofort spielbare Tastblätter zum Ertasten, für DIN 32976 Schwellpapier und 3D-Plaketten.',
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
    platesCount: 'Tastblätter',
    regionsUnit: 'Bereiche',
    exploreCta: 'Erkunden',
    postcardCta: 'Postkarte',
    exportCta: 'Exportieren',
    empty: 'Keine passenden Tastblätter in diesem Filter.',
    openingSlug: 'Tastblatt wird geöffnet',
    slugNotFound: 'Angefordertes Tastblatt wurde nicht gefunden. Wähle ein Tastblatt aus der Bibliothek.',
  },
} as const;

export function CommonsPage({
  initialSlug,
  onOpenExport,
  onOpenJudgeUnlock,
}: CommonsPageProps): JSX.Element {
  const searchId = useId();
  const [, navigate] = useLocation();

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

  const t = COPY[locale];

  // Deep-link /commons/:slug hydration — open the requested plate cleanly in Explore
  useEffect(() => {
    const slug = initialSlug?.trim();
    if (!slug) {
      setMissingSlug(null);
      return;
    }

    let cancelled = false;
    setMissingSlug(null);
    setLoadingSlug(slug);

    void fetchPlateBySlug(slug)
      .then((plate) => {
        if (cancelled) return;
        setPlate(plate);
        navigate('/explore', { replace: true });
      })
      .catch(() => {
        if (cancelled) return;
        const hasFallback = getFallbackCommons().some((item) => item.slug === slug);
        if (hasFallback) {
          setPlate(getFallbackPlate(slug));
          navigate('/explore', { replace: true });
        } else {
          setMissingSlug(slug);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingSlug(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [initialSlug, getFallbackCommons, getFallbackPlate, navigate, setPlate]);

  // Seed offline plates immediately, then hydrate from /api/commons (0 Espresso calls)
  useEffect(() => {
    if (commons.length === 0) {
      setCommons(getFallbackCommons());
    }

    let cancelled = false;
    const catParam = category === 'all' ? undefined : category;
    void fetchCommons(catParam)
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setCommons(list);
        }
      })
      .catch(() => {
        // Offline fallback commons list remains active.
      });

    return () => {
      cancelled = true;
    };
  }, [category, commons.length, getFallbackCommons, setCommons]);

  const filtered = useMemo(() => {
    const base: readonly PlateSummary[] = commons.length > 0 ? commons : getFallbackCommons();
    const q = query.trim().toLowerCase();
    return base.filter((item) => {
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
    });
  }, [commons, getFallbackCommons, category, query]);

  const loadPlate = useCallback(
    async (slug: string, action: 'explore' | 'export') => {
      setLoadingSlug(slug);
      try {
        const plate = await fetchPlateBySlug(slug);
        setPlate(plate);
      } catch {
        setPlate(getFallbackPlate(slug));
      } finally {
        setLoadingSlug(null);
      }

      if (action === 'explore') {
        navigate('/explore');
      } else {
        onOpenExport?.();
      }
    },
    [getFallbackPlate, navigate, onOpenExport, setPlate]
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
      <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col bg-[var(--ft-deck-canvas)]">
        {/* Header & Hairline Utility Strip */}
        <section className="border-b-[var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 py-4 sm:px-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-[20px] font-normal leading-[1.15] tracking-[0.24px] sm:text-[24px]">
                {t.title}
              </h1>
              <p className="mt-1 max-w-[64ch] text-[12px] text-[var(--ft-ink-secondary)]">
                {t.subtitle}
              </p>
            </div>
            <span className="f13-tnum text-[12px] text-[var(--ft-ink-secondary)]">
              {filtered.length} {t.platesCount}
            </span>
          </div>

          <div className="mt-3 flex flex-col gap-2 border-t-[var(--ft-hairline-width)] border-[var(--ft-hairline)] pt-3 md:flex-row md:items-center md:justify-between">
            <fieldset className="m-0 border-0 p-0">
              <legend className="visually-hidden">{t.catLegend}</legend>
              <div className="flex flex-wrap border-[var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                {categories.map((cat, idx) => (
                  <label
                    key={cat.id}
                    className={`flex min-h-[38px] cursor-pointer items-center px-3 text-[12px] ${
                      idx > 0
                        ? 'border-l-[var(--ft-hairline-width)] border-[var(--ft-hairline)]'
                        : ''
                    } ${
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
                      onChange={() => setCategory(cat.id)}
                      className="visually-hidden"
                    />
                    {cat.label}
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="w-full md:w-[260px]">
              <label htmlFor={searchId} className="visually-hidden">
                {t.searchLabel}
              </label>
              <input
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="min-h-[38px] w-full border-[var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[12px]"
              />
            </div>
          </div>
        </section>

        {/* Register B Lithographic Specimen Tray Grid */}
        <section className="flex-1 p-4 sm:p-6">
          {loadingSlug && initialSlug ? (
            <p
              role="status"
              className="mb-4 border-[var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-3 text-[12px] text-[var(--ft-ink-secondary)]"
            >
              {t.openingSlug}: {loadingSlug}
            </p>
          ) : null}
          {missingSlug ? (
            <p
              role="status"
              className="mb-4 border-[var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-4 py-3 text-[12px] text-[var(--ft-ink-secondary)]"
            >
              {t.slugNotFound} ({missingSlug})
            </p>
          ) : null}
          {filtered.length === 0 ? (
            <p className="border-[var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] p-6 text-[12px] text-[var(--ft-ink-secondary)]">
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
                    className="relative flex flex-col bg-[var(--ft-deck-tray)] p-4 text-[var(--ft-deck-ink)]"
                  >
                    <F13FiducialDots variant="inner" />

                    {/* Nested Register B Paper Artboard */}
                    <div className="flex flex-1 flex-col justify-between bg-[var(--ft-deck-paper)] p-4">
                      <div>
                        <div className="flex items-center justify-between border-b-[0.5px] border-[var(--ft-deck-rule)] pb-2 text-[11px] text-[var(--ft-deck-muted)]">
                          <span className="f13-tnum">
                            {indexStr} · {item.kind}
                          </span>
                          <span className="f13-tnum">
                            {item.regionCount} {t.regionsUnit}
                          </span>
                        </div>

                        {photoUrl ? (
                          <div className="mt-3 aspect-[16/10] w-full overflow-hidden bg-[var(--ft-deck-plate)]">
                            <img
                              src={photoUrl}
                              alt={title}
                              loading="lazy"
                              className="h-full w-full object-contain"
                            />
                          </div>
                        ) : null}

                        <h2 className="mt-3 text-[16px] font-normal leading-[1.2] tracking-[0.12px]">
                          {title}
                        </h2>
                        <p className="mt-1.5 text-[12px] leading-[1.35] text-[var(--ft-deck-muted)]">
                          {summary}
                        </p>
                      </div>

                      <div className="mt-4 flex items-stretch border-[var(--ft-hairline-width)] border-[var(--ft-hairline)]">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void loadPlate(item.slug, 'explore')}
                          className="min-h-[44px] flex-1 bg-[var(--ft-fg)] px-3 text-[12px] text-[var(--ft-bg)] hover:opacity-85 disabled:opacity-50"
                        >
                          {t.exploreCta}
                        </button>
                        <Link
                          href={`/feel/${item.slug}`}
                          className="flex min-h-[44px] items-center justify-center border-l-[var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[12px] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)]"
                        >
                          {t.postcardCta}
                        </Link>
                        {onOpenExport ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void loadPlate(item.slug, 'export')}
                            className="min-h-[44px] border-l-[var(--ft-hairline-width)] border-[var(--ft-hairline)] bg-[var(--ft-bg)] px-3 text-[12px] text-[var(--ft-fg)] hover:bg-[var(--ft-surface-inset)] disabled:opacity-50"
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
