import type { ResourceKey } from './fa';

/**
 * Partial experimental English translation dictionary for Stage 30.
 * Any key omitted here falls back automatically and safely to `faResources`.
 */
export const enResources: Partial<Record<ResourceKey, string>> = {
  // Brand & Global
  'app.name': 'Rassam',
  'app.subtitle': 'Rassam Studio Content Bank | Rassam313',
  'app.stageLabel': 'Stage {stage} of {total}',
  'app.footerNote': 'Rassam Studio Content Bank | Rassam313 · Age-Adaptive Platform',

  // Meta Titles
  'meta.titleFormat': '{page} | {site}',
  'meta.defaultDescription':
    'Rassam313 — age-adaptive educational content bank with curated articles, films, books, and interactive learning games.',
  'meta.title.home': 'Home',
  'meta.title.catalog': 'Content Bank',
  'meta.title.films': 'Films & Documentaries',
  'meta.title.books': 'Books',
  'meta.title.search': 'Search',
  'meta.title.requests': 'Content Requests',
  'meta.title.health': 'System Health',

  // Header & Navigation
  'layout.header.searchPlaceholder': 'Search title, topic, or keyword...',
  'layout.header.searchAriaLabel': 'Search in Rassam313',
  'layout.header.searchAction': 'Search',
  'layout.header.ageGroupLabel': 'Age Group',
  'layout.header.personalize': 'Personalization',
  'layout.header.personalizeActive': 'Personalization On',
  'layout.header.personalizeInactive': 'Personalization Off',
  'layout.header.personalizeToggleAria': 'Toggle smart personalized recommendations',
  'layout.header.favoritesAriaLabel': 'Bookmarks',
  'layout.header.favoritesLabel': 'Bookmarks',
  'layout.header.favoritesCountAria': 'My Bookmarks ({count})',
  'layout.header.accountAction': 'Login / Account',
  'layout.header.profileAction': 'My Profile',
  'layout.header.changePasswordAction': 'Change Password',
  'layout.header.logoutAction': 'Logout',
  'layout.header.menuToggleAria': 'Toggle navigation menu',
  'layout.header.languageSwitchAria': 'Switch interface language',
  'layout.header.languageFaLabel': 'فارسی',
  'layout.header.languageEnLabel': 'EN',
  'layout.header.languageExperimentalNotice':
    'Experimental English mode is active; untranslated sections safely fall back to Persian.',
  'layout.header.languageFallbackLabel': 'Automatic Persian fallback is enabled for untranslated strings.',

  'layout.nav.categoriesButton': 'Browse Topics',
  'layout.nav.home': 'Home',
  'layout.nav.contentBank': 'Content Bank',
  'layout.nav.films': 'Films & Docs',
  'layout.nav.books': 'Books',
  'layout.nav.games': 'Educational Games',
  'layout.nav.requests': 'Content Requests',
  'layout.nav.health': 'System Health',
  'layout.nav.devComponents': 'Components Lab',
  'layout.nav.sampleNoticeTitle': 'Notice',
  'layout.nav.closeNotice': 'Dismiss',

  // Footer
  'layout.footer.studioTitle': 'Rassam Studio | Rassam313',
  'layout.footer.studioDesc':
    'Rassam Studio age-adaptive Persian content bank designed for safe, fast, and accessible learning across mobile and desktop.',
  'layout.footer.quickAccessTitle': 'Quick Access',
  'layout.footer.linkHome': 'Home',
  'layout.footer.linkContentBank': 'Content Bank',
  'layout.footer.linkFilms': 'Films & Docs',
  'layout.footer.linkBooks': 'Books',
  'layout.footer.linkGames': 'Educational Games',
  'layout.footer.linkRequests': 'Content Requests',
  'layout.footer.linkAccount': 'Login / Account',
  'layout.footer.linkProfile': 'User Profile',
  'layout.footer.linkHealth': 'System Health',
  'layout.footer.linkComponents': 'Components Lab',
  'layout.footer.supportTitle': 'Guide & Policies',
  'layout.footer.noStaticPages': 'No guide pages have been published yet.',
  'layout.footer.linkAbout': 'About Us',
  'layout.footer.linkContact': 'Contact Us',
  'layout.footer.linkTerms': 'Terms of Use',
  'layout.footer.linkPrivacy': 'Privacy Policy',

  // Age Gate Header Strip
  'ageGate.headerSwitchLabel': 'Age: {name}',
  'ageGate.headerUnselectedLabel': 'Select Age Group',
  'ageGate.headerAriaLabel': 'Switch age group and adaptive theme',

  // Home Page
  'home.page.loading': 'Loading homepage slides and shelves...',
  'home.page.activeAgeStrip': 'Showing content tailored for: {age}',
  'home.page.unsetAgeStrip': 'All active age groups (Select age group)',
  'home.page.changeAgeLink': 'Change age group',
  'home.page.viewAllShelf': 'View all',
  'home.page.generalTopic': 'General',
  'home.page.trendingViewsBadge': '{count} views this week',
  'home.page.exploreCatalogButton': 'Explore Content Bank',
  'home.page.requestContentButton': 'Request Content',

  // Catalog & Filters
  'catalog.resultsCount': '{count} items found',
  'catalog.sort.label': 'Sort by:',
  'catalog.sort.latest': 'Latest',
  'catalog.sort.most_viewed': 'Most Viewed',
  'catalog.sort.most_liked': 'Most Liked',
  'catalog.filters.title': 'Filters',
  'catalog.filters.mobileButton': 'Filters',
  'catalog.filters.mobileButtonCount': 'Filters ({count})',
  'catalog.filters.clearAll': 'Clear all filters',
  'catalog.filters.section.topics': 'Topics',
  'catalog.filters.section.formats': 'Formats',
  'catalog.filters.section.tags': 'Tags',
  'catalog.filters.section.persons': 'Persons',
  'catalog.filters.section.impacts': 'Impact Level',
  'catalog.filters.section.ages': 'Target Age Group',

  // Content Formats
  'content.format.Video': 'Video',
  'content.format.Audio': 'Audio',
  'content.format.Article': 'Article',
  'content.format.Image': 'Image',
  'content.format.Pdf': 'PDF Document',
  'content.format.Presentation': 'Presentation',
  'content.format.Book': 'Book',
  'content.format.Film': 'Film',

  // Content Detail
  'contentDetail.meta.publishedAt': 'Published',
  'contentDetail.meta.viewCount': '{count} views',
  'contentDetail.meta.downloadCount': '{count} downloads',
  'contentDetail.meta.likeCount': '{count} likes',
  'contentDetail.meta.duration': '{minutes} min read / watch',
  'contentDetail.meta.impactLevel': 'Impact Level',
  'contentDetail.meta.targetAges': 'Suitable For',
  'contentDetail.meta.allAges': 'All Age Groups',
  'contentDetail.meta.backToBank': 'Back to Content Bank',
  'contentDetail.sources.title': 'Verified Sources & References',
  'contentDetail.related.title': 'Related Content',

  // Games Portal
  'games.portal.badge': 'HTML5 Educational Games Portal',
  'games.portal.exclusiveBadge': 'Rassam Studio Exclusive',
  'games.portal.title': 'Rassam Educational Games',
  'games.portal.openAction': 'Play Game',

  // Health i18n Card
  'health.card.i18n.title': 'Multilingual & Translation Coverage (fa / en)',
  'health.card.i18n.subtitle':
    'Experimental English dictionary coverage report with safe fallback to Persian',
  'health.card.i18n.activeLanguageLabel': 'Active Language',
  'health.card.i18n.totalKeysLabel': 'Total Source Keys (fa.ts)',
  'health.card.i18n.translatedKeysLabel': 'Translated Keys (en.ts)',
  'health.card.i18n.untranslatedKeysLabel': 'Untranslated Keys (Persian Fallback)',
  'health.card.i18n.coverageLabel': 'English Translation Coverage',
  'health.card.i18n.percentValue': '{percent}%',
  'health.card.i18n.toggleUntranslatedShow': 'Show {count} untranslated keys',
  'health.card.i18n.toggleUntranslatedHide': 'Hide untranslated keys',
  'health.card.i18n.downloadTxtButton': 'Download Report (.txt)',
  'health.card.i18n.downloadJsonButton': 'Download Report (.json)',
  'health.card.i18n.tableKeyHeader': 'Resource Key',
  'health.card.i18n.tableFaHeader': 'Persian Reference',

  // Responsive Header, Mobile Drawer, Upload Experience & Smart Persona Prioritization
  'layout.header.loginButton': 'Login',
  'layout.header.registerButton': 'Register',
  'layout.header.personaSwitcherAria': 'Switch visual theme and age persona',
  'layout.header.personaSwitcherShort': '{age}',
  'layout.drawer.title': 'Rassam Menu',
  'layout.drawer.closeAria': 'Close menu',
  'layout.drawer.navigationTitle': 'Navigation',
  'layout.drawer.preferencesTitle': 'Display & Preferences',
  'layout.drawer.accountTitle': 'Account',
  'layout.header.welcomeGatewayAction': 'Change Role / Welcome Screen',

  'upload.selectedFileLabel': 'Selected File',
  'upload.uploadingStatus': 'Uploading... {percent}%',
  'upload.completedStatus': 'Upload completed',
  'upload.supportedFormatsHint':
    'Supports MP4, WebM, MOV, MKV, AVI videos plus audio, images, and documents up to 500MB',
  'upload.maxLimitBadge': 'Up to 500MB',
  'upload.startUploadAction': 'Upload Selected File',
  'upload.changeFileAction': 'Change File',
  'upload.clearSelectionAction': 'Clear',

  'catalog.recommendedBadge': 'Featured for You',
  'catalog.sourceLabel': 'Source',
  'catalog.quickFilter.ariaLabel': 'Quick Age Filter',
  'catalog.quickFilter.all': 'All',
  'catalog.quickFilter.onlyMyAgeToggle': 'Only show content matching my age',
  'catalog.quickFilter.smartPriorityHint':
    'Content matching "{age}" is prioritized first with a Featured badge while keeping the full archive accessible.',
  'ageGate.smartSubtitle':
    'Choose a persona to adapt the visual theme and prioritize matching items at the top of your feed while keeping the entire library accessible.',
  'ageGate.dismissAction': 'Continue with current theme',
  'ageGate.themeDesc.playful': 'Vibrant friendly colors & soft cards with Child priority',
  'ageGate.themeDesc.modern': 'Crisp modern high-contrast look with Teen priority',
  'ageGate.themeDesc.editorial': 'Refined editorial reading studio with Adult priority',

  'welcomeGateway.brandName': 'Rassam',
  'welcomeGateway.brandSubtitle': 'Rassam Studio Content Bank | Rassam313',
  'welcomeGateway.headline': 'Welcome to Rassam Studio Content Bank',
  'welcomeGateway.tagline':
    'Select your persona to personalize the visual theme and prioritize relevant content—while keeping the entire library accessible.',
  'welcomeGateway.loginOrAdminButton': 'Login / Admin Panel',
  'welcomeGateway.adminPanelButton': 'Open Admin Panel',
  'welcomeGateway.continueBrowseButton': 'Browse Content Bank Directly',
  'welcomeGateway.cardActionLabel': 'Enter with this theme',
  'welcomeGateway.cardSelectedBadge': 'Active Mode',
  'welcomeGateway.card.child.title': 'Child',
  'welcomeGateway.card.child.desc':
    'Warm, vibrant, and friendly atmosphere prioritizing stories, animations, and kids content',
  'welcomeGateway.card.teen.title': 'Teen',
  'welcomeGateway.card.teen.desc':
    'Modern, energetic high-contrast styling prioritizing documentaries, skills, and youth media',
  'welcomeGateway.card.adult.title': 'Adult',
  'welcomeGateway.card.adult.desc':
    'Calm editorial research studio prioritizing articles, books, and analytical works',
  'welcomeGateway.footerHint': 'You can switch your persona or reopen this screen anytime from the header.',
};
