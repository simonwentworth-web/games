# Charge Tether

An Android app (Kotlin) that keeps a phone on its charger at home.

- **Tethered.** While the phone is plugged in, nothing happens.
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
  This part is optional and needs location permission set to "Allow all the time".

Requires Android 12 or later.

## Install

Build it yourself with Android Studio. You can also use the command line: JDK 17+ and the Android
SDK, with `ANDROID_HOME` set.

```bash
./gradlew assembleDebug
```

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`. Copy it to the phone and open it.

```bash
./gradlew test   # JVM unit tests: tether rules, home zone, distance maths, chime, PIN, lockout
```

This is version 2 of the app that used to be called **Tag Tether**. Its application ID
(`app.tagtether`) is unchanged, so a build signed with the same key installs over it and keeps the
PIN and the device-admin approval.

## Setup on the phone

The main screen has a checklist:

| Item | Needed? | Why |
| --- | --- | --- |
| PIN | Required | Gives 5 more minutes; turns the tether off |
| Screen lock (device admin) | Required | Lets the app lock the phone. Its only policy is force-lock. |
| Notifications | Required | The countdown, the 1-minute reminder and the PIN screen |
| Full-screen alerts | Required (Android 14+) | Puts the PIN pad over the lock screen |
| Unrestricted battery | Recommended | Stops the phone from killing the tether. See also [dontkillmyapp.com](https://dontkillmyapp.com). |
| Location: allow all the time | Optional | Needed for the away-from-home pause |
| Home | Optional | Stand at home and tap *Set here*. The app takes the most accurate fix it gets in about 25 s. |

If Android greys out a toggle with "Restricted setting" (it does this for some sensitive settings
on sideloaded apps), open *App info → ⋮ → Allow restricted settings* and try again.

Then tap **Arm**. Turning the tether off, and changing home, both need the PIN.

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
- **The home zone leans towards keeping the tether on.**
  - Counting as *away* takes two location fixes in a row where even the nearest edge of the fix's
    accuracy circle is beyond 50 m.
  - Counting as *home* takes one fix inside 50 m.
  - Fixes vaguer than ±100 m and mock locations are ignored.
  - If location is switched off or the permission is removed, the phone counts as home.
  - The gap between "away" and "home" also stops anyone hovering at the edge to collect fresh
    grace periods.
- **Location checks are rationed.** Precise checks run every 30 s while the grace period is
  counting down or the phone is near home. Coarser checks run every 3 minutes while it's locked or
  more than 1 km away. There are no checks at all while it's plugged in.
- **It survives restarts.** The state is saved on every change. After a reboot or app update the
  tether re-arms. An interrupted countdown keeps its remaining time; the clock-based fallback is
  capped at 5 minutes, so changing the clock can't buy time. A phone that was locked stays locked.
- **Battery while counting down.** A wake lock is held only during the countdown and while locked,
  so the timer and the chime keep going with the screen off.

| File | What it does |
| --- | --- |
| `TetherLogic.kt` | The state machine above. Pure Kotlin, unit-tested. |
| `HomeZone.kt` | Away/home decision from location fixes, plus distance maths. Unit-tested. |
| `TetherService.kt` | Foreground service: charger, location, countdown, lock, chime, re-locking |
| `HomeWatcher.kt` | Background location updates, and the "set home here" sampler |
| `LockActivity.kt` | "Time to plug in" PIN pad over the lock screen |
| `Chime.kt`, `ChimePlayer.kt` | Chime synthesis and playback |
| `PinStore.kt`, `PinHasher.kt`, `AttemptLimiter.kt` | PIN storage (salted PBKDF2), 30 s lockout after 5 wrong tries |
| `DeviceLock.kt` | Device admin receiver and `lockNow()` |

## Limitations

- **Power banks.** A power bank in a pocket counts as plugged in.
- **Turning the phone off.** If someone powers the phone off, the tether stops until it's switched
  back on and unlocked. Then it resumes, and a phone that was locked locks again.
- **The chime is deliberately modest.** It plays on the alarm stream at the phone's own alarm
  volume, raised to 40% only if it's set lower, so it's heard even in silent mode. "Total silence"
  Do Not Disturb can mute it.
- **Location accuracy.** Indoors, phones often only know their position to within 20–50 m, which is
  why leaving home is judged conservatively. You may need to be a little more than 50 m away before
  the tether pauses.
- **Uninstalling.** Turning device admin off (on most phones *Settings → Security → Device admin
  apps*) is needed to uninstall. That requires the phone to be unlocked, which in practice means
  plugged in or the PIN entered.
