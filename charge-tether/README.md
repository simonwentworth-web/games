# Charge Tether

An Android app (Kotlin) that keeps a phone on its charger at home, and locks chosen apps when it
isn't.

- **Tethered.** While the phone is plugged in, nothing happens. Any charger counts: mains, USB or
  wireless.
- **Grace period.** Unplug it at home and a **5-minute grace period** starts. A reminder appears
  with 1 minute left.
- **Locked.** When the grace period runs out, a **soft three-note chime** plays (again every 30 s)
  and the **phone locks**. A friendly "Time to plug in" screen with a PIN pad appears over the lock
  screen.
- **Two ways out.** **Plug it in**, or **enter the PIN**. The PIN gives 5 more minutes, and
  entering it during a countdown adds 5 minutes to what's left. Unlocking with the phone's normal
  screen lock doesn't count: the app locks it again straight away.
- **Away from home.** Take the phone **more than 50 m from home** and the tether **pauses** until it
  comes back. It then starts a fresh 5-minute grace period, giving you time to find the charger.
- **Lockdown.** The apps you choose are **locked** when:
  - the phone **leaves home**, or
  - **time runs out again after the PIN** has bought more (the second grace period ends). The phone
    locks as usual too.

  Opening a locked app shows an "app is locked" screen instead. Lockdown **ends by itself** when the
  phone is **home and on a charger** (wired or wireless). The **20-digit settings code** also ends
  it.
- **Settings code.** A 20-digit code guards the settings screen. That's where you arm the tether or
  turn it off, choose the lockdown apps, set home, and change the PIN or the code. The PIN only
  buys time.

Requires Android 12 or later.

## Install

Build it yourself with Android Studio. You can also use the command line: JDK 17+ and the Android
SDK, with `ANDROID_HOME` set.

```bash
./gradlew assembleDebug
```

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`. Copy it to the phone and open it.

```bash
./gradlew test   # JVM unit tests: tether and lockdown rules, home zone, distance maths, chime, secrets, lockout
```

This is version 3 of the app that used to be called **Tag Tether**. Its application ID
(`app.tagtether`) is unchanged, so a build signed with the same key installs over it. It keeps the
PIN, home, the device-admin approval and, if it was armed, the tether.

## Setup on the phone

1. Open the app and tap **Settings (code)**.
2. The first time, the app suggests a random 20-digit code. **Write it down**, then type it back to
   confirm, or choose your own. If a PIN is already set (an upgrade from version 2), you're asked
   for it first.
3. Work through the checklist:

| Item | Needed? | Why |
| --- | --- | --- |
| PIN | Required | Gives 5 more minutes |
| Screen lock (device admin) | Required | Lets the app lock the phone. Its only policy is force-lock. |
| Notifications | Required | The countdown, the 1-minute reminder and the PIN screen |
| Full-screen alerts | Required (Android 14+) | Puts the PIN pad over the lock screen |
| App blocker (Accessibility) | Required if you choose apps | Notices when a locked app opens and covers it |
| Unrestricted battery | Recommended | Stops the phone from killing the tether. See also [dontkillmyapp.com](https://dontkillmyapp.com). |
| Location: allow all the time | Required if home is set | Tells when the phone leaves home and comes back |
| Home | Optional | Stand at home and tap *Set here*. The app takes the most accurate fix it gets in about 25 s. |

4. Tap **Choose apps to lock** and tick the apps for lockdown. **Include Android's Settings app**,
   so lockdown can't simply be switched off there. The phone app, the home screen and Charge Tether
   itself can't be chosen, so calls (including emergency calls) always work.
5. Tap **Arm**.

**Turning on the app blocker.** Android is strict about Accessibility services in sideloaded apps.
If the switch is greyed out with "Restricted setting", open *App info → ⋮ → Allow restricted
settings* first, then try again. The checklist's *Turn on* button links to both screens. The
blocker only listens for "a new app came to the front". It can't read the screen or what's typed.

Without a home set, lockdown can still start (time running out after the PIN), and plugging in
anywhere ends it.

## If leaving home isn't noticed

Open **Settings → Location check**. While the tether is on, it shows live:
- whether location is being watched, and if not, why (permission, precise location, location
  switched off);
- how often it's checking, how many fixes have arrived and how long ago;
- the last fix: distance from home, accuracy, and whether that counts as inside, outside or unsure;
- whether the phone counts as away;
- whether it's running as a location service.

**Check location now** takes a single reading, with the tether on or off, and says how that fix
would count. Leaving home needs 2 fixes in a row that are *outside*: more than 50 m from home even
at the near edge of the fix's accuracy circle.

## How it works

```
                 plugged in (any state)
        ┌──────────────────────────────────────────────┐
        ▼                                              │
   TETHERED ──unplugged──► GRACE (5 min) ──time up──► LOCKED
                            ▲  │  PIN: +5 min            │ PIN: fresh 5 min
                            │  └─────────────────────────┘
               back within  │
               50 m, still  │      more than 50 m from home
               unplugged    │      (from GRACE or LOCKED)
                            └────── AWAY (paused) ◄──────

   Lockdown, alongside the above:
     starts:  leaving home (even on a charger, e.g. in a car)
              or GRACE → LOCKED after the PIN was used since the phone was last plugged in
     ends:    on a charger AND seen at home in the last 3 minutes
              or the settings code (then it stays off until it next starts)
