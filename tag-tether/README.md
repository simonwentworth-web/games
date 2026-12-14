# Tag Tether

An Android app (Kotlin) that keeps your phone tethered to a Bluetooth tag, such as a Tile. Keep the
tag on you and the phone in your bag. If the phone moves away from the tag, the app sounds a siren
at full volume, locks the screen and shows a PIN pad over the lock screen. Only your PIN stops it.

- **Foreground service.** Monitoring keeps running with the screen off and comes back after a reboot.
- **Signal rule.** The alarm goes off when the tag's smoothed signal (RSSI) stays below your threshold
  for 10 seconds. You can set anything from 3 to 60 seconds. If the tag goes silent, that counts as
  weak, so switching Bluetooth off sets the alarm off too.
- **Alarm.** A siren generated in code plays on the alarm stream. The volume is forced back to
  maximum every half second, and the phone vibrates.
- **Screen lock.** The screen locks through device admin. The only policy the app asks for is
  force-lock.
- **PIN.** The PIN is stored as a salted PBKDF2 hash. After 5 wrong tries the pad locks for 30 s.
- **Calibration screen.** Pick your tag, watch its signal live on a graph, then record a "near"
  reading and a "far" reading to set the threshold. A live preview shows exactly when the alarm would
  fire with your settings.

Requires Android 12 or later and a phone with Bluetooth LE.

## Install

Build it yourself with Android Studio. You can also use the command line: JDK 17+ and the Android
SDK, with `ANDROID_HOME` set.

```bash
./gradlew assembleDebug
```

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`. Copy it to the phone and open it.
You will need to allow installs from that source.

```bash
./gradlew test   # JVM unit tests: detector, PIN hashing, lockout, calibration maths, siren
```

## Setup on the phone

The main screen has a checklist. Work down it:

1. **Bluetooth scan and notifications.** Tap *Grant*. The app doesn't need location permission.
2. **Bluetooth.** Must be on.
3. **Disarm PIN.** 4 to 8 digits.
4. **Tag.** Opens the calibration screen (below).
5. **Screen lock (device admin).** Recommended. Without it the alarm still sounds, but the phone
   doesn't lock. While device admin is on, Android won't uninstall the app until you turn it off.
   On most phones that's under *Settings → Security → Device admin apps*.
6. **Full-screen alarm.** Recommended, Android 14+. This puts the PIN pad over the lock screen.
7. **Unrestricted battery.** Recommended. Samsung, Xiaomi, OnePlus and others kill background apps
   aggressively. Also check [dontkillmyapp.com](https://dontkillmyapp.com) for your phone.

If Android greys out a toggle with "Restricted setting" (it does this for some sensitive settings
on sideloaded apps), open *App info → ⋮ → Allow restricted settings* and try again.

Then tap **Test alarm** to hear it and try the PIN pad. The test doesn't lock the phone. When
you're ready, tap **Arm**.

## Calibrating

1. **Pick the tag.** Hold the Tile right next to the phone. It will be the Tile at the top of the
   list, with the strongest signal. Untick *Only show Tile tags* to use some other BLE tag.
2. **Record NEAR.** Put the tag where you'll carry it (keys, wallet) and the phone where you'll keep
   it (pocket, bag), then tap the button. The app records the median signal over 8 seconds.
3. **Record FAR.** Move the phone to the distance where the alarm should go off and tap the button.
   That reading becomes the threshold. The app warns you if NEAR and FAR are less than 8 dB apart,
   because a gap that small means false alarms.
4. **Check the preview.** Walk around with the screen open. The preview line runs the same detector
   the service uses, with the on-screen settings.
5. **Save.**

Your body blocks 2.4 GHz well. A tag in your left pocket and a phone in your right can read 10–15 dB
weaker than the same distance in open air, so calibrate in the positions you'll actually use.

The calibration screen also shows how often the tag sends a packet (*"a packet every N s"*). Keep
the trigger time at least 3× that interval. Otherwise a couple of missed packets can set off the
alarm.

## How it works

```
tag advert ──► BLE scan (filtered, low-latency) ──► "is it my tag?" ──► per-address EMA smoothing
                                                                          │
     500 ms tick ◄── wake lock keeps it running with the screen off       ▼
          │                                            last time smoothed RSSI ≥ threshold
          ▼
   now − lastStrong ≥ trigger time ?  ──yes──►  siren + vibrate + lockNow() + full-screen PIN pad
