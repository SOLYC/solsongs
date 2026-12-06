// Kieu du lieu tro chuyen dung chung worker / web (src/worker/chat.ts).
export type ChatUser = {email: string; name: string};

export type ChatSong = {
  orderId: string;
  title: string;
  meta: string;
  owner: ChatUser;
  /** File nhac ban gui di; null neu bai chua xong. */
  audioUrl: string | null;
  coverUrl: string | null;
  /** Da mo khoa: nghe ca bai. Chua thi nghe thu 40 giay. */
  full: boolean;
  lyrics: string;
};

export type ChatMessage = {
  id: string;
  type: 'text' | 'song' | 'sys';
  from: string;
  at: number;
  text: string;
  song: ChatSong | null;
  hearts: string[];
};

export type ChatConv = {
  id: string;
  isGroup: boolean;
  /** Ca toi. */
  members: ChatUser[];
  updatedAt: number;
  unread: number;
  last: {type: ChatMessage['type']; from: string; fromName: string; text: string; at: number} | null;
};

export type ChatThread = {
  id: string;
  isGroup: boolean;
  members: ChatUser[];
  /** Nguoi khac dang phat bai trong cuoc tro chuyen nay. */
  listening: {email: string; name: string; title: string}[];
  messages: ChatMessage[];
};
