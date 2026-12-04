-- v1.8: mo khoa bai hat phia server (thanh toan van gia lap), link chia se cho nguoi nhan, goi tai ve, album.
ALTER TABLE orders ADD COLUMN unlocked_at INTEGER;
-- Ban khach chon khi mo khoa (0/1), dung cho link chia se va album
ALTER TABLE orders ADD COLUMN chosen INTEGER;
-- Da mua goi tai ve chat luong cao (WAV + loi bai)
ALTER TABLE orders ADD COLUMN dl_paid INTEGER NOT NULL DEFAULT 0;
-- Ma cong khai cua trang nghe /s/<code>
ALTER TABLE orders ADD COLUMN share_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS orders_share_code ON orders(share_code);

-- Album: anh bia (KV albumcover/<code>/0), cac bai da mo khoa, kieu polaroid sang/dem.
-- edit_token chi tra ve cho trinh duyet tao album, dung de sua album sau do.
CREATE TABLE IF NOT EXISTS albums (
  code TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  edit_token TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  for_name TEXT NOT NULL DEFAULT '',
  sub TEXT NOT NULL DEFAULT '',
  theme TEXT NOT NULL DEFAULT 'light',
  has_cover INTEGER NOT NULL DEFAULT 0,
  order_ids TEXT NOT NULL DEFAULT '[]'
);
