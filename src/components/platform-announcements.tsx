import { readPlatformAnnouncements } from '@/lib/platform-announcements';
import type { AnnouncementPortal } from '@/lib/platform-announcement-types';
import PlatformAnnouncementBanner from './platform-announcement-banner';

export default async function PlatformAnnouncements({ portal }: { portal: AnnouncementPortal }) {
  const { notices, status } = await readPlatformAnnouncements(portal);
  if (status === 401 || status === 403) return null;
  return <PlatformAnnouncementBanner key={portal} portal={portal} initial={notices}/>;
}
