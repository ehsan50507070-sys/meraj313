import {
  ArrowLeft,
  BookOpen,
  Check,
  Compass,
  LogIn,
  ShieldCheck,
  Smile,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AgeGroup } from '../../core/domain/taxonomy';
import { resolveThemeKey, type ThemeKey } from '../../core/services/themeService';
import defaultStudioBackdrop from '../../assets/images/rassam_studio_backdrop_1796406723220.jpg';
import { canAccessAdminPanel } from '../admin/adminNavConfig';
import { useAuth } from '../auth/AuthContext';
import { useAge } from '../context/AgeContext';
import { t } from '../resources/i18n';
import { navigateToHash } from '../router/HashRouter';

interface PersonaCardVisual {
  themeKey: ThemeKey;
  titleKey: 'welcomeGateway.card.child.title' | 'welcomeGateway.card.teen.title' | 'welcomeGateway.card.adult.title';
  descKey: 'welcomeGateway.card.child.desc' | 'welcomeGateway.card.teen.desc' | 'welcomeGateway.card.adult.desc';
  swatches: readonly [string, string, string];
  ringAccent: string;
  badgeBg: string;
  iconBg: string;
}

function getPersonaVisual(group: AgeGroup): PersonaCardVisual {
  const themeKey = resolveThemeKey(group.themeKey);
  switch (themeKey) {
    case 'playful':
      return {
        themeKey,
        titleKey: 'welcomeGateway.card.child.title',
        descKey: 'welcomeGateway.card.child.desc',
        swatches: ['#F97316', '#FBBF24', '#14B8A6'],
        ringAccent: 'hover:border-amber-300/80 hover:bg-amber-400/10',
        badgeBg: 'bg-amber-400/20 text-amber-200 border-amber-300/40',
        iconBg: 'bg-amber-400/20 text-amber-300 border-amber-300/35',
      };
    case 'modern':
      return {
        themeKey,
        titleKey: 'welcomeGateway.card.teen.title',
        descKey: 'welcomeGateway.card.teen.desc',
        swatches: ['#38BDF8', '#818CF8', '#0F172A'],
        ringAccent: 'hover:border-sky-300/80 hover:bg-sky-400/10',
        badgeBg: 'bg-sky-400/20 text-sky-200 border-sky-300/40',
        iconBg: 'bg-sky-400/20 text-sky-300 border-sky-300/35',
      };
    case 'editorial':
    default:
      return {
        themeKey: 'editorial',
        titleKey: 'welcomeGateway.card.adult.title',
        descKey: 'welcomeGateway.card.adult.desc',
        swatches: ['#D4A34A', '#E7E0D3', '#1E3A5F'],
        ringAccent: 'hover:border-amber-200/75 hover:bg-amber-100/10',
        badgeBg: 'bg-amber-200/20 text-amber-100 border-amber-200/40',
        iconBg: 'bg-amber-200/15 text-amber-200 border-amber-200/35',
      };
  }
}

function PersonaIcon({ themeKey }: { themeKey: ThemeKey }) {
  switch (themeKey) {
    case 'playful':
      return <Smile className="w-6 h-6" aria-hidden="true" />;
    case 'modern':
      return <Compass className="w-6 h-6" aria-hidden="true" />;
    case 'editorial':
    default:
      return <BookOpen className="w-6 h-6" aria-hidden="true" />;
  }
}

