-- Ban thu v1: tai khoan duoc danh dau tester tu doi vai tro de thu tung ban lam viec.
-- Code chi cho doi khi APP_ENV = 'staging'; ban chinh bo qua cot nay.
ALTER TABLE staff ADD COLUMN tester INTEGER NOT NULL DEFAULT 0;
