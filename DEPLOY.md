# Deploy PaperCompass as Your Always-On Home Screen Web App (Free Tier)

Once connected to **Supabase (free)** + **Vercel (free)**, every future update is just **`git push`** (~30s auto-deploy to your phone's Home Screen!).

---

## Step 1 — Create Free Supabase Project (~2 min)
1. Go to https://supabase.com → **New Project** (e.g. `paper-compass`, Free tier).
2. In the left sidebar, open **SQL Editor** → paste the entire contents of `supabase/schema.sql` → click **Run**.
   - This creates your RLS-protected `user_workspaces` table, `user_secrets` table, and private `paper-pdfs` storage bucket.
3. Open **Project Settings → API** and copy:
   - **Project URL** (`NEXT_PUBLIC_SUPABASE_URL`)
   - **anon public key** (`NEXT_PUBLIC_SUPABASE_ANON_KEY`)
4. *(Optional for instant Email + Password sign-up without email confirmation delay)*: Go to **Authentication → Providers → Email** → toggle off **Confirm email** if you want instant sign-up.

---

## Step 2 — Push to a GitHub Repo (~1 min)
From `g:\Research\paper-compass` (separate repo from `cv-mapping-research`):
- `.data/` and `.env.local` are already in `.gitignore` so your local secrets are never pushed.

---

## Step 3 — Deploy on Vercel Free Tier (~2 min)
1. Go to https://vercel.com → **Add New → Project** → import your `paper-compass` GitHub repo.
2. Add these **3 Environment Variables** in Vercel:
   - `NEXT_PUBLIC_SUPABASE_URL` = *(from Step 1)*
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = *(from Step 1)*
   - `APP_ENCRYPTION_SECRET` = *(any random 32+ character string — used to AES-256-GCM encrypt your saved Gemini API key)*
3. Click **Deploy**! (~45 seconds → you get `https://paper-compass-xxx.vercel.app`).
4. In Supabase → **Authentication → URL Configuration**, set **Site URL** to your Vercel URL (`https://paper-compass-xxx.vercel.app`) and add `https://paper-compass-xxx.vercel.app/auth/callback` to **Redirect URLs**.

---

## Step 4 — Bring Over Your Existing Local Papers & Install on Phone (~1 min)
1. On your local app (`http://localhost:3000`) → **Settings → Export Backup (.json)**.
2. Open your live Vercel URL on laptop or phone → **Create Account** → **Settings → Import Backup (.json)** → all your papers (`Mask2Anomaly`, `CoTTA`, `UniEnt`, `IRSatVideo-LEO`), AI Guides, Variable Cheat Sheets, Pins, Matrices, and both Reading Lists appear instantly!
3. Save your Google AI Studio key once in **Settings** (AES-256 encrypted in Supabase).
4. **Add to Phone Home Screen:**
   - **iPhone (Safari):** Open your Vercel URL → **Share** icon → **Add to Home Screen**.
   - **Android (Chrome):** Open your Vercel URL → Menu **`⋮`** → **Install app** / **Add to Home screen**.

---

## Future Updates
Just ask me to tweak anything here → I edit, test, and `git push` → Vercel auto-deploys in ~30 seconds, and your Home Screen icon picks up the new version automatically!
