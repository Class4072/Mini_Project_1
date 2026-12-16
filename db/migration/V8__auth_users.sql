-- =============================================================
-- V8__auth_users.sql — 회원 소셜 로그인(A-01~03, 이슈 #70)
-- =============================================================

ALTER TABLE users
    ALTER COLUMN email DROP NOT NULL,
    DROP CONSTRAINT IF EXISTS users_email_key,
    ADD COLUMN provider    VARCHAR(20)  NOT NULL,
    ADD COLUMN provider_id VARCHAR(100) NOT NULL;

ALTER TABLE users
    ADD CONSTRAINT ck_users_provider CHECK (provider IN ('KAKAO', 'NAVER', 'GOOGLE'));

-- 활성 회원만 (provider, provider_id) 유니크 보장 → 탈퇴(soft delete) 후 재가입 시 새 계정 생성 가능
CREATE UNIQUE INDEX uq_users_provider_active
    ON users (provider, provider_id)
    WHERE deleted_at IS NULL;
