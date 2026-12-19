import type { SafeUser, UserPermissions } from '../shared/schema';
import type { ElectionPermissions, ElectionUserDoc } from '../shared/electionSchema';
import type { ConfirmRequest } from '../components/UiPrimitives';
import type { RouteKey } from '../components/Layout';
import type { PrintDocumentSpec } from './exporters';

export interface PageSharedProps {
  user: SafeUser;
  permissions: UserPermissions;
  refreshKey: number;
  customLogoUrl: string | null;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
  confirm: (req: ConfirmRequest) => void;
  onDataChanged: (syncedAt?: string) => void;
  onNavigate: (route: RouteKey) => void;
  openPrintPreview: (doc: PrintDocumentSpec) => void;
  electionUser?: ElectionUserDoc | null;
  electionPermissions?: ElectionPermissions;
  sheetsConnected?: boolean;
  onConnectSheets?: () => void;
  onReauthDrive?: () => Promise<boolean>;
}
