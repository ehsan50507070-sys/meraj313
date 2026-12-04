import {
  Globe,
  Heart,
  KeyRound,
  LogOut,
  Menu,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { StaticPage } from '../../core/domain/layout';
import { resolveThemeKey, type ThemeKey } from '../../core/services/themeService';
import { envConfig } from '../../infrastructure/config/envConfig';
import { canAccessAdminPanel } from '../admin/adminNavConfig';
import { useAuth } from '../auth/AuthContext';
import { HeaderSearchBox } from '../components/HeaderSearchBox';
import { NewsTickerBar } from '../components/NewsTickerBar';
import { TopicMegaMenu, TopicMobileAccordion } from '../components/TopicMegaMenu';
import { useAge } from '../context/AgeContext';
import { useLocale } from '../context/LocaleContext';
import { formatNumber } from '../resources/formatters';
import type { ResourceKey } from '../resources/fa';
import { t } from '../resources/i18n';
import { navigateToHash } from '../router/HashRouter';
import { appContainer } from '../services/appContainer';
import { Alert, Button } from '../components/ui';

export interface MainLayoutProps {
  currentRoute: string;
  children: ReactNode;
  syncThemeToHash?: boolean;
}

function getThemeNameKey(theme: ThemeKey): ResourceKey {
  switch (theme) {
    case 'playful':
      return 'theme.playful.name';
    case 'modern':
      return 'theme.modern.name';
    case 'editorial':
    default:
      return 'theme.editorial.name';
  }
}

export function MainLayout({
  currentRoute,
  children,
}: MainLayoutProps) {
  const {
    currentUser,
    siteTitle,
    siteSubtitle,
    isContentRequestsEnabled,
    isFilmsEnabled,
    isBooksEnabled,
    isGamesEnabled,
    logout,
    refreshAuthState,
  } = useAuth();
  const {
    effectiveAgeGroup,
    lastSwitchNotice,
    clearLastSwitchNotice,
    openWelcomeGateway,
  } = useAge();
  const { language, setLanguage } = useLocale();
  const [personalizationState, setPersonalizationState] = useState<{
    globalEnabled: boolean;
    userEnabled: boolean;
    effectiveEnabled: boolean;
  }>({
    globalEnabled: true,
    userEnabled: true,
    effectiveEnabled: true,
  });
  const [isTogglingPersonalization, setIsTogglingPersonalization] = useState(false);
  const [favoritesCount, setFavoritesCount] = useState(0);
  const [footerPages, setFooterPages] = useState<StaticPage[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  useEffect(() => {
    if (lastSwitchNotice && effectiveAgeGroup) {
      const themeName = t(getThemeNameKey(resolveThemeKey(effectiveAgeGroup.themeKey)));
      setNoticeMessage(
        t('ageGate.switchedNotice', {
          name: effectiveAgeGroup.name,
          theme: themeName,
        }),
      );
      clearLastSwitchNotice();
    }
  }, [lastSwitchNotice, effectiveAgeGroup, clearLastSwitchNotice]);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [currentRoute]);

  const normalizedPath = currentRoute.split('?')[0].replace(/^#/, '') || '/';
  const isContentBankActive =
    normalizedPath === '/content' || normalizedPath.startsWith('/content/');
  const isFilmsActive =
    normalizedPath === '/films' || normalizedPath.startsWith('/films/');
  const isBooksActive =
    normalizedPath === '/books' || normalizedPath.startsWith('/books/');
  const isGamesActive =
    normalizedPath === '/games' || normalizedPath.startsWith('/games/');
  const isRequestsActive = normalizedPath === '/requests';

  useEffect(() => {
    let active = true;

    const refreshFavoritesCount = async () => {
      if (!currentUser || !currentUser.isActive) {
        if (active) {
          setFavoritesCount(0);
        }
        return;
      }
      await appContainer.ensureInitializedAtStartup();
      const count = await appContainer.interactionService.countUserBookmarksAsync(
        currentUser,
        effectiveAgeGroup,
      );
      if (active) {
        setFavoritesCount(count);
      }
    };

    void refreshFavoritesCount();

    const handleBookmarksChanged = () => {
      void refreshFavoritesCount();
    };
    window.addEventListener('meraj:bookmarks-changed', handleBookmarksChanged);
    return () => {
      active = false;
      window.removeEventListener('meraj:bookmarks-changed', handleBookmarksChanged);
    };
  }, [currentUser, effectiveAgeGroup, currentRoute]);

  useEffect(() => {
    let active = true;

    const loadFooterPages = async () => {
      await appContainer.ensureInitializedAtStartup();
      const pages = await appContainer.layoutManagementService.listFooterStaticPages();
      if (active) {
        setFooterPages(pages);
      }
    };

    void loadFooterPages();

    const handleFooterChanged = () => {
      void loadFooterPages();
    };
    window.addEventListener('meraj:footer-pages-changed', handleFooterChanged);
    return () => {
      active = false;
      window.removeEventListener('meraj:footer-pages-changed', handleFooterChanged);
    };
  }, [currentRoute]);

  useEffect(() => {
    let active = true;

    const refreshPersonalization = async () => {
      await appContainer.ensureInitializedAtStartup();
      const status =
        await appContainer.personalizationService.getPersonalizationStatusAsync(
          currentUser,
        );
      if (active) {
        setPersonalizationState({
          globalEnabled: status.globalEnabled,
          userEnabled: status.userEnabled,
          effectiveEnabled: status.effectiveEnabled,
        });
      }
    };

    void refreshPersonalization();

    const handlePersonalizationChanged = () => {
      void refreshPersonalization();
    };
    window.addEventListener(
      'meraj:personalization-changed',
      handlePersonalizationChanged,
    );
    return () => {
      active = false;
      window.removeEventListener(
        'meraj:personalization-changed',
        handlePersonalizationChanged,
      );
    };
  }, [currentUser, currentRoute]);

  const handleTogglePersonalization = async () => {
    if (isTogglingPersonalization) {
      return;
    }
    if (!personalizationState.globalEnabled) {
      setNoticeMessage(t('layout.header.personalizeDisabledByAdmin'));
      return;
    }

    setIsTogglingPersonalization(true);
    try {
      const nextDesired = !personalizationState.userEnabled;
      const res =
        await appContainer.personalizationService.setUserPersonalizationEnabledAsync(
          currentUser,
          nextDesired,
        );
      if (res.ok) {
        setPersonalizationState((prev) => ({
          ...prev,
          userEnabled: nextDesired,
          effectiveEnabled: res.effectiveEnabled,
        }));
        if (currentUser) {
          await refreshAuthState();
        }
        setNoticeMessage(
          res.effectiveEnabled
            ? t('layout.header.personalizeToggledOn')
            : t('layout.header.personalizeToggledOff'),
        );
        window.dispatchEvent(new CustomEvent('meraj:personalization-changed'));
      }
    } finally {
      setIsTogglingPersonalization(false);
    }
  };

  const handleOpenFavorites = () => {
    if (currentUser && currentUser.isActive) {
      navigateToHash('/account/profile?tab=bookmarks');
    } else {
      navigateToHash(
        `/account/login?returnUrl=${encodeURIComponent('#/account/profile?tab=bookmarks')}`,
      );
    }
  };

  const isRtl = language === 'fa';

  return (
    <div className="w-full max-w-full min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)] overflow-x-hidden">
      {/* Stage 26: Full-width Urgent News Ticker directly above sticky Header */}
      <NewsTickerBar currentRoute={currentRoute} />

      {/* Sticky Top Header with clean backdrop blur & strict zero overflow across mobile, tablet, and laptop */}
      <header className="sticky top-0 z-40 w-full max-w-full bg-[var(--color-header-bg)] backdrop-blur-md border-b border-[var(--color-border)]">
        <div className="w-full max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 h-14 sm:h-16 md:h-auto md:min-h-[68px] md:py-2.5 flex flex-nowrap md:flex-wrap items-center justify-between gap-1.5 sm:gap-3 md:gap-x-4 md:gap-y-2.5 min-w-0">
          {/* Start (RTL Right): Mobile Drawer Trigger + Brand Name */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={t('layout.header.menuToggleAria')}
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-[var(--radius-control)] text-[var(--color-text)] hover:bg-[var(--color-surface-alt)] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>

            <a
              href="#/"
              className="text-sm sm:text-lg font-bold tracking-tight text-[var(--color-text)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--color-primary)] rounded-sm"
            >
              {siteTitle || t('app.name')}
            </a>
          </div>

          {/* Center: Live Autocomplete Search Input (Desktop md+) */}
          <HeaderSearchBox
            currentRoute={currentRoute}
            inputId="header-search-input"
            className="hidden md:block flex-1 basis-[210px] min-w-[200px] md:max-w-sm lg:max-w-md"
          />

          {/* End (RTL Left): Compact Theme/Age-Persona Pill + Auth/Profile Controls (+ Desktop Utilities) */}
          <div className="flex flex-nowrap md:flex-wrap items-center justify-end gap-1 sm:gap-2 md:gap-2 shrink-0 md:shrink min-w-0">
            {/* Desktop Language Switcher (collapsed into mobile drawer on < md) */}
            <div
              role="group"
              aria-label={t('layout.header.languageSwitchAria')}
              className="hidden md:inline-flex items-center rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface-alt)] p-0.5 shrink-0"
            >
              <Globe
                className="w-3.5 h-3.5 mx-1 text-[var(--color-muted)] shrink-0"
                aria-hidden="true"
              />
              <button
                type="button"
                aria-pressed={language === 'fa'}
                onClick={() => setLanguage('fa')}
                className={`min-h-[30px] px-2 py-0.5 text-[11px] font-semibold rounded-[calc(var(--radius-control)-2px)] transition-colors whitespace-nowrap cursor-pointer ${
                  language === 'fa'
                    ? 'bg-[var(--color-primary-button)] text-[var(--color-on-primary)]'
                    : 'text-[var(--color-text)] hover:bg-[var(--color-surface)]'
                }`}
              >
                {t('layout.header.languageFaLabel')}
              </button>
              <button
                type="button"
                aria-pressed={language === 'en'}
                onClick={() => setLanguage('en')}
                className={`min-h-[30px] px-2 py-0.5 text-[11px] font-semibold rounded-[calc(var(--radius-control)-2px)] transition-colors whitespace-nowrap cursor-pointer ${
                  language === 'en'
                    ? 'bg-[var(--color-primary-button)] text-[var(--color-on-primary)]'
                    : 'text-[var(--color-text)] hover:bg-[var(--color-surface)]'
                }`}
              >
                {t('layout.header.languageEnLabel')}
              </button>
            </div>

            {/* Compact Theme/Age-Persona Quick-Switcher Pill (Opens Welcome & Persona Gateway) */}
            <button
              type="button"
              onClick={openWelcomeGateway}
              title={t('layout.header.welcomeGatewayAction')}
              aria-label={t('layout.header.welcomeGatewayAction')}
              className="inline-flex items-center gap-1 min-h-[34px] sm:min-h-[38px] px-2 sm:px-3 py-1 text-xs sm:text-sm font-semibold rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface-alt)] text-[var(--color-text)] hover:border-[var(--color-primary)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer"
            >
              <Sparkles
                className="w-3.5 h-3.5 shrink-0 text-[var(--color-primary)]"
                aria-hidden="true"
              />
              <span className="max-w-[68px] sm:max-w-none truncate">
                {effectiveAgeGroup
                  ? effectiveAgeGroup.name
                  : t('ageGate.headerUnselectedLabel')}
              </span>
            </button>

            {/* Desktop Personalization Toggle (also available in mobile drawer) */}
            <button
              type="button"
              role="switch"
              aria-checked={personalizationState.effectiveEnabled}
              aria-label={t('layout.header.personalizeToggleAria')}
              disabled={!personalizationState.globalEnabled || isTogglingPersonalization}
              title={
                !personalizationState.globalEnabled
                  ? t('layout.header.personalizeDisabledByAdmin')
                  : t('layout.header.personalizeToggleAria')
              }
              onClick={() => void handleTogglePersonalization()}
              className={`hidden xl:inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-[var(--radius-control)] border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer ${
                !personalizationState.globalEnabled
                  ? 'bg-[var(--color-surface-alt)] text-[var(--color-muted)] border-[var(--color-border)] opacity-60 cursor-not-allowed'
                  : personalizationState.effectiveEnabled
                    ? 'bg-[var(--color-accent)] text-[var(--color-on-accent)] border-transparent'
                    : 'bg-[var(--color-surface)] text-[var(--color-text)] border-[var(--color-border)] hover:bg-[var(--color-surface-alt)]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {!personalizationState.globalEnabled
                  ? t('layout.header.personalizeInactive')
                  : personalizationState.effectiveEnabled
                    ? t('layout.header.personalizeActive')
                    : t('layout.header.personalizeInactive')}
              </span>
            </button>

            {/* Desktop Favorites Button (also available in mobile drawer) */}
            <button
              type="button"
              onClick={handleOpenFavorites}
              aria-label={
                favoritesCount > 0
                  ? t('layout.header.favoritesCountAria', {
                      count: formatNumber(favoritesCount),
                    })
                  : t('layout.header.favoritesAriaLabel')
              }
              title={t('layout.header.favoritesAriaLabel')}
              className="hidden md:inline-flex items-center justify-center gap-1 min-w-[38px] min-h-[38px] px-2 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-alt)] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer"
            >
              <Heart
                className={`w-4 h-4 shrink-0 ${favoritesCount > 0 ? 'fill-current text-[var(--color-primary)]' : ''}`}
                aria-hidden="true"
              />
              {favoritesCount > 0 && (
                <span className="text-xs font-semibold tabular-nums-strict">
                  {formatNumber(favoritesCount)}
                </span>
              )}
            </button>

            {/* Always-Visible Compact Auth / Authenticated Profile Controls */}
            {currentUser ? (
              <div className="flex flex-nowrap md:flex-wrap items-center justify-end gap-1 sm:gap-1.5 md:gap-2 shrink-0">
                {canAccessAdminPanel(currentUser) && (
                  <button
                    type="button"
                    onClick={() => navigateToHash('/admin')}
                    className="inline-flex items-center gap-1 min-h-[34px] sm:min-h-[38px] px-2.5 py-1.5 text-xs sm:text-sm font-semibold rounded-[var(--radius-control)] bg-[var(--color-primary-button)] text-[var(--color-on-primary)] hover:bg-[var(--color-primary-hover)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('admin.brandBadge')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => navigateToHash('/account/profile')}
                  title={t('layout.header.profileAction')}
                  aria-label={t('layout.header.profileAction')}
                  className="inline-flex items-center gap-1 min-h-[34px] sm:min-h-[38px] px-2.5 py-1.5 text-xs sm:text-sm font-semibold rounded-[var(--radius-control)] bg-[var(--color-surface-alt)] border border-[var(--color-border-strong)] text-[var(--color-text)] hover:border-[var(--color-primary)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer"
                >
                  <User
                    className="w-3.5 h-3.5 text-[var(--color-primary)] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="max-w-[66px] sm:max-w-[110px] lg:max-w-[140px] truncate">
                    {currentUser.displayName}
                  </span>
                </button>

                {currentUser.passwordHash !== null && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigateToHash('/account/change-password')}
                    startIcon={<KeyRound className="w-3.5 h-3.5" />}
                    className="hidden xl:inline-flex px-2.5 whitespace-nowrap shrink-0"
                  >
                    <span>{t('layout.header.changePasswordAction')}</span>
                  </Button>
                )}

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void logout().then(() => navigateToHash('/'));
                  }}
                  aria-label={t('layout.header.logoutAction')}
                  startIcon={<LogOut className="w-3.5 h-3.5" />}
                  className="hidden md:inline-flex px-2 sm:px-2.5 whitespace-nowrap shrink-0"
                >
                  <span>{t('layout.header.logoutAction')}</span>
                </Button>
              </div>
            ) : (
              <div className="flex flex-nowrap md:flex-wrap items-center justify-end gap-1 sm:gap-1.5 md:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => navigateToHash('/account/login')}
                  className="inline-flex items-center justify-center min-h-[34px] sm:min-h-[38px] px-2.5 py-1.5 text-xs sm:text-sm font-semibold rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-alt)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer"
                >
                  {t('layout.header.loginButton')}
                </button>
                <button
                  type="button"
                  onClick={() => navigateToHash('/account/register')}
                  className="inline-flex items-center justify-center min-h-[34px] sm:min-h-[38px] px-2.5 py-1.5 text-xs sm:text-sm font-semibold rounded-[var(--radius-control)] bg-[var(--color-primary-button)] text-[var(--color-on-primary)] hover:bg-[var(--color-primary-hover)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-primary)] cursor-pointer"
                >
                  {t('layout.header.registerButton')}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Secondary Navbar (non-sticky so mobile sticky height remains compact) */}
      <nav
        aria-label={t('layout.nav.categoriesButton')}
        className="bg-[var(--color-surface)] border-b border-[var(--color-border)]"
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          {/* Desktop / Tablet Nav Row (wraps gracefully on 768px-1440px without overlap) */}
          <div className="hidden md:flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 min-h-[44px] py-2.5">
            <div className="flex flex-wrap items-center gap-x-4 lg:gap-x-5 gap-y-2 min-w-0 flex-1">
              {/* Live Topics Mega Menu */}
              <TopicMegaMenu />

              <div className="flex flex-wrap items-center gap-x-4 lg:gap-x-5 gap-y-1.5 text-xs lg:text-sm">
                <a
                  href="#/"
                  className={`whitespace-nowrap shrink-0 py-1 hover:underline underline-offset-4 transition-colors ${
                    normalizedPath === '/'
                      ? 'font-bold text-[var(--color-text)] underline'
                      : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {t('layout.nav.home')}
                </a>

                <a
                  href="#/content"
                  className={`whitespace-nowrap shrink-0 py-1 hover:underline underline-offset-4 transition-colors ${
                    isContentBankActive
                      ? 'font-bold text-[var(--color-text)] underline'
                      : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {t('layout.nav.contentBank')}
                </a>

                {isFilmsEnabled && (
                  <a
                    href="#/films"
                    className={`whitespace-nowrap shrink-0 py-1 hover:underline underline-offset-4 transition-colors ${
                      isFilmsActive
                        ? 'font-bold text-[var(--color-text)] underline'
                        : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {t('layout.nav.films')}
                  </a>
                )}

                {isBooksEnabled && (
                  <a
                    href="#/books"
                    className={`whitespace-nowrap shrink-0 py-1 hover:underline underline-offset-4 transition-colors ${
                      isBooksActive
                        ? 'font-bold text-[var(--color-text)] underline'
                        : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {t('layout.nav.books')}
                  </a>
                )}

                {isGamesEnabled && (
                  <a
                    href="#/games"
                    className={`whitespace-nowrap shrink-0 py-1 hover:underline underline-offset-4 transition-colors ${
                      isGamesActive
                        ? 'font-bold text-[var(--color-text)] underline'
                        : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {t('layout.nav.games')}
                  </a>
                )}

                {isContentRequestsEnabled && (
                  <a
                    href="#/requests"
                    className={`whitespace-nowrap shrink-0 py-1 hover:underline underline-offset-4 transition-colors ${
                      isRequestsActive
                        ? 'font-bold text-[var(--color-text)] underline'
                        : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {t('layout.nav.requests')}
                  </a>
                )}

                <a
                  href="#/health"
                  className={`whitespace-nowrap shrink-0 py-1 hover:underline underline-offset-4 transition-colors ${
                    normalizedPath === '/health'
                      ? 'font-bold text-[var(--color-text)] underline'
                      : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {t('layout.nav.health')}
                </a>

                {envConfig.isDevPreview && (
                  <a
                    href="#/dev/components"
                    className={`whitespace-nowrap shrink-0 py-1 hover:underline underline-offset-4 transition-colors ${
                      normalizedPath === '/dev/components'
                        ? 'font-bold text-[var(--color-text)] underline'
                        : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
                    }`}
                  >
                    {t('layout.nav.devComponents')}
                  </a>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={openWelcomeGateway}
              className="inline-flex items-center gap-1.5 py-1.5 px-2.5 rounded-[var(--radius-control)] text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-surface-alt)] hover:underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('layout.header.welcomeGatewayAction')}</span>
            </button>
          </div>

          {/* Mobile Live Search Bar (secondary links live in the RTL slide-over drawer) */}
          <div className="md:hidden py-2">
            <HeaderSearchBox
              currentRoute={currentRoute}
              inputId="mobile-search-input"
              onNavigate={() => setMobileMenuOpen(false)}
            />
          </div>
        </div>
      </nav>

      {/* Smooth RTL-Friendly Mobile Slide-Over Navigation Drawer (< md / 768px) */}
      <div
        id="mobile-nav-drawer"
        aria-hidden={!mobileMenuOpen}
        className={`md:hidden fixed inset-0 z-50 transition-opacity duration-200 ${
          mobileMenuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Dimmed Backdrop */}
        <div
          className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
          onClick={() => setMobileMenuOpen(false)}
        />

        {/* Slide-Over Panel (slides from right in RTL, left in LTR) */}
        <aside
          role="dialog"
          aria-modal="true"
          aria-label={t('layout.drawer.title')}
          className={`absolute inset-y-0 ${
            isRtl ? 'right-0 border-l' : 'left-0 border-r'
          } w-[84vw] max-w-[320px] bg-[var(--color-surface)] border-[var(--color-border)] shadow-[var(--shadow-modal)] flex flex-col transition-transform duration-200 ease-out ${
            mobileMenuOpen
              ? 'translate-x-0'
              : isRtl
                ? 'translate-x-full'
                : '-translate-x-full'
          }`}
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between gap-2 px-4 h-14 border-b border-[var(--color-border)] shrink-0">
            <span className="text-sm font-bold text-[var(--color-text)] truncate">
              {siteTitle || t('layout.drawer.title')}
            </span>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label={t('layout.drawer.closeAria')}
              className="inline-flex items-center justify-center w-10 h-10 rounded-[var(--radius-control)] text-[var(--color-text)] hover:bg-[var(--color-surface-alt)] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Drawer Body */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
            {/* Primary Navigation Links */}
            <div className="space-y-1">
              <p className="px-2 text-[11px] font-semibold text-[var(--color-muted)] uppercase tracking-wide">
                {t('layout.drawer.navigationTitle')}
              </p>
              <div className="flex flex-col gap-0.5 text-sm">
                <a
                  href="#/"
                  onClick={() => setMobileMenuOpen(false)}
                  className={`min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center transition-colors ${
                    normalizedPath === '/'
                      ? 'bg-[var(--color-surface-alt)] font-bold text-[var(--color-primary)]'
                      : 'text-[var(--color-text)] hover:bg-[var(--color-surface-alt)]'
                  }`}
                >
                  {t('layout.nav.home')}
                </a>
                <a
                  href="#/content"
                  onClick={() => setMobileMenuOpen(false)}
                  className={`min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center transition-colors ${
                    isContentBankActive
                      ? 'bg-[var(--color-surface-alt)] font-bold text-[var(--color-primary)]'
                      : 'text-[var(--color-text)] hover:bg-[var(--color-surface-alt)]'
                  }`}
                >
                  {t('layout.nav.contentBank')}
                </a>
                {isFilmsEnabled && (
                  <a
                    href="#/films"
                    onClick={() => setMobileMenuOpen(false)}
                    className={`min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center transition-colors ${
                      isFilmsActive
                        ? 'bg-[var(--color-surface-alt)] font-bold text-[var(--color-primary)]'
                        : 'text-[var(--color-text)] hover:bg-[var(--color-surface-alt)]'
                    }`}
                  >
                    {t('layout.nav.films')}
                  </a>
                )}
                {isBooksEnabled && (
                  <a
                    href="#/books"
                    onClick={() => setMobileMenuOpen(false)}
                    className={`min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center transition-colors ${
                      isBooksActive
                        ? 'bg-[var(--color-surface-alt)] font-bold text-[var(--color-primary)]'
                        : 'text-[var(--color-text)] hover:bg-[var(--color-surface-alt)]'
                    }`}
                  >
                    {t('layout.nav.books')}
                  </a>
                )}
                {isGamesEnabled && (
                  <a
                    href="#/games"
                    onClick={() => setMobileMenuOpen(false)}
                    className={`min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center transition-colors ${
                      isGamesActive
                        ? 'bg-[var(--color-surface-alt)] font-bold text-[var(--color-primary)]'
                        : 'text-[var(--color-text)] hover:bg-[var(--color-surface-alt)]'
                    }`}
                  >
                    {t('layout.nav.games')}
                  </a>
                )}
                {isContentRequestsEnabled && (
                  <a
                    href="#/requests"
                    onClick={() => setMobileMenuOpen(false)}
                    className={`min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center transition-colors ${
                      isRequestsActive
                        ? 'bg-[var(--color-surface-alt)] font-bold text-[var(--color-primary)]'
                        : 'text-[var(--color-text)] hover:bg-[var(--color-surface-alt)]'
                    }`}
                  >
                    {t('layout.nav.requests')}
                  </a>
                )}
                <a
                  href="#/health"
                  onClick={() => setMobileMenuOpen(false)}
                  className={`min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center transition-colors ${
                    normalizedPath === '/health'
                      ? 'bg-[var(--color-surface-alt)] font-bold text-[var(--color-primary)]'
                      : 'text-[var(--color-text)] hover:bg-[var(--color-surface-alt)]'
                  }`}
                >
                  {t('layout.nav.health')}
                </a>
                {envConfig.isDevPreview && (
                  <a
                    href="#/dev/components"
                    onClick={() => setMobileMenuOpen(false)}
                    className={`min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center transition-colors ${
                      normalizedPath === '/dev/components'
                        ? 'bg-[var(--color-surface-alt)] font-bold text-[var(--color-primary)]'
                        : 'text-[var(--color-text)] hover:bg-[var(--color-surface-alt)]'
                    }`}
                  >
                    {t('layout.nav.devComponents')}
                  </a>
                )}
                {canAccessAdminPanel(currentUser) && (
                  <a
                    href="#/admin"
                    onClick={() => setMobileMenuOpen(false)}
                    className="min-h-[44px] px-3 rounded-[var(--radius-control)] flex items-center gap-2 font-bold text-[var(--color-primary)] bg-[var(--color-surface-alt)] hover:opacity-90 transition-opacity"
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{t('admin.brandBadge')}</span>
                  </a>
                )}
              </div>
            </div>

            {/* Topic Tree Accordion */}
            <div className="pt-3 border-t border-[var(--color-border)]">
              <TopicMobileAccordion onNavigate={() => setMobileMenuOpen(false)} />
            </div>

            {/* Preferences & Secondary Utilities */}
            <div className="pt-3 border-t border-[var(--color-border)] space-y-2.5">
              <p className="px-2 text-[11px] font-semibold text-[var(--color-muted)] uppercase tracking-wide">
                {t('layout.drawer.preferencesTitle')}
              </p>

              {/* Language Switcher */}
              <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-[var(--radius-control)] bg-[var(--color-surface-alt)]">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-text)]">
                  <Globe className="w-4 h-4 text-[var(--color-muted)]" aria-hidden="true" />
                  <span>{t('layout.header.languageSwitchAria')}</span>
                </span>
                <div className="inline-flex items-center rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-0.5">
                  <button
                    type="button"
                    aria-pressed={language === 'fa'}
                    onClick={() => setLanguage('fa')}
                    className={`min-h-[30px] px-2.5 py-0.5 text-xs font-semibold rounded-[calc(var(--radius-control)-2px)] transition-colors cursor-pointer ${
                      language === 'fa'
                        ? 'bg-[var(--color-primary-button)] text-[var(--color-on-primary)]'
                        : 'text-[var(--color-text)]'
                    }`}
                  >
                    {t('layout.header.languageFaLabel')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={language === 'en'}
                    onClick={() => setLanguage('en')}
                    className={`min-h-[30px] px-2.5 py-0.5 text-xs font-semibold rounded-[calc(var(--radius-control)-2px)] transition-colors cursor-pointer ${
                      language === 'en'
                        ? 'bg-[var(--color-primary-button)] text-[var(--color-on-primary)]'
                        : 'text-[var(--color-text)]'
                    }`}
                  >
                    {t('layout.header.languageEnLabel')}
                  </button>
                </div>
              </div>

              {/* Theme & Age Persona Quick-Switcher */}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openWelcomeGateway();
                }}
                className="w-full min-h-[44px] px-3 rounded-[var(--radius-control)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] flex items-center justify-between gap-2 text-xs font-semibold hover:bg-[var(--color-surface-alt)] transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
                  <span>{t('layout.header.welcomeGatewayAction')}</span>
                </span>
                <span className="text-[var(--color-primary)]">
                  {effectiveAgeGroup?.name ?? t('ageGate.headerUnselectedLabel')}
                </span>
              </button>

              {/* Favorites */}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleOpenFavorites();
                }}
                className="w-full min-h-[44px] px-3 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] flex items-center justify-between gap-2 text-xs font-semibold hover:bg-[var(--color-surface-alt)] transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Heart
                    className={`w-4 h-4 shrink-0 ${favoritesCount > 0 ? 'fill-current text-[var(--color-primary)]' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{t('layout.header.favoritesAriaLabel')}</span>
                </span>
                {favoritesCount > 0 && (
                  <span className="text-xs font-bold tabular-nums-strict text-[var(--color-primary)]">
                    {formatNumber(favoritesCount)}
                  </span>
                )}
              </button>

              {/* Personalization Toggle */}
              <button
                type="button"
                role="switch"
                aria-checked={personalizationState.effectiveEnabled}
                aria-label={t('layout.header.personalizeToggleAria')}
                disabled={!personalizationState.globalEnabled || isTogglingPersonalization}
                onClick={() => void handleTogglePersonalization()}
                className={`w-full min-h-[44px] px-3 text-xs font-semibold rounded-[var(--radius-control)] border flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  !personalizationState.globalEnabled
                    ? 'bg-[var(--color-surface-alt)] text-[var(--color-muted)] border-[var(--color-border)] opacity-60 cursor-not-allowed'
                    : personalizationState.effectiveEnabled
                      ? 'bg-[var(--color-accent)] text-[var(--color-on-accent)] border-transparent'
                      : 'bg-[var(--color-surface)] text-[var(--color-text)] border-[var(--color-border)]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {!personalizationState.globalEnabled
                      ? t('layout.header.personalizeDisabledByAdmin')
                      : personalizationState.effectiveEnabled
                        ? t('layout.header.personalizeActive')
                        : t('layout.header.personalizeInactive')}
                  </span>
                </span>
              </button>
            </div>

            {/* Account Section */}
            <div className="pt-3 border-t border-[var(--color-border)] space-y-2">
              <p className="px-2 text-[11px] font-semibold text-[var(--color-muted)] uppercase tracking-wide">
                {t('layout.drawer.accountTitle')}
              </p>
              {currentUser ? (
                <div className="flex flex-col gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigateToHash('/account/profile');
                    }}
                    startIcon={<User className="w-4 h-4" />}
                    className="w-full justify-center min-h-[42px]"
                  >
                    {currentUser.displayName} — {t('layout.header.profileAction')}
                  </Button>
                  {currentUser.passwordHash !== null && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        navigateToHash('/account/change-password');
                      }}
                      startIcon={<KeyRound className="w-4 h-4" />}
                      className="w-full justify-center min-h-[42px]"
                    >
                      {t('layout.header.changePasswordAction')}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      void logout().then(() => navigateToHash('/'));
                    }}
                    startIcon={<LogOut className="w-4 h-4" />}
                    className="w-full justify-center min-h-[42px]"
                  >
                    {t('layout.header.logoutAction')}
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigateToHash('/account/login');
                    }}
                    className="w-full justify-center min-h-[42px]"
                  >
                    {t('layout.header.loginButton')}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigateToHash('/account/register');
                    }}
                    className="w-full justify-center min-h-[42px]"
                  >
                    {t('layout.header.registerButton')}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Optional Sample Notice Banner */}
      {noticeMessage && (
        <div className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 pt-4">
          <Alert
            variant="info"
            title={t('layout.nav.sampleNoticeTitle')}
            message={noticeMessage}
            onDismiss={() => setNoticeMessage(null)}
          />
        </div>
      )}

      {/* Experimental English Notice Strip */}
      {language === 'en' && (
        <div className="bg-[var(--color-info-bg)] border-b border-[var(--color-info-border)] text-[var(--color-info-text)] text-xs py-1.5 px-3 sm:px-6">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('layout.header.languageExperimentalNotice')}</span>
            </span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full">{children}</main>

      {/* 3-Column Footer */}
      <footer className="mt-12 bg-[var(--color-surface)] border-t border-[var(--color-border)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {/* Column 1: Site Title, Subtitle & Intro */}
            <div className="space-y-2.5">
              <h2 className="text-base font-bold text-[var(--color-text)]">
                {siteTitle || t('app.name')}
              </h2>
              <p className="text-xs font-semibold text-[var(--color-primary)]">
                {siteSubtitle || t('app.subtitle')}
              </p>
              <p className="text-xs sm:text-sm text-[var(--color-muted)] leading-relaxed">
                {t('layout.footer.studioDesc')}
              </p>
            </div>

            {/* Column 2: Quick Access */}
            <div className="space-y-2.5">
              <h2 className="text-sm font-semibold text-[var(--color-text)]">
                {t('layout.footer.quickAccessTitle')}
              </h2>
              <ul className="space-y-2 text-xs sm:text-sm text-[var(--color-muted)]">
                <li>
                  <a href="#/" className="hover:text-[var(--color-text)] hover:underline underline-offset-4">
                    {t('layout.footer.linkHome')}
                  </a>
                </li>
                <li>
                  <a href="#/content" className="hover:text-[var(--color-text)] hover:underline underline-offset-4">
                    {t('layout.footer.linkContentBank')}
                  </a>
                </li>
                {isFilmsEnabled && (
                  <li>
                    <a href="#/films" className="hover:text-[var(--color-text)] hover:underline underline-offset-4">
                      {t('layout.footer.linkFilms')}
                    </a>
                  </li>
                )}
                {isBooksEnabled && (
                  <li>
                    <a href="#/books" className="hover:text-[var(--color-text)] hover:underline underline-offset-4">
                      {t('layout.footer.linkBooks')}
                    </a>
                  </li>
                )}
                {isGamesEnabled && (
                  <li>
                    <a href="#/games" className="hover:text-[var(--color-text)] hover:underline underline-offset-4">
                      {t('layout.footer.linkGames')}
                    </a>
                  </li>
                )}
                {isContentRequestsEnabled && (
                  <li>
                    <a href="#/requests" className="hover:text-[var(--color-text)] hover:underline underline-offset-4">
                      {t('layout.footer.linkRequests')}
                    </a>
                  </li>
                )}
                <li>
                  <a
                    href={currentUser ? '#/account/profile' : '#/account/login'}
                    className="hover:text-[var(--color-text)] hover:underline underline-offset-4"
                  >
                    {currentUser ? t('layout.footer.linkProfile') : t('layout.footer.linkAccount')}
                  </a>
                </li>
                <li>
                  <a href="#/health" className="hover:text-[var(--color-text)] hover:underline underline-offset-4">
                    {t('layout.footer.linkHealth')}
                  </a>
                </li>
                {envConfig.isDevPreview && (
                  <li>
                    <a
                      href="#/dev/components"
                      className="hover:text-[var(--color-text)] hover:underline underline-offset-4"
                    >
                      {t('layout.footer.linkComponents')}
                    </a>
                  </li>
                )}
              </ul>
            </div>

            {/* Column 3: Dynamic Help & Static Pages */}
            <div className="space-y-2.5">
              <h2 className="text-sm font-semibold text-[var(--color-text)]">
                {t('layout.footer.supportTitle')}
              </h2>
              {footerPages.length === 0 ? (
                <p className="text-xs text-[var(--color-muted)]">
                  {t('layout.footer.noStaticPages')}
                </p>
              ) : (
                <ul className="space-y-2 text-xs sm:text-sm text-[var(--color-muted)]">
                  {footerPages.map((page) => (
                    <li key={page.id}>
                      <a
                        href={`#/p/${encodeURIComponent(page.slug)}`}
                        className="hover:text-[var(--color-text)] hover:underline underline-offset-4"
                      >
                        {page.title}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="mt-8 pt-5 border-t border-[var(--color-border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted)]">
            <span>{t('app.footerNote')}</span>
            <span dir="ltr" className="font-mono">
              {currentRoute}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
