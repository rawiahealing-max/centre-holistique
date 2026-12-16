# sahwa-videos — protected course videos

Videos are kept in the **private** Cloudflare R2 bucket `sahwa-videos`. This Worker hands a student a
link that works for 3 hours, and only after checking (in Supabase) that she is signed in and bought the
course (`has_course`). The admin dashboard uploads big videos through it in 20 MB pieces.

A lesson whose file is `r2/courses/<course-id>/<file>.mp4` is played through this Worker
(see `fileUrl()` in `assets/sb.js`, and `VIDEO_API` there).

## Deploy
Automatic, by `.github/workflows/video-worker.yml`, with two GitHub repository secrets:
- `CLOUDFLARE_API_TOKEN` — Cloudflare → My Profile → API Tokens → template "Edit Cloudflare Workers"
- `CLOUDFLARE_ACCOUNT_ID` — shown on the Cloudflare dashboard home page

No other secret is needed: the link-signing key is generated once and stored inside the private bucket
(`_config/signing-key`). Deleting that file invalidates every link that is currently out.
