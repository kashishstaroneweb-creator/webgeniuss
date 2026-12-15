# Deploy the frontend on Vercel

## Deployment status

- Current production frontend: https://webgeniuss.vercel.app
- Current account: `kashishstaroneweb-5650`; project: `kashishstaroneweb-5650s-projects/webgeniuss`.
- Both API URL variables are saved in the current project's Production environment.
- Required Render setting: `FRONTEND_URL=https://webgeniuss.vercel.app`.
- Vercel connected `kashishstaroneweb-creator/webgeniuss` during project creation. Commit and push the deployment configuration and dependency cleanup before relying on future Git deployments. The current deployment used local files uploaded through the CLI.
- The project created under `krishna-malviyas-projects` was deleted at the user's request because it belonged to the wrong account. Its local project link was removed.
- Removed unused `@react-three/drei` and `@react-three/fiber` dependencies because they required React 19 and blocked installation with the app's React 18. The directly used `three` dependency remains.

## Deployment plan

1. Keep the NestJS API, database, generation workers, and preview storage on their existing services.
2. Verify the existing Render API URL and build the frontend with both API variables pointing to it.
3. Deploy only `frontend` to Vercel with SPA routing enabled by `frontend/vercel.json`.
4. Set the Render service's `FRONTEND_URL` to the stable Vercel production origin, then verify authentication and generation end to end.

## Vercel project settings

Import the existing Git repository in Vercel and use:

| Setting | Value |
| --- | --- |
| Framework preset | Vite |
| Root directory | `frontend` |
| Build command | `npm run build` |
| Output directory | `dist` |
| Node.js | 24.x |

Set these environment variables for Production and Preview before building:

```env
VITE_API_URL=https://webgeniuss.onrender.com
VITE_BACKEND_GENERATOR_URL=https://webgeniuss.onrender.com
```

The generator configuration currently references this Render hostname; confirm it is the intended live service. Use the HTTPS origin without a trailing slash or `/api` suffix. Both variables are required by separate clients. Vite embeds them at build time, so changes require a new deployment. The ignored local `frontend/.env` still points the main API at localhost and must not be imported unchanged into Vercel.

Keep database credentials, JWT secrets, provider API keys, OAuth client secrets, and storage credentials on Render. All `VITE_` values are public browser configuration.

Requests, generation streams, and preview runtime traffic go directly to Render. The Vercel rewrite only handles frontend navigation, including `/dashboard`, `/admin`, and `/auth/callback`.

## Render configuration after the Vercel URL is assigned

Set `FRONTEND_URL=https://YOUR-PROJECT.vercel.app` on the existing Render service. Use the stable production origin without a path or trailing slash. Save the previous value before changing it.

Use a single origin: the backend also uses this value to construct OAuth redirects, so a comma-separated origin list would break those redirects. Additional preview domains need separate CORS configuration before they can call the API. Changing this value replaces access for the old frontend origin; coordinate the change if another frontend is currently in use.

Keep Google and GitHub callback URLs pointing to the existing Render backend (`/auth/google/callback` and `/auth/github/callback`). Check their provider registrations match those backend URLs. OAuth returns users to the production frontend's `/auth/callback` route.

Verify the existing preview public URL configuration (`BACKEND_PUBLIC_BASE_URL`, storage settings, and any existing Render-provided URL fallback) resolves to public HTTPS URLs. Preserve working Render credentials, database configuration, and storage settings.

## Verification before considering deployment complete

- Render `/health` responds successfully.
- Open and refresh `/login`, `/dashboard`, and `/auth/callback` without a Vercel 404.
- Browser network requests use the Render HTTPS origin, with successful CORS responses and no localhost requests.
- Verify email login, signup/OTP, password reset, and configured OAuth providers.
- Verify profile, history, subscriptions, and admin access with the appropriate accounts.
- Generate a small website, observe streaming, edit it, reopen its saved preview, and verify generated backend features if enabled.
- Verify hosted preview assets and exports still work.

If verification fails, retain the current backend/database and diagnose the failing request. Restore the previous Render `FRONTEND_URL` if restoring access for the old frontend; use Vercel rollback for a frontend regression. A successful build alone does not verify live authentication, provider integrations, or generation.
