package app.tagtether

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.widget.Toast
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.net.toUri
import androidx.core.view.isVisible
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.tagtether.databinding.ActivityMainBinding
import app.tagtether.databinding.ItemCheckBinding
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private lateinit var b: ActivityMainBinding
    private lateinit var prefs: Prefs
    private lateinit var pins: PinStore
    private val handler = Handler(Looper.getMainLooper())
    private var chime: ChimePlayer? = null
    private var sampler: LocationSampler? = null
    private var setHomeAfterPermission = false
    private var lastPhase: Phase? = null

    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        refreshChecks()
        if (setHomeAfterPermission && Permissions.hasForegroundLocation(this)) startSettingHome()
        setHomeAfterPermission = false
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()

        prefs = Prefs(this)
        pins = PinStore(this)

        b.armButton.setOnClickListener { onArmClicked() }
        b.extendButton.setOnClickListener {
            PinDialogs.askPin(this, getString(R.string.extend_title)) { TetherService.extend(this) }
        }
        b.pinButton.setOnClickListener { PinDialogs.changePin(this) { refreshChecks() } }
        b.chimeButton.setOnClickListener { playTestChime() }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                MonitorState.state.collect { render(it) }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        refreshChecks()
        // Self-heal: armed, but the service isn't running (e.g. killed and not restarted).
        if (prefs.armed && MonitorState.state.value.phase == Phase.IDLE) TetherService.resume(this)
    }

    override fun onStop() {
        super.onStop()
        sampler?.cancel()
        sampler = null
        handler.removeCallbacksAndMessages(null)
        chime?.release()
        chime = null
        refreshHomeButton()
    }

    private fun isArmed() = MonitorState.state.value.phase != Phase.IDLE || prefs.armed

    private fun onArmClicked() {
        if (isArmed()) {
            PinDialogs.askPin(this, getString(R.string.disarm_title)) {
                TetherService.disarm(this)
                refreshChecks()
            }
        } else {
            TetherService.arm(this)
        }
    }

    // ---- Status ----------------------------------------------------------------------------

    private fun render(s: MonitorSnapshot) {
        b.statusTitle.text = when (s.phase) {
            Phase.IDLE -> getString(R.string.status_off)
            Phase.TETHERED -> getString(R.string.status_tethered)
            Phase.GRACE -> getString(R.string.status_grace, clock(s.remainingMs ?: 0))
            Phase.LOCKED -> getString(R.string.status_locked)
            Phase.AWAY -> getString(R.string.status_away)
        }
        val detail = when (s.phase) {
            Phase.IDLE -> getString(R.string.status_off_detail)
            Phase.TETHERED -> getString(R.string.status_tethered_detail)
            Phase.GRACE -> getString(R.string.status_grace_detail)
            Phase.LOCKED -> getString(R.string.status_locked_detail)
            Phase.AWAY -> s.distanceFromHomeM?.let { getString(R.string.status_away_detail, distance(it)) }
                ?: getString(R.string.status_away_detail_nodistance)
        }
        b.statusDetail.text = if (s.locationUnavailable && s.phase != Phase.IDLE) {
            detail + "\n" + getString(R.string.status_location_unavailable)
        } else {
            detail
        }

        b.armButton.setText(if (isArmed()) R.string.disarm else R.string.arm)
        b.extendButton.isVisible = s.phase == Phase.GRACE || s.phase == Phase.LOCKED

        if (s.phase == Phase.LOCKED && lastPhase != Phase.LOCKED &&
            lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        ) {
            startActivity(LockActivity.intent(this))
        }
        if ((s.phase == Phase.IDLE) != (lastPhase == Phase.IDLE)) refreshChecks()
        lastPhase = s.phase
    }

    private fun clock(ms: Long): String {
        val total = PinDialogs.seconds(ms)
        return String.format(Locale.US, "%d:%02d", total / 60, total % 60)
    }

    private fun distance(m: Double): String =
        if (m < 1_000) getString(R.string.distance_m, m.roundToInt()) else getString(R.string.distance_km, m / 1_000)

    // ---- Checklist -------------------------------------------------------------------------

    private fun refreshChecks() {
        setCheck(
            b.checkPin, pins.isSet, required = true,
            label = R.string.check_pin, detail = getString(if (pins.isSet) R.string.check_pin_ok else R.string.check_pin_detail),
            action = R.string.set,
        ) { PinDialogs.changePin(this) { refreshChecks() } }

        val adminOn = DeviceLock.isActive(this)
        setCheck(
            b.checkAdmin, adminOn, required = true,
            label = R.string.check_admin, detail = getString(if (adminOn) R.string.check_admin_ok else R.string.check_admin_detail),
            action = R.string.enable,
        ) { startActivity(DeviceLock.enableIntent(this)) }

        val notifOk = Permissions.hasNotifications(this)
        setCheck(
            b.checkNotifications, notifOk, required = true,
            label = R.string.check_notifications,
            detail = getString(if (notifOk) R.string.check_notifications_ok else R.string.check_notifications_detail),
            action = R.string.grant,
        ) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) request(Manifest.permission.POST_NOTIFICATIONS)
        }

        val fsiOk = Permissions.canShowFullScreen(this)
        setCheck(
            b.checkFullScreen, fsiOk, required = true,
            label = R.string.check_fullscreen, detail = getString(if (fsiOk) R.string.check_fullscreen_ok else R.string.check_fullscreen_detail),
            action = R.string.allow,
        ) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, "package:$packageName".toUri()))
            }
        }

        val batteryOk = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        setCheck(
            b.checkBattery, batteryOk, required = false,
            label = R.string.check_battery, detail = getString(if (batteryOk) R.string.check_battery_ok else R.string.check_battery_detail),
            action = R.string.allow,
        ) {
            @Suppress("BatteryLife") // a sideloaded tether genuinely needs to run all day
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:$packageName".toUri()))
        }

        val locationOk = Permissions.hasBackgroundLocation(this)
        setCheck(
            b.checkLocation, locationOk, required = false,
            label = R.string.check_location,
            detail = getString(
                when {
                    locationOk -> R.string.check_location_ok
                    Permissions.hasForegroundLocation(this) -> R.string.check_location_need_always
                    else -> R.string.check_location_detail
                },
            ),
            action = R.string.allow,
        ) { requestLocation() }

        val home = prefs.home
        setCheck(
            b.checkHome, home != null, required = false,
            label = R.string.check_home,
            detail = home?.let { getString(R.string.check_home_ok, it.accuracyM.roundToInt(), HomeZone.DEFAULT_RADIUS_M.roundToInt()) }
                ?: getString(R.string.check_home_detail),
            action = R.string.set_here, alwaysShowAction = true,
        ) { onSetHomeClicked() }
        refreshHomeButton()

        val armed = isArmed()
        val ready = pins.isSet && adminOn && notifOk && fsiOk
        b.armButton.isEnabled = armed || ready
    }

    private fun setCheck(
        row: ItemCheckBinding,
        ok: Boolean,
        required: Boolean,
        label: Int,
        detail: String,
        action: Int,
        alwaysShowAction: Boolean = false,
        onAction: () -> Unit,
    ) {
        row.icon.text = when {
            ok -> "✓"
            required -> "✗"
            else -> "–"
        }
        row.icon.setTextColor(getColor(if (ok) R.color.ok else if (required) R.color.bad else R.color.warn))
        row.label.setText(label)
        row.detail.text = detail
        row.action.setText(action)
        row.action.visibility = if (ok && !alwaysShowAction) View.GONE else View.VISIBLE
        row.action.setOnClickListener { onAction() }
    }

    private fun request(vararg permissions: String) {
        val missing = permissions.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) return
        // After a "don't ask again" denial the system dialog no longer appears; send the user to Settings.
        val blocked = missing.all { prefs.wasAsked(it) && !shouldShowRequestPermissionRationale(it) }
        if (blocked) {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName".toUri()))
        } else {
            missing.forEach(prefs::markAsked)
            permissionLauncher.launch(missing.toTypedArray())
        }
    }

    /** Precise location first; then "Allow all the time", which Android asks for separately. */
    private fun requestLocation() {
        if (!Permissions.hasForegroundLocation(this)) {
            request(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        } else {
            Toast.makeText(this, R.string.location_always_hint, Toast.LENGTH_LONG).show()
            request(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }

    // ---- Home ------------------------------------------------------------------------------

    private fun onSetHomeClicked() {
        when {
            isArmed() -> Toast.makeText(this, R.string.home_disarm_first, Toast.LENGTH_LONG).show()
            sampler != null -> Unit
            !Permissions.hasForegroundLocation(this) -> {
                setHomeAfterPermission = true
                request(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            }
            else -> startSettingHome()
        }
    }

    private fun startSettingHome() {
        val s = LocationSampler(
            this,
            onProgress = { loc -> b.checkHome.action.text = getString(R.string.home_finding_accuracy, loc.accuracy.roundToInt()) },
            onDone = { loc ->
                sampler = null
                if (loc == null) {
                    Toast.makeText(this, R.string.home_failed, Toast.LENGTH_LONG).show()
                } else {
                    prefs.home = Home(loc.latitude, loc.longitude, loc.accuracy)
                    val msg = if (loc.accuracy > HomeZone.DEFAULT_RADIUS_M / 2) R.string.home_set_rough else R.string.home_set
                    Toast.makeText(this, getString(msg, loc.accuracy.roundToInt()), Toast.LENGTH_LONG).show()
                }
                refreshChecks()
            },
        )
        if (s.start()) {
            sampler = s
            refreshHomeButton()
        } else {
            Toast.makeText(this, R.string.home_failed, Toast.LENGTH_LONG).show()
        }
    }

    private fun refreshHomeButton() {
        if (!::b.isInitialized) return
        val finding = sampler != null
        b.checkHome.action.isEnabled = !finding
        if (finding) b.checkHome.action.setText(R.string.home_finding)
    }

    // ---- Chime -----------------------------------------------------------------------------

    private fun playTestChime() {
        val player = chime ?: ChimePlayer(this).also { chime = it }
        player.play()
        handler.removeCallbacksAndMessages(null)
        handler.postDelayed({
            chime?.release()
            chime = null
        }, 3_000)
    }
}
