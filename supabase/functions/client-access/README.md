Edge Function `client-access` (deployed on Supabase, verify_jwt = true).
Admin only (checked with is_admin()). Body { email, name?, phone? } -> creates the client's account if it does not exist
(random password, e-mail confirmed) and returns { user_id, created, link } where link is a one-time password-setup link to account.html.
Used by admin.js confirmPay() when the client has no account yet.
