-- Karaoke thanh lua chon tra phi (49.000d), chon luc thanh toan hoac mua them sau khi mo khoa.
-- 0 = chua mua, 1 = da mua, 2 = tang kem (bai mo khoa truoc khi karaoke thu phi).
ALTER TABLE orders ADD COLUMN karaoke_paid INTEGER NOT NULL DEFAULT 0;
-- Bai da mo khoa truoc khi doi: luc mua duoc hua karaoke mien phi, giu nguyen
UPDATE orders SET karaoke_paid = 2 WHERE unlocked_at IS NOT NULL;
