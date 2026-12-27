export type AnnouncementPortal = 'internal' | 'customer';
export type PlatformAnnouncement = {
  id: string;
  title: string;
  body: string;
  audience: 'internal' | 'external';
  created_at: string;
  publish_at: string;
  expires_at: string | null;
};