```

- **Any charger counts.** Mains, USB or wireless all count. The app checks "plugged in" rather
  than "charging", because a full battery or battery protection (holding the charge at 80%) reports
  "not charging" while the phone is still on the charger.
- **Locked means locked.** When time runs out the app calls the device-admin `lockNow()` and posts
  a full-screen notification that opens the PIN pad over the lock screen. If someone unlocks with
  the phone's normal screen lock, the app sees it and locks again. Emergency calls stay available
  from the lock screen.
- **After you plug in or enter the PIN,** the app hands over to Android's normal unlock prompt.
  Apps can't skip the system lock screen, so you still unlock with your fingerprint or phone PIN as
  usual.
- **Locked apps.** During lockdown, opening a chosen app brings up an "app is locked" screen with a
  number pad.
  - The settings code ends lockdown and opens the app.
  - *Go to the home screen* (or Back) leaves it.
  - If lockdown ends while the screen is up (home and plugged in), it closes by itself.
  - If a locked app is already open when lockdown starts, it's covered straight away.
- **Ending lockdown is deliberately strict.** "At home" means a location fix inside 50 m within
  the last 3 minutes, not just "not known to be away". Switching location off, or removing the
  permission, never ends lockdown, and switching it back on doesn't count as coming home. While
  lockdown is on and the phone is on a charger, the app checks location every 30 s, so it ends
  soon after you plug in at home.
- **While settings are open,** apps aren't blocked, so you can open Android's settings from the
  checklist. Settings close after 3 minutes without use, or when you leave them with Back.
- **The home zone leans towards keeping the tether on.**
  - Counting as *away* takes two location fixes in a row where even the nearest edge of the fix's
    accuracy circle is beyond 50 m.
  - Counting as *home* takes one fix inside 50 m.
  - Fixes vaguer than ±100 m and mock locations are ignored.
  - If location is switched off or the permission is removed, the countdown carries on as if the
    phone were at home.
  - The gap between "away" and "home" also stops anyone hovering at the edge to collect fresh
    grace periods.
- **Location checks are rationed.** They're always precise, because fixes vaguer than ±100 m are
  ignored, and power-saving fixes away from Wi-Fi are often much vaguer than that.
  - Every 30 s: while counting down near home, or on a charger during lockdown.
  - Every 2 minutes: on a charger, to notice it leaving home (say, on a car charger).
  - Every 3 minutes: while locked, or more than 1 km away.
- **It runs as a location service** when a home is set and location is allowed all the time. This
  is the documented way for an app to keep getting location updates in the background; otherwise
  Android may cut them to a few an hour. Cached fixes more than 2 minutes old are ignored.
- **It survives restarts.** The state, including lockdown, is saved on every change. After a reboot
  or app update the tether re-arms. An interrupted countdown keeps its remaining time; the
  clock-based fallback is capped at 5 minutes, so changing the clock can't buy time. A phone that
  was locked stays locked.
- **Secrets.** The PIN and the settings code are stored only as salted PBKDF2 hashes. Five wrong
  tries in a row lock entry for 30 s.
- **Battery while counting down.** A wake lock is held only during the countdown and while locked,
  so the timer and the chime keep going with the screen off.

| File | What it does |
| --- | --- |
| `TetherLogic.kt` | The tether and lockdown rules above. Pure Kotlin, unit-tested. |
| `HomeZone.kt` | Away/home decision from location fixes, plus distance maths. Unit-tested. |
| `TetherService.kt` | Foreground service: charger, location, countdown, lock, chime, re-locking, lockdown |
| `HomeWatcher.kt` | Background location updates, and the sampler for "set home here" and "check location now" |
| `LockdownState.kt` | Whether lockdown is on, saved and shared with the app blocker |
| `AppBlockerService.kt` | The Accessibility service that covers locked apps |
| `AppBlockActivity.kt` | "App is locked" screen with the code pad |
| `AppPickerActivity.kt` | Choosing the lockdown apps |
| `MainActivity.kt` | Status, "5 more minutes" and the way into settings |
| `SettingsActivity.kt`, `SettingsSession.kt` | The settings screen and its 3-minute session |
| `LockActivity.kt`, `KeypadController.kt` | "Time to plug in" PIN pad over the lock screen; the shared number pad |
| `Chime.kt`, `ChimePlayer.kt` | Chime synthesis and playback |
| `Secret.kt`, `SecretStore.kt`, `SecretHasher.kt`, `SecretDialogs.kt`, `AttemptLimiter.kt` | PIN and settings code: storage (salted PBKDF2), dialogs, 30 s lockout after 5 wrong tries |
| `DeviceLock.kt` | Device admin receiver and `lockNow()` |

## Limitations

- **Keep the settings code safe.** There's no recovery. Without it, the only way back in is to
  remove the app's device admin (on most phones *Settings → Security → Device admin apps*) and
  uninstall it. That needs the phone unlocked and, during lockdown, Settings not locked, so in
  practice the phone at home on its charger.
- **Lockdown isn't watertight.** It's a strong nudge, not a secure sandbox.
  - Safe mode switches off downloaded apps, including this one.
  - Split-screen and picture-in-picture windows may not be caught.
  - Without Settings on the lockdown list, the app blocker can be switched off in Accessibility
    settings.
- **Power banks.** A power bank in a pocket counts as plugged in, but it doesn't count as home, so
  it won't end lockdown.
- **Turning the phone off.** If someone powers the phone off, the tether stops until it's switched
  back on and unlocked. Then it resumes, and a phone that was locked locks again. Lockdown also
  carries on.
- **The chime is deliberately modest.** It plays on the alarm stream at the phone's own alarm
  volume, raised to 40% only if it's set lower, so it's heard even in silent mode. "Total silence"
  Do Not Disturb can mute it.
- **Location accuracy.** Indoors, phones often only know their position to within 20–50 m, which is
  why leaving home is judged conservatively. You may need to be a little more than 50 m away before
  the tether pauses and lockdown starts. Ending lockdown needs a fix inside 50 m, so if your home
  gets very poor location indoors, it may take a while (or the settings code).
- **Not tested on every phone.** Some manufacturers restrict background services or Accessibility
  services more than stock Android does.
