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
import app.tagtether.databinding.ActivitySettingsBinding
import app.tagtether.databinding.ItemCheckBinding
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * Settings, behind the 20-digit settings code: arming and turning off, the setup checklist, home,
 * the lockdown apps, ending lockdown, and changing the PIN or the code. Open only while a
 * [SettingsSession] is; it closes itself when the session runs out.
 */
class SettingsActivity : AppCompatActivity() {

    private lateinit var b: ActivitySettingsBinding
    private lateinit var prefs: Prefs
    private lateinit var pins: SecretStore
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
        b = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()

        prefs = Prefs(this)
        pins = SecretStore(this, Secret.PIN)

        b.armButton.setOnClickListener { onArmClicked() }
        b.appsButton.setOnClickListener { startActivity(Intent(this, AppPickerActivity::class.java)) }
        b.endLockdownButton.setOnClickListener {
            TetherService.endLockdown(this)
            Toast.makeText(this, R.string.lockdown_ended, Toast.LENGTH_SHORT).show()
        }
        b.pinButton.setOnClickListener { SecretDialogs.change(this, Secret.PIN) { refreshChecks() } }
        b.codeButton.setOnClickListener { SecretDialogs.change(this, Secret.SETTINGS_CODE) {} }
        b.chimeButton.setOnClickListener { playTestChime() }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                combine(MonitorState.state, LockdownState.flow(this@SettingsActivity)) { s, lockdown -> s to lockdown }
                    .collect { (s, lockdown) -> render(s, lockdown) }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (!SettingsSession.isOpen) {
            Toast.makeText(this, R.string.settings_timed_out, Toast.LENGTH_LONG).show()
            finish()
            return
        }
        SettingsSession.touch()
        refreshChecks()
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        SettingsSession.touch()
    }

    override fun onPause() {
        super.onPause()
        // Leaving settings with Back locks them again; going elsewhere keeps them open for a little while.
        if (isFinishing) SettingsSession.close() else SettingsSession.touch()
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
            MaterialAlertDialogBuilder(this)
                .setTitle(R.string.disarm_confirm_title)
                .setMessage(R.string.disarm_confirm_message)
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(R.string.disarm) { _, _ ->
                    TetherService.disarm(this)
                    refreshChecks()
                }
                .show()
        } else {
            TetherService.arm(this)
        }
    }

    // ---- Status ----------------------------------------------------------------------------

    private fun render(s: MonitorSnapshot, lockdown: Boolean) {
        b.tetherStatus.setText(if (s.phase == Phase.IDLE && !prefs.armed) R.string.settings_status_off else R.string.settings_status_on)
        b.armButton.setText(if (isArmed()) R.string.disarm else R.string.arm)
        b.lockdownStatus.setText(if (lockdown) R.string.lockdown_status_on else R.string.lockdown_status_off)
        b.endLockdownButton.isVisible = lockdown
        if ((s.phase == Phase.IDLE) != (lastPhase == Phase.IDLE)) refreshChecks()
        lastPhase = s.phase
    }

    // ---- Checklist -------------------------------------------------------------------------

    private fun refreshChecks() {
        setCheck(
            b.checkPin, pins.isSet, required = true,
            label = R.string.check_pin, detail = getString(if (pins.isSet) R.string.check_pin_ok else R.string.check_pin_detail),
            action = R.string.set,
        ) { SecretDialogs.change(this, Secret.PIN) { refreshChecks() } }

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

        val appsChosen = prefs.lockdownApps.size
        val blockerOn = AppBlocker.isEnabled(this)
        setCheck(
            b.checkBlocker, blockerOn, required = appsChosen > 0,
            label = R.string.check_blocker,
            detail = getString(
                when {
                    blockerOn -> R.string.check_blocker_ok
                    appsChosen > 0 -> R.string.check_blocker_needed
                    else -> R.string.check_blocker_detail
                },
            ),
            action = R.string.turn_on,
        ) { explainBlocker() }

        val batteryOk = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        setCheck(
            b.checkBattery, batteryOk, required = false,
            label = R.string.check_battery, detail = getString(if (batteryOk) R.string.check_battery_ok else R.string.check_battery_detail),
            action = R.string.allow,
        ) {
            @Suppress("BatteryLife") // a sideloaded tether genuinely needs to run all day
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:$packageName".toUri()))
        }

        // Once home is set, lockdown can only end when the phone is seen at home, so location becomes required.
        val home = prefs.home
        val locationOk = Permissions.hasBackgroundLocation(this)
        setCheck(
            b.checkLocation, locationOk, required = home != null,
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

        setCheck(
            b.checkHome, home != null, required = false,
            label = R.string.check_home,
            detail = home?.let { getString(R.string.check_home_ok, it.accuracyM.roundToInt(), HomeZone.DEFAULT_RADIUS_M.roundToInt()) }
                ?: getString(R.string.check_home_detail),
            action = R.string.set_here, alwaysShowAction = true,
        ) { onSetHomeClicked() }
        refreshHomeButton()

        b.appsButton.text = if (appsChosen == 0) {
            getString(R.string.choose_apps_none)
        } else {
            resources.getQuantityString(R.plurals.choose_apps, appsChosen, appsChosen)
        }

        val armed = isArmed()
        val ready = pins.isSet && adminOn && notifOk && fsiOk && (appsChosen == 0 || blockerOn) && (home == null || locationOk)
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

    /** The app blocker is an Accessibility service, which Android guards closely on sideloaded apps. */
    private fun explainBlocker() {
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.blocker_dialog_title)
            .setMessage(R.string.blocker_dialog_message)
            .setPositiveButton(R.string.blocker_open_accessibility) { _, _ ->
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
            .setNeutralButton(R.string.blocker_open_app_info) { _, _ ->
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName".toUri()))
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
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
