-- Tao lai bai sau khi thanh toan: toi da 2 luot (moi luot Suno ra 2 ban, ban moi noi tiep vao orders.takes).
-- JSON mang [{mode:'music'|'lyrics', status, task, submittedAt, lyrics:{title,sections}, error}]
ALTER TABLE orders ADD COLUMN regens TEXT;
