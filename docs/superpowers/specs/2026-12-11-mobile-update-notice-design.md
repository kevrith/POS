# Tell phones when a new app version is out

## Intent

"Check for updates" says "You have the latest version" on a phone running 1.2.0 while 1.3.0 is out. The button
only fetches small updates for the installed version, so nobody learns that a newer app file exists.

## Goals

- A phone with an older app says so when the app is opened, and offers the download.
- "Check for updates" never says "latest" while a newer version is available.
- Works in all four apps: cashier, customer, driver, agent.

## Not in scope

- Installing without the user's tap. Android does not allow it.
- Forcing an update or blocking an old version.
- iPhone, and any app store.

It has failed if it gets in the way of selling or delivering, nags after "Later", or offers a version whose file
is not there to download.

## What the user sees

```
┌────────────────────────────────────┐
│ KASTRA POS 1.4.0 is available      │
│ [ Download ]              [ Later ]│
└────────────────────────────────────┘
```

- **Download** opens the app file in the phone's browser. The user installs it over the old app.
- **Later** hides the strip until the next day. A newer version again shows it at once.
- **Check for updates** says "Version 1.4.0 is available" with the same Download button. If there is none, it
  carries on as today and looks for a small update.

## Approaches

Where a phone learns the newest version number:

| Approach | Trade-off | Choice |
| --- | --- | --- |
| A small version file published next to each app file | Small change to the release workflow; same idea as the desktop | **Chosen** |
| Ask GitHub for the list of releases | No workflow change, but phones sharing a connection share a request limit | Rejected |
| Ask the KASTRA server | Needs the number set by hand each release; local servers would go stale | Rejected |

## How it works

- The release workflow uploads, for each app it built, a small file holding the version, next to that app file
  on `mobile-latest`. An app that failed to build keeps its old file, so it is not offered what is not there.
- The app reads its own file and compares it with the version it is running. Only a higher number counts.
- The download address is fixed in the app. Nothing from the file is opened as a link.
- No sign-in is needed (the repository is public) and nothing about the user or business is sent.
- It needs no new native code and no database or server change.

## Choices I made (change any of them)

- The app checks when it opens, and when it comes back to the screen after a few hours.
- The strip shows on the main screens, never over payment or checkout.
- Everyone sees it, not only owners and managers: the person holding the phone has to install it.
- With no internet, the automatic check stays silent. The button says it could not check.
- Development builds do not check.
- Ships as mobile **1.4.0**. Phones on 1.3.0 or older install that one by hand; later versions announce
  themselves.

## Left to the builder

Wording, styling, file names, and whether the four apps share the code or each keep a copy as the update button
does today.
