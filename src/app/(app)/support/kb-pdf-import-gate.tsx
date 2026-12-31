import 'server-only';
import KbPdfImport from './kb-pdf-import';
import { authorizedKbImportClient } from '@/lib/security/kb-import-access';

export default async function KbPdfImportGate() {
  return await authorizedKbImportClient() ? <KbPdfImport /> : null;
}