```

- **Nothing triggers until the tag is heard.** After arming, the tag must be heard above the
  threshold once before the alarm can trigger. Until then the status reads *waiting for your tag*.
- **Silence counts as weak.** The countdown is "time since the last strong reading", not "time
  since the last weak one". Walking out of range, switching Bluetooth off and the tag battery dying
  all set the alarm off.
- **The alarm survives restarts.** If the service is killed mid-alarm, the alarm resumes when the
  service restarts. Rebooting doesn't disarm the app either: it re-arms at boot.
- **Scan restarts.** Android quietly downgrades BLE scans that run for 30+ minutes, so the service
  restarts its scan every 25 minutes. Retries are rate-limited to stay under Android's limit of 5
  scan starts per 30 s.
- **Disarming.** The PIN silences the alarm and disarms monitoring. The phone stays locked, so you
  unlock it as normal. Tap **Arm** to start watching again.

| File | What it does |
| --- | --- |
| `ProximityDetector.kt` | The trigger rule. Pure Kotlin, unit-tested. |
| `MonitorService.kt` | Foreground service: scanning, tick, wake lock, alarm, lock |
| `TargetSpec.kt` | Which adverts count as "my tag", and the hardware scan filters |
| `CalibrationActivity.kt`, `RssiGraphView.kt` | Calibration screen |
| `AlarmActivity.kt` | PIN pad shown over the lock screen |
| `AlarmPlayer.kt`, `Siren.kt` | Siren synthesis and playback |
| `PinStore.kt`, `PinHasher.kt`, `AttemptLimiter.kt` | PIN storage, hashing, lockout |
| `DeviceLock.kt` | Device admin receiver and `lockNow()` |

## Tile specifics

- **How a Tile is recognised.** Tile tags advertise the Bluetooth service UUID **0xFEED**. Tiles
  that haven't been activated yet use 0xFEEC. That's how the picker marks a device as a Tile.
- **Matching by address.** The app recognises *your* Tile by its Bluetooth address. In September
  2025, Georgia Tech researchers [found that Tile tags broadcast a static MAC
  address](https://arxiv.org/abs/2510.00350). They tested a Tile Mate. Only the payload ID rotates,
  every 15 minutes, so matching by address works.
- **If your Tile starts changing its address.** Tile has [said it is moving to rotating MAC
  addresses](https://www.theregister.com/2025/09/30/tile_trackers_unencrypted_info/). If a firmware
  update does this, the app stops recognising the tag, so you get a false alarm rather than missing
  a real one. Then switch the calibration screen to **Any Tile tag nearby**. The trade-off: in a
  crowd, someone else's Tile can keep the phone "in range".
- **The Tile app.** The Tile app can stay installed and connected. Tag Tether only listens to
  advertisements and never connects to the tag.

## Limitations

- **Turning the phone off.** If someone powers the phone off, the alarm stops. No app can prevent
  that. Some phones have a setting that requires unlocking before powering off; turn it on if yours
  has one.
- **Do Not Disturb.** "Total silence" can mute alarm-stream sounds. Normal priority modes let
  alarms through.
- **Battery.** Continuous low-latency scanning plus a wake lock uses noticeably more battery than
  normal. How much varies by phone, so check after a day of use.
- **iBeacon and Eddystone.** The app declares `BLUETOOTH_SCAN` with `neverForLocation`, so it needs
  no location permission. In return, Android filters some beacon formats (such as iBeacon and
  Eddystone) out of the scan results. Tile tags aren't affected. To support those beacons, remove
  the flag in `AndroidManifest.xml` and add `ACCESS_FINE_LOCATION` and `ACCESS_BACKGROUND_LOCATION`.
- **Not a Tile product.** Tag Tether isn't affiliated with Tile or Life360. It only listens to the
  advertisements the tag broadcasts publicly.