export function WelcomeGatewayScreen() {
  const { currentUser, siteTitle, siteSubtitle, welcomeBackgroundUrl } = useAuth();
  const {
    activeAgeGroups,
    effectiveAgeGroup,
    isAgeReady,
    isWelcomeGatewayOpen,
    selectAgeGroup,
    closeWelcomeGateway,
  } = useAge();

  const [selectingId, setSelectingId] = useState<number | null>(null);
  const [customImageFailed, setCustomImageFailed] = useState(false);
  const [defaultImageFailed, setDefaultImageFailed] = useState(false);

  useEffect(() => {
    setCustomImageFailed(false);
  }, [welcomeBackgroundUrl]);

  useEffect(() => {
    if (!isWelcomeGatewayOpen) {
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeWelcomeGateway();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isWelcomeGatewayOpen, closeWelcomeGateway]);

  if (!isWelcomeGatewayOpen || !isAgeReady) {
    return null;
  }

  const trimmedCustomBg = (welcomeBackgroundUrl ?? '').trim();
  const useCustomBg = trimmedCustomBg.length > 0 && !customImageFailed;
  const activeBgSrc = useCustomBg
    ? trimmedCustomBg
    : !defaultImageFailed
      ? defaultStudioBackdrop
      : null;

  const isAdminCapable = canAccessAdminPanel(currentUser);

  const handleSelectPersona = async (group: AgeGroup) => {
    setSelectingId(group.id);
    try {
      await selectAgeGroup(group.id);
      closeWelcomeGateway();
    } finally {
      setSelectingId(null);
    }
  };

  const handleOpenLoginOrAdmin = () => {
    closeWelcomeGateway();
    if (isAdminCapable) {
      navigateToHash('/admin');
    } else {
      navigateToHash('/account/login');
    }
  };

  const handleContinueDirectly = () => {
    closeWelcomeGateway();
  };

  // Prefer the 3 canonical personas (Child, Teen, Adult) sorted by sortOrder
  const personaGroups = [...activeAgeGroups].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.id - b.id,
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rassam-welcome-gateway-heading"
      className="fixed inset-0 z-50 overflow-y-auto bg-[#071122] text-slate-50"
    >
      {/* Layered Artistic Studio Background */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {/* Base Nocturnal Persian Studio Gradient */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 20% 15%, rgba(212, 163, 74, 0.22), transparent 48%), radial-gradient(circle at 82% 78%, rgba(20, 83, 125, 0.42), transparent 54%), linear-gradient(155deg, #071122 0%, #0D1D38 48%, #091326 100%)',
          }}
        />

        {/* High-Resolution Default Studio Wallpaper or Custom SuperAdmin Background */}
        {activeBgSrc && (
          <img
            src={activeBgSrc}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => {
              if (useCustomBg) {
                setCustomImageFailed(true);
              } else {
                setDefaultImageFailed(true);
              }
            }}
            className="absolute inset-0 w-full h-full object-cover opacity-55 transition-opacity duration-300"
          />
        )}

        {/* Subtle Persian Geometric Star-Lattice (Girih) SVG Motif */}
        <svg
          className="absolute inset-0 w-full h-full opacity-[0.09]"
          xmlns="http://www.w3.org/2000/svg"
          preserveAspectRatio="none"
        >
          <defs>
            <pattern
              id="rassam-girih-pattern"
              width="96"
              height="96"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M48 4 L60 36 L92 48 L60 60 L48 92 L36 60 L4 48 L36 36 Z"
                fill="none"
                stroke="#F5D08A"
                strokeWidth="0.9"
              />
              <circle cx="48" cy="48" r="14" fill="none" stroke="#F5D08A" strokeWidth="0.7" />
              <path
                d="M0 0 L96 96 M96 0 L0 96"
                stroke="#F5D08A"
                strokeWidth="0.4"
                strokeOpacity="0.45"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#rassam-girih-pattern)" />
        </svg>

        {/* Measured Contrast Scrim for WCAG AA Legibility over any Custom Background */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#060E1D]/80 via-[#081427]/65 to-[#050C18]/88" />
      </div>

      {/* Foreground Content Layout */}
      <div className="relative z-10 min-h-screen flex flex-col justify-between gap-6 md:gap-8 px-4 sm:px-6 md:px-8 lg:px-10 py-5 sm:py-7 md:py-8 max-w-6xl mx-auto">
        {/* Top Corner Bar: Brand Emblem + Direct Login / Admin Panel Action */}
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 min-h-[48px]">
          <div className="flex items-center gap-3 min-w-0 max-w-full sm:max-w-md md:max-w-lg">
            <div
              className="w-10 h-10 rounded-xl bg-amber-300/15 border border-amber-200/35 flex items-center justify-center shrink-0 shadow-sm"
              aria-hidden="true"
            >
              <svg viewBox="0 0 36 36" className="w-6 h-6 text-amber-200" fill="none">
                <path
                  d="M18 3 L31 11 V25 L18 33 L5 25 V11 Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                />
                <path
                  d="M18 9 L25 18 L18 27 L11 18 Z"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <circle cx="18" cy="18" r="2.6" fill="currentColor" />
              </svg>
            </div>
            <div className="min-w-0">
              <p className="text-base sm:text-lg font-bold tracking-tight text-white leading-tight">
                {siteTitle || t('welcomeGateway.brandName')}
              </p>
              <p className="text-[11px] sm:text-xs text-amber-100/80 mt-0.5 truncate">
                {siteSubtitle || t('welcomeGateway.brandSubtitle')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenLoginOrAdmin}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-white/10 hover:bg-white/18 text-white border border-white/25 backdrop-blur-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 cursor-pointer"
          >
            {isAdminCapable ? (
              <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
            ) : (
              <LogIn className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
            )}
            <span>
              {isAdminCapable
                ? t('welcomeGateway.adminPanelButton')
                : t('welcomeGateway.loginOrAdminButton')}
            </span>
          </button>
        </header>

        {/* Glassmorphism Centerpiece */}
        <main className="my-2 sm:my-4 md:my-6">
          <div className="rounded-3xl bg-slate-950/60 backdrop-blur-xl border border-amber-100/20 shadow-[0_24px_80px_rgba(0,0,0,0.5)] p-5 sm:p-7 md:p-8 lg:p-10 space-y-6 md:space-y-8">
            {/* Hero Title & Tagline */}
            <div className="text-center max-w-2xl lg:max-w-3xl mx-auto space-y-3 md:space-y-4">
              <div className="inline-flex flex-wrap items-center justify-center gap-2 text-xs sm:text-sm font-semibold text-amber-200 tracking-wide">
                <Sparkles className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
                <span>{siteSubtitle || t('welcomeGateway.brandSubtitle')}</span>
              </div>

              <h1
                id="rassam-welcome-gateway-heading"
                className="text-2xl sm:text-3xl md:text-[2rem] lg:text-[2.35rem] xl:text-[2.6rem] font-extrabold text-white tracking-tight leading-snug text-balance"
              >
                {t('welcomeGateway.headline')}
              </h1>

              <p className="text-sm sm:text-base md:text-[15px] lg:text-base text-slate-200/90 leading-relaxed max-w-xl lg:max-w-2xl mx-auto">
                {t('welcomeGateway.tagline')}
              </p>
            </div>

            {/* 3 Tactile Persona Cards (1-col mobile, 2-col tablet, 3-col laptop+) */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 lg:gap-6 items-stretch">
              {personaGroups.map((group) => {
                const visual = getPersonaVisual(group);
                const isSelected = effectiveAgeGroup?.id === group.id;
                const isBusy = selectingId === group.id;

                return (
                  <button
                    key={group.id}
                    type="button"
                    disabled={selectingId !== null}
                    onClick={() => void handleSelectPersona(group)}
                    className={`group relative text-right rounded-2xl border p-5 sm:p-6 flex flex-col justify-between gap-5 min-w-0 transition-all duration-200 hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 cursor-pointer ${
                      isSelected
                        ? 'bg-white/15 border-amber-300/85 shadow-[0_12px_36px_rgba(212,163,74,0.22)]'
                        : `bg-white/[0.07] border-white/15 ${visual.ringAccent}`
                    }`}
                  >
                    <div className="space-y-4">
                      {/* Top Row: Icon + Theme Color Preview Swatches */}
                      <div className="flex items-center justify-between gap-3">
                        <div
                          className={`w-12 h-12 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${visual.iconBg}`}
                        >
                          <PersonaIcon themeKey={visual.themeKey} />
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
                          {visual.swatches.map((hex) => (
                            <span
                              key={hex}
                              className="w-3.5 h-3.5 rounded-full border border-white/35 shadow-sm"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>

                      {/* Persona Title + Description */}
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                          <h2 className="text-lg sm:text-xl font-bold text-white leading-snug">
                            {group.name || t(visual.titleKey)}
                          </h2>
                          {isSelected && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border whitespace-nowrap shrink-0 ${visual.badgeBg}`}
                            >
                              <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>{t('welcomeGateway.cardSelectedBadge')}</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm text-slate-200/85 leading-relaxed max-w-prose">
                          {t(visual.descKey)}
                        </p>
                      </div>
                    </div>

                    {/* Action Footer */}
                    <div className="pt-3 border-t border-white/12 flex items-center justify-between gap-2 text-xs sm:text-sm font-semibold text-amber-200 group-hover:text-amber-100">
                      <span className="truncate">
                        {isBusy
                          ? t('ageGate.savingAction')
                          : t('welcomeGateway.cardActionLabel')}
                      </span>
                      <ArrowLeft
                        className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:-translate-x-1"
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Secondary Escape Hatch: Continue Directly */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-center justify-between gap-x-4 gap-y-3 pt-4 border-t border-white/12 text-xs sm:text-sm text-slate-300/85">
              <p className="max-w-xl text-center sm:text-start leading-relaxed">
                {t('welcomeGateway.footerHint')}
              </p>
              <button
                type="button"
                onClick={handleContinueDirectly}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold text-white/90 hover:text-white rounded-xl bg-white/8 hover:bg-white/14 border border-white/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{t('welcomeGateway.continueBrowseButton')}</span>
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>
        </main>

        {/* Quiet Studio Credit */}
        <footer className="text-center text-[11px] sm:text-xs text-slate-300/75 pb-1">
          {t('app.footerNote')}
        </footer>
      </div>
    </div>
  );
}
