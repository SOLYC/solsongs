-- Bai loi khach gui lai: don moi thay the don loi cu. Don cu an khoi tai khoan (van giu de tra loi)
-- va khong tinh vao gioi han so bai moi ngay.
ALTER TABLE orders ADD COLUMN replaced_by TEXT;

-- Don loi da co tu truoc: an don loi nao ma sau do cung tai khoan da tao bai cho cung nguoi nhan, cung dip
-- (truoc day gui lai tu bai loi luon tao don moi, don loi cu nam lai trong tai khoan).
UPDATE orders AS o SET replaced_by = (
  SELECT n.id FROM orders n
  WHERE n.owner_email = o.owner_email
    AND n.created_at > o.created_at
    AND json_extract(n.answers, '$.name') IS json_extract(o.answers, '$.name')
    AND json_extract(n.answers, '$.occ') IS json_extract(o.answers, '$.occ')
    AND json_extract(n.answers, '$.lyricsMode') IS json_extract(o.answers, '$.lyricsMode')
  ORDER BY n.created_at LIMIT 1
)
WHERE o.stage = 'failed' AND o.owner_email IS NOT NULL;
