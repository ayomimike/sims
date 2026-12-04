# SIMS

SIMS is a web and mobile inventory system for one store. The existing web app
remains available while the Expo mobile app is developed for Android and iOS.
Both clients use the same server and inventory database.

## Run the mobile app

Install Expo Go on a phone, then start the app from PowerShell:

```powershell
Set-Location "C:\Users\MIKE\Desktop\React Native Projects\smart-inventory\mobile"
npm start
```

Scan the terminal's QR code with Expo Go. Mobile sign-in uses the deployed
SIMS API at `https://smart-inventory-server-production.up.railway.app/api`;
the sign-in screen asks only for an email address and password.

The mobile app provides role-based native pages for the dashboard, products,
barcode/QR scanning, stock-in and stock-out, sales, labels, reports, alerts,
suppliers, user management, and settings. Product management includes product
details, dates, images, categories, and suppliers. Stock changes and sales are
submitted to the same transactional API used by the web app. Labels include a
printable QR code and the barcode value.

Administrators can create custom roles by selecting page access in User
Management. Custom-role users with Team Accounts access can manage only
accounts assigned to their own role; only administrators can define or edit
custom roles. Cashiers can scan products and print labels.

Storekeeper access is limited to Dashboard, Scan, Stock in, Stock out, Labels,
and Suppliers. Product management, Sales, Reports, Alerts, Team Accounts, and
Settings are not available to the built-in Storekeeper role.
Only Administrators can add products or categories, including when a custom
role has product access.

On startup, the app shows the SIMS splash screen, followed by an animated
shopping cart while it restores the saved sign-in.

## Publish mobile app updates

Install the OTA-enabled APK once. For JavaScript, screen layout, or bundled
image changes, publish an update to the preview channel from the `mobile`
folder:

```powershell
npx eas-cli@latest update --channel preview --message "Describe the update" --environment preview
```

The installed app checks for updates when it starts. It downloads an available
compatible update in the background; force-close and reopen the app to apply
it. Publishing is a separate step after making code changes; it does not happen
automatically just because a file was edited.

Changes to native code, native dependencies, app permissions, or other native
configuration require building and installing a new APK. An OTA update also
cannot replace backend deployment or database changes.
