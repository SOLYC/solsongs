// Kieu du lieu cho trang nghe (/s/<code>), album (/a/<code>) va video lyric theo thiet ke v1.8.
import type {LyricSection} from './catalog';

/** Moc loi tung cau va tung chu (giay, tinh tu dau file nhac). */
export type LyricTiming = {
  measured: boolean;
  lines: {section: string; text: string; start: number; end: number; words: {w: string; start: number; end: number}[]}[];
};

/** Trang nghe cong khai cho nguoi nhan. */
export type ShareView = {
  code: string;
  title: string;
  recipient: string;
  sender: string;
  dedication: string;
  lyrics: LyricSection[];
  audioUrl: string;
  coverUrl: string | null;
  /** Ban nhac dang phat: so ban hoac 'acoustic' (de lay moc loi). */
  take: string;
  orderId: string;
  /** Nguoi gui da mua goi tai ve: trang nghe hien nut tai bai. */
  dlPaid: boolean;
  /** Video anh ky niem chu bai cho hien (phat thay khung chu chay, tai duoc MP4). */
  slideshowUrl?: string | null;
  slideshowRatio?: '9:16' | '16:9' | null;
  /** "Video ban hat" chu bai cho hien: hinh ung voi doan start..end (giay) cua bai. */
  sing?: {url: string; start: number; end: number} | null;
};

export type AlbumTheme = 'light' | 'dark';

export type AlbumTrack = {
  orderId: string;
  title: string;
  recipient: string;
  audioUrl: string;
  coverUrl: string | null;
  previewUrl?: string | null;
  take: string;
  shareCode: string | null;
  lyrics: LyricSection[];
  /** Da mua goi tai ve: duoc xuat video lyric. */
  dlPaid: boolean;
};

export type AlbumView = {
  code: string;
  title: string;
  forName: string;
  sub: string;
  theme: AlbumTheme;
  coverUrl: string | null;
  tracks: AlbumTrack[];
};

export type AlbumInput = {title: string; forName: string; sub: string; theme: AlbumTheme; orderIds: string[]};
