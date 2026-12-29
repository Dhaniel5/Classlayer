# CLASSLAYER

A school administration platform for **many schools in one system**. React + TypeScript + Vite + Tailwind on the
front, **Supabase (Postgres + Auth)** as the backend. There is no demo data: every school starts empty.

## How people sign in

| Who | Signs in with | Created by |
|---|---|---|
| **Platform owner** (you) | email + password | listed once in the database (section 3) |
| **Proprietor** of each school | email + password | you, on the Platform screen |
| Teachers, parents, head of school, admin, accountant … | **school code + Login ID + password**, e.g. `BHA` / `T0004` / `k7mq4xde` | the proprietor, or whoever the proprietor puts in charge |

Only the proprietor needs an email address. Everyone else gets a printed **login slip**. The proprietor can create
logins personally, or tick **"Can create logins"** for people they trust (for example the head of school). Those
people can then create and reset logins for teachers, parents, accountants and heads of academics — but never for
the proprietor, head of school or admin. Students have no login: parents see their child's information.

## 1. Set up the backend (about 20 minutes)

1. Create a project at https://supabase.com.
2. **SQL Editor** → run these three files, **one at a time, in this order** (each once):
   `supabase/migrations/001_init.sql`, `002_assignments_and_features.sql`, `003_multi_school_and_logins.sql`.
3. **Authentication → Sign In / Providers → Email**: **turn off "Allow new users to sign up"**. Accounts are created
   only by the system, never by the public.
