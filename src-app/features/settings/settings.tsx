/**
 * The settings screen (docs/en/architecture/SETTINGS.md, "The screen"): `/settings/<section>`
 * (`/settings` is General), on the app's settings layout (`@ui/settings-page`). The sections are
 * the registered ones (registry.ts). Close, or Escape, goes back to the page the user came from
 * (a tool, as it was: tools stay mounted), or to `/` when the settings were opened directly.
 * Not in VS Code: its settings are VS Code's own.
 */
import { useEffect, useState, type ComponentType } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { QuietLine, SettingsLayout, type NavGroup } from '@ui/settings-page';
import { isVSCode } from '@utils/system';
import {
  GENERAL_SECTION,
  settingsPath,
  useSettingsSections,
  type SettingsLocationState,
  type SettingsSection,
} from './registry';
import './general-section';
import './agents-section';
import './register-secrets';

/** The pages loaded so far, by section: a section shown again shows at once */
const loaded = new Map<string, ComponentType>();

function useSectionPage(section: SettingsSection | undefined) {
  const [state, setState] = useState<{
    id: string;
    page?: ComponentType;
    failed?: boolean;
  } | null>(null);
  const id = section?.id;
  useEffect(() => {
    if (!section || loaded.has(section.id)) return;
    let live = true;
    section.load().then(
      page => {
        loaded.set(section.id, page);
        if (live) setState({ id: section.id, page });
      },
      () => live && setState({ id: section.id, failed: true })
    );
    return () => {
      live = false;
    };
  }, [section]);
  if (!id) return { page: undefined, failed: false };
  const page = loaded.get(id) ?? (state?.id === id ? state.page : undefined);
  return { page, failed: state?.id === id && !!state.failed };
}

export function Settings() {
  const { t } = useTranslation();
  const { section: param } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as SettingsLocationState | null)?.from;
  const sections = useSettingsSections();
  const id = param ?? GENERAL_SECTION;
  const section = sections.find(s => s.id === id);
  const { page: Page, failed } = useSectionPage(section);

  const close = () => {
    // Opened from a page of the app: back to it (section changes replace the entry)
    if (from) void navigate(-1);
    else void navigate('/', { replace: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isShortcut(e, 'settings.close') || e.defaultPrevented) return;
      // An open menu takes Escape for itself
      if (document.querySelector('[role="menu"]')) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // VS Code's settings are its own (the extension's BinEye: Settings)
  if (isVSCode) return <Navigate to="/" replace />;
  // A section that isn't (or is no longer) there: General
  if (!section && sections.some(s => s.id === GENERAL_SECTION)) {
    return <Navigate to={settingsPath()} replace state={location.state} />;
  }

  const groups: NavGroup[] = (['app', 'tools'] as const)
    .map(group => ({
      label: t(group === 'app' ? 'ui.settings.groupApp' : 'ui.settings.groupTools'),
      items: sections
        .filter(s => s.group === group)
        .map(s => ({ id: s.id, label: t(s.titleKey), icon: <s.icon /> })),
    }))
    .filter(g => g.items.length > 0);

  return (
    <SettingsLayout
      title={t('ui.settings.title')}
      groups={groups}
      selected={id}
      onSelect={next =>
        void navigate(settingsPath(next), {
          replace: true,
          state: location.state as SettingsLocationState | null,
        })
      }
      onClose={close}
      closeLabel={t('ui.settings.close')}
    >
      {Page ? (
        <Page />
      ) : (
        <QuietLine>{t(failed ? 'ui.settings.loadFailed' : 'ui.settings.loading')}</QuietLine>
      )}
    </SettingsLayout>
  );
}
