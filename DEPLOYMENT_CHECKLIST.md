# 🚀 Deployment Checklist - gkbank.vercel.app

> ⚠️ **Security notice:** This file previously contained real credentials. They
> have been replaced with placeholders and must be treated as compromised.
> Rotate every value listed in [Rotate these credentials](#-rotate-these-credentials)
> before redeploying.

> 🚨 **Current blocker found during audit:** The MongoDB host used by the old
> `MONGODB_URI` (`afformed.r8qyzze.mongodb.net`) does **not resolve** (NXDOMAIN
> from Google DNS 8.8.8.8). Code cannot connect to a deleted/renamed cluster.
> Create or restore the Atlas cluster, then copy a fresh connection string from
> Atlas → Connect → Drivers into `MONGODB_URI` (both locally and in Vercel).

## ✅ Fixes applied in code

### 1. MongoDB connection (503 / timeout root cause)
- **File:** `server/config/db.js`
- Cached connection across serverless invocations (`global.mongoose`).
- `bufferCommands: false`, `serverSelectionTimeoutMS: 5000`,
  `socketTimeoutMS: 45000`, `maxPoolSize: 5`, `family: 4`.
- Connection failures return a JSON `503` instead of hanging for 30s.
- No `process.exit()` on failure.

### 2. Serverless entry
- **File:** `server/server.js`
- Always exports the Express app (`module.exports = app`).
- Listens on a port only when **not** running on Vercel.
- `vercel.json` sets `maxDuration: 30` for `server.js` and relies on Vercel's
  zero-config Express detection (no deprecated `builds`/`routes`).
- `GET /api/health` reports env + DB state and always responds (no crash).

### 3. Frontend API path
- **File:** `client/src/services/api.js`
- Uses `VITE_API_URL`; falls back to
  `https://digital-loan-approval.vercel.app/api`.
- 15s timeout and friendly messages for network/5xx errors (no raw
  "Request failed with status code 503").

---

## 🔧 Required Vercel configuration

### Backend project: `digital-loan-approval`

Vercel Dashboard → `digital-loan-approval` → Settings → Environment Variables
(add to **Production** and **Preview**):

```bash
# --- Required -------------------------------------------------------------
MONGODB_URI=mongodb+srv://<db_user>:<db_password>@<cluster>.mongodb.net/loanapproval?retryWrites=true&w=majority&appName=<app_name>
JWT_SECRET=<generate_with_openssl_rand_hex_32>
JWT_EXPIRE=7d
CLIENT_URL=https://gkbank.vercel.app,http://localhost:5173
NODE_ENV=production
PORT=5000

# --- Optional / feature-specific ------------------------------------------
ALLOW_VERCEL_PREVIEWS=false
ADMIN_EMAIL=<admin_email>
ADMIN_PASSWORD=<strong_admin_password>

CLOUDINARY_CLOUD_NAME=<cloud_name>
CLOUDINARY_API_KEY=<api_key>
CLOUDINARY_API_SECRET=<api_secret>

EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_USER=<gmail_address>
EMAIL_PASSWORD=<gmail_app_password>
EMAIL_FROM=<sender_address>

AI_SERVICE_URL=<https_url_of_flask_ai_service>
AI_SERVICE_TIMEOUT_MS=3000
OPENAI_API_KEY=<openai_api_key_if_used>
OPENAI_MODEL=gpt-4o-mini
OPENAI_TIMEOUT=30000
```

Generate a JWT secret with:

```bash
openssl rand -hex 32
# or (PowerShell)
[System.Guid]::NewGuid().ToString('N') + [System.Guid]::NewGuid().ToString('N')
```

**After setting/rotating values, click "Redeploy".**

### Frontend project: `gkbank`

```bash
# Backend API URL (MUST end with /api)
VITE_API_URL=https://digital-loan-approval.vercel.app/api

# EmailJS (public identifiers, but not committed here)
VITE_EMAILJS_SERVICE_ID=<emailjs_service_id>
VITE_EMAILJS_PUBLIC_KEY=<emailjs_public_key>
VITE_EMAILJS_TEMPLATE_SUBMISSION=<emailjs_template_id>
```

**After setting, click "Redeploy".**

---

## 🗄️ MongoDB Atlas configuration

### Network Access (CRITICAL)

1. Go to https://cloud.mongodb.com/
2. Select the project that hosts the cluster.
3. Open **Network Access** → **Add IP Address**.
4. Choose **Allow Access from Anywhere** (`0.0.0.0/0`) → **Confirm**.

Vercel Functions use dynamic egress IPs, so `0.0.0.0/0` is required unless you
pay for static egress IPs.

### Database user (verify, then rotate)

1. Open **Database Access**.
2. Confirm the user referenced in `MONGODB_URI` exists.
3. Rotate its password (see below) and update `MONGODB_URI`.
4. Privileges: **Read and write to any database** (or scoped to `loanapproval`).

---

## 🔑 Rotate these credentials

The following were exposed in git history and must be rotated, not just removed:

- [ ] **MongoDB Atlas database password** for the `MONGODB_URI` user.
- [ ] **JWT_SECRET** (all existing sessions become invalid - users must log in again).
- [ ] **Cloudinary API secret** (and API key if desired).
- [ ] **Gmail App Password** used by Nodemailer (revoke it in Google Account →
  Security → App Passwords, then create a new one).
- [ ] **EmailJS** service/template identifiers if you consider them sensitive.
- [ ] **Admin account password** (`ADMIN_PASSWORD` / seeded admin).

After rotating, purge the old values from git history (e.g.
`git filter-repo --path DEPLOYMENT_CHECKLIST.md --invert-paths`) or rotate
first, then rewrite history. Removing the file in a new commit is not enough.

---

## 🧪 Testing after deployment

### 1. Health check

```bash
curl -i https://digital-loan-approval.vercel.app/api/health
```

Expected (app alive, DB connected):

```json
{
  "success": true,
  "status": "ok",
  "database": { "status": "connected", "readyState": 1, "connected": true },
  "missingEnv": []
}
```

If the database is down you get `200` with:

```json
{
  "success": false,
  "status": "degraded",
  "database": { "status": "disconnected", "connected": false, "error": "..." }
}
```

If env vars are missing you get `200` with `"status": "misconfigured"` and a
`missingEnv` array. API routes then return `500` with `ENV_MISSING`.

### 2. Login

```bash
curl -i -X POST https://digital-loan-approval.vercel.app/api/auth/login \
  -H "Content-Type: application/json" \
  -H "Origin: https://gkbank.vercel.app" \
  -d "{\"email\":\"you@example.com\",\"password\":\"your-password\"}"
```

Expected:
- `200` + `{ success: true, data: { user, token } }` for valid credentials.
- `401` + `{ success: false, message: "Invalid email or password" }` for bad credentials.
- `400` for malformed input.
- `503` with `errorCode: "DB_UNAVAILABLE"` only if MongoDB is unreachable.

### 3. Register

```bash
curl -i -X POST https://digital-loan-approval.vercel.app/api/auth/register \
  -H "Content-Type: application/json" \
  -H "Origin: https://gkbank.vercel.app" \
  -d "{\"fullName\":\"Test User\",\"email\":\"test@example.com\",\"password\":\"secret123\",\"phone\":\"9999999999\"}"
```

Expected: `201` with `{ success: true, data: { user, token } }` (or `400` if
the email already exists).

### 4. CORS preflight

```bash
curl -i -X OPTIONS https://digital-loan-approval.vercel.app/api/auth/login \
  -H "Origin: https://gkbank.vercel.app" \
  -H "Access-Control-Request-Method: POST"
```

Expected headers:

```
Access-Control-Allow-Origin: https://gkbank.vercel.app
Access-Control-Allow-Credentials: true
```

### 5. Vercel logs

Deployment → Functions → Runtime Logs. Look for:

```
🔒 CORS allowed origins: [...]
[db] MongoDB connected: <host>
```

If you see `MongoServerSelectionError` / `Server selection timed out`, check
Atlas Network Access and the `MONGODB_URI` password.

---

## 📊 Success criteria

- [ ] `/api/health` returns `database.connected: true`
- [ ] Login returns `200` (not `503`/timeout)
- [ ] Register returns `201`
- [ ] No CORS errors in the browser console
- [ ] Backend runtime logs show a cached MongoDB connection
- [ ] All rotated credentials are updated in Vercel

---

## 🐛 Common issues

| Symptom | Cause | Fix |
|---|---|---|
| `503 DB_UNAVAILABLE` | Atlas unreachable or bad credentials | Allow `0.0.0.0/0`, verify URI password |
| `500 ENV_MISSING` | Required env var absent | Set `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL` |
| `net::ERR_TIMED_OUT` | DB selection > browser timeout | Ensure DB is reachable; cold start should be <5s |
| CORS blocked | Origin not in `CLIENT_URL` | Add `https://gkbank.vercel.app`, redeploy |
| `404` on `/api/...` | Wrong `VITE_API_URL` | Must end with `/api` |
| `buffering timed out` | DB not connected / old config | Deploy this `db.js`, check `bufferCommands: false` |

---

## 🔗 Quick links

- Frontend: https://gkbank.vercel.app
- Backend: https://digital-loan-approval.vercel.app
- Health: https://digital-loan-approval.vercel.app/api/health
- Vercel Dashboard: https://vercel.com/dashboard
- MongoDB Atlas: https://cloud.mongodb.com/