4. **Authentication → URL Configuration**: set *Site URL* to your live address and add
   `https://YOUR-SITE/**` and `http://localhost:5173/**` under *Redirect URLs* (needed for proprietors' "Forgot password").
5. **Project Settings → API**: copy the Project URL and the `anon` public key.

## 2. Deploy the two functions (one-time, about 10 minutes)

Creating logins needs a server-side key that must never be in the website, so two small functions do it.
For each of `manage-logins` and `platform-admin`:

1. Supabase → **Edge Functions → Deploy a new function → Via Editor**.
2. Name it **exactly** the same as the folder name. Delete the sample code, paste in the whole of
   `supabase/functions/<name>/index.ts`, and deploy. Leave "Verify JWT" **on**.

(Command line instead: `npx supabase login`, `npx supabase link --project-ref YOUR-REF`,
`npx supabase functions deploy manage-logins` and `... platform-admin`.) There are no secrets to add.

## 3. Run the app and make yourself the platform owner

```bash
cp .env.example .env      # paste the URL and anon key
npm install
npm run dev
```

Create your own account: Supabase → **Authentication → Users → Add user** (your email + a password, tick *Auto Confirm User*).
Then run in the SQL Editor (your email in the quotes):

```sql
insert into platform_admins (user_id) select id from auth.users where email = 'you@example.com';
```

Sign in on the **Email login** tab. You land on the **Platform** screen: click **New school**, enter the school name,
a short **school code** (e.g. `BHA`), and the proprietor's name and email. You get a **temporary password** to hand
to the proprietor. They sign in on the Email login tab and choose their own password straight away.
**Do this first with one test school and one test login** (section 5, "Check this first").

## 4. What the proprietor does

1. **Settings**: school name, session, term. **Subjects**, then **Classes** (with the term fee), then **Teachers** and **Students**
   (a student's parent is created with them; add a brother or sister by choosing the existing parent).
2. **Logins**: tick the teachers (or parents) who need a login → **Create logins** → **Print login slips** and hand them out.
   Passwords are shown only once. If one is lost or forgotten: **Reset password** gives a new one.
   **Disable** blocks a leaver's login without deleting their records.
3. **Logins → Staff**: create other staff logins, and tick **Can create logins** for anyone in charge of this.

Teachers and staff are asked to choose their own password on first sign-in (you can untick this). Parents are not asked,
by default, to keep it simple.

## 5. Upgrading from the single-school version

Migration 003 keeps all existing records and moves them into **one default school**; people who already had email
logins keep them (use the **Email login** tab). Do these in order, quickly — the old website stops working once 003 runs:

1. Run `003_multi_school_and_logins.sql` in the SQL Editor.
2. Run `select code, name from schools;` — if the school code it chose is not what you want, change it **now**
   (`update schools set code = 'BHA' where code = 'XXXX';`). It is locked once code-based logins exist.
3. Deploy the two functions (section 2) and make yourself platform owner (section 3).
4. Merge this branch into `main` so Netlify deploys the new site.

### Check this first (not verified against a live Supabase)

People without an email get an internal address like `t0004@bha.login.classlayer.app`. Nothing is ever sent to it.
If your Supabase project refuses to create accounts with it (some projects validate email domains), creating a login will
show an error. In that case change `LOGIN_EMAIL_DOMAIN` in **both** `src/lib/loginEmail.ts` and
`supabase/functions/manage-logins/index.ts` to a domain you own, redeploy the function, and rebuild the site.

## Who can see what (enforced in the database, not just the screens)

| Role | Students | Fees & payments | Other |
|---|---|---|---|
| Proprietor, Head of School | all in their school | yes | everything; the proprietor alone chooses who can create logins |
| Head of Academics | all in their school | no | academics, reports, announcements |
| School Admin | all in their school | yes | everything except settings that only the proprietor changes |
| Teacher | **only students in their assigned classes** | no | attendance, assessments, assignments, results for those classes |
| Accountant | read-only names (needed to record fees) | yes | fees, finance reports, fee insights |
| Parent | only their own child/children | their own child's | announcements, assignments |
| Platform owner | **none** — can create and suspend schools only | none | never sees a school's students, results or fees |

Every record belongs to one school, and a person only ever receives their own school's records. **AI features are staff-only**:
parents never see AI content; the accountant's AI page shows fee insights only.

## Optional modules (Settings → Features)

Each school switches optional modules on or off. Today: **Assignments** (default on) — teachers post homework with a due
date and subject, record a score or done / not done, and parents see it. Assignments are not part of term results.
An online *testing* module does not exist yet; it will get its own switch here, off by default.

## What has and hasn't been tested

- **Tested (database):** migrations 001–003 on PostgreSQL 16, including upgrading a database that already had data
  (24 of 24 visibility checks identical before and after). `supabase/tests/rls_test_multischool.sql` runs two schools with
  identical class names and student codes and tries to cross between them as every kind of user, including a disabled login,
  a suspended school and the platform owner.
- **Tested (functions):** both functions type-check in Deno and pass 51 checks against a fake Supabase: who may create /
  reset / disable which logins, school isolation, password quality, clean-up when something fails halfway.
- **Tested (screens):** school-code sign-in, forced first-login password change, the Logins page (create, print slips, CSV,
  reset, disable, delegation), the platform screen and the optional-module switch, in a real browser against a fake backend.
- **NOT tested:** anything against a live Supabase project (I had no access to one). Expect to spend your first session fixing
  small things; send me the exact error messages.

## Known limits and decisions

- **Students have no login.** If you want one, it needs a design (what they see; how young children sign in).
- **No "forgot password" for non-proprietors**: the school resets it. A 4-digit PIN is deliberately not used — it can be
  guessed too easily; generated 8-character passwords are used instead.
- Supabase limits sign-in attempts per internet address; many people signing in at once from one school network may
  occasionally be told to wait a minute.
- **School Admin sees all students** and **Head of Academics** is school-wide — remove them from `sees_all()` in migration 003
  and `SCHOOL_WIDE_ROLES` in `src/lib/permissions.ts` if you don't want that.
- The "AI" is rule-based (no language model). A real model should be called from a server function, never from the browser.
- Only the last 120 days of attendance are loaded; only the current term's fees are shown.
- Payments can't be edited or deleted (audit trail). Students with payments can't be deleted; set them Inactive.
- The grading scale is fixed in `src/lib/grading.ts`. PDF download uses the browser's print-to-PDF.
- Check your Supabase plan's backup policy before launch.

## Deploying

Any static host works (Vercel, Netlify, Cloudflare Pages): build command `npm run build`, output `dist`, and set
`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. `vercel.json` and `public/_redirects` handle page routing.
