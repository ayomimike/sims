# Backend API smoke test (Windows PowerShell)

Run these checks after Phase 1C. They use Windows' `curl.exe` and the starter
administrator created by `db.js`.

## 1. Configure and start the server

In the first PowerShell window:

```powershell
Set-Location "C:\Users\MIKE\Desktop\React Native Projects\smart-inventory\server"

# Create a private JWT secret only if .env does not already exist.
if (-not (Test-Path .env)) {
  $secret = node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
  @("PORT=4000", "JWT_SECRET=$secret") | Set-Content -Encoding ascii .env
}

npm start
```

Keep this window open. The first server start creates `sims.db` and the
`admin@example.com` account if it does not already exist. Keep `.env` and
`sims.db` private; both are excluded from Git.

## Automated backend tests

From the repository root, run:

```powershell
npm --workspace server test
```

These automated tests use temporary databases and image folders. They verify
that existing product and user tables are migrated safely, product details and
images can be saved and edited, staff contact details and account history work,
successful sign-ins are tracked, audit history cannot be changed, invalid date
ranges are rejected, and JSON API clients remain supported.

## 2. Sign in and create a sample product

Open a second PowerShell window:

```powershell
$base = "http://localhost:4000/api"
$login = curl.exe -sS -X POST "$base/auth/login" `
  -H "Content-Type: application/json" `
  -d '{"email":"admin@example.com","password":"Admin@123"}' | ConvertFrom-Json
$token = $login.token
$auth = "Authorization: Bearer $token"

$product = curl.exe -sS -X POST "$base/products" `
  -H $auth `
  -H "Content-Type: application/json" `
  -d '{"name":"Smoke test rice","unit_price":1000,"quantity":4,"reorder_level":2}' |
  ConvertFrom-Json

$product.product
```

The product response should include a generated barcode such as
`INV00000001`. The opening quantity should also be recorded as an `IN`
transaction with the note `Opening stock`.

## 3. Check product listing, barcode lookup, and stock rules

```powershell
$productId = $product.product.product_id
$barcode = $product.product.barcode_value

curl.exe -sS "$base/products" -H $auth
curl.exe -sS "$base/products/barcode/$barcode" -H $auth

# Take the stock from 4 down to 1; this should create a low-stock alert.
curl.exe -sS -X POST "$base/transactions" `
  -H $auth `
  -H "Content-Type: application/json" `
  -d "{`"product_id`":$productId,`"type`":`"OUT`",`"quantity`":3}"

curl.exe -sS "$base/alerts?status=new" -H $auth

# Restock by 5; this should resolve the low-stock alert.
curl.exe -sS -X POST "$base/transactions" `
  -H $auth `
  -H "Content-Type: application/json" `
  -d "{`"product_id`":$productId,`"type`":`"IN`",`"quantity`":5}"

curl.exe -sS "$base/alerts?status=resolved" -H $auth

# This asks to remove more stock than is available and should return HTTP 400.
curl.exe -sS -w "`nHTTP %{http_code}`n" -X POST "$base/transactions" `
  -H $auth `
  -H "Content-Type: application/json" `
  -d "{`"product_id`":$productId,`"type`":`"OUT`",`"quantity`":99}"
```

## 4. Check sales, reports, and authorization

```powershell
# Complete a one-item sale.
curl.exe -sS -X POST "$base/sales" `
  -H $auth `
  -H "Content-Type: application/json" `
  -d "{`"items`":[{`"product_id`":$productId,`"quantity`":1}]}"

# JSON report and CSV download response.
curl.exe -sS "$base/reports/stock" -H $auth
curl.exe -sS "$base/reports/sales?format=csv" -H $auth

# Create a temporary cashier. The timestamp keeps the email unique on reruns.
$email = "cashier-$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())@example.com"
$userBody = @{
  name = "Smoke Test Cashier"
  email = $email
  password = "CashierTest@123"
  role = "cashier"
  staff_id = "SMOKE-$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"
  phone = "+2348000000000"
} | ConvertTo-Json -Compress
$cashier = curl.exe -sS -X POST "$base/users" `
  -H $auth `
  -H "Content-Type: application/json" `
  --data-binary $userBody | ConvertFrom-Json

$cashierLogin = curl.exe -sS -X POST "$base/auth/login" `
  -H "Content-Type: application/json" `
  -d "{`"email`":`"$email`",`"password`":`"CashierTest@123`"}" | ConvertFrom-Json
$cashierAuth = "Authorization: Bearer $($cashierLogin.token)"

# Review the new account details, last sign-in, and creation audit entry.
$users = curl.exe -sS "$base/users" -H $auth | ConvertFrom-Json
$cashierUser = $users.users | Where-Object { $_.email -eq $email }
$cashierUser | Select-Object name, email, staff_id, phone, last_login_at
curl.exe -sS "$base/users/$($cashierUser.user_id)/audit" -H $auth

# Cashiers may view products, but product creation should return HTTP 403.
curl.exe -sS -w "`nHTTP %{http_code}`n" -X POST "$base/products" `
  -H $cashierAuth `
  -H "Content-Type: application/json" `
  -d '{"name":"Cashier forbidden test","unit_price":10}'
```

To confirm all routes work, successful calls should return JSON; the deliberate
over-stock request should return `HTTP 400`, and the cashier product-creation
request should return `HTTP 403`.
