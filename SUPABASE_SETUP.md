# Supabase Migration Setup

This app now supports reliable DB-backed imports from the Setup page.

## 1) Run SQL migration

Run the SQL file in Supabase SQL Editor:

- `supabase/migrations/20260327_init_kreede_schema.sql`

It creates:

- `teams`
- `sports`
- `sport_levels`
- `players`
- `player_sport_levels`
- `sales`
- `import_runs`
- storage bucket `player-photos`

## 2) Configure environment variables

Copy `.env.example` to `.env` for local frontend use.

Set these in Vercel (Project Settings -> Environment Variables):

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

## 3) Deploy API function

The import endpoint is:

- `api/import-workbooks.ts`

When both files are uploaded in Setup:

1. App still parses locally for immediate UX.
2. App calls `/api/import-workbooks`.
3. Server imports workbook data into Supabase.
4. Server mirrors player photos into Supabase Storage (`player-photos`).
5. App refreshes from Supabase snapshot.

## Notes

- `SUPABASE_SERVICE_ROLE_KEY` must never be exposed in browser code.
- The endpoint expects both registration + auction workbooks together.
- If Supabase env vars are missing, app falls back to local behavior.
