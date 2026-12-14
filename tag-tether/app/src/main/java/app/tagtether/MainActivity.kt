package app.tagtether

import android.app.NotificationManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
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
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private lateinit var b: ActivityMainBinding
    private lateinit var prefs: Prefs
    private lateinit var pins: PinStore
    private lateinit var scanner: BeaconScanner
    private var lastPhase: Phase? = null

    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        refreshChecks()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()

        prefs = Prefs(this)
        pins = PinStore(this)
        scanner = BeaconScanner(this, onResult = {})

        b.armButton.setOnClickListener { onArmClicked() }
        b.stopAlarmButton.setOnClickListener { startActivity(AlarmActivity.intent(this)) }
        b.calibrateButton.setOnClickListener { startActivity(Intent(this, CalibrationActivity::class.java)) }
        b.pinButton.setOnClickListener { PinDialogs.changePin(this) { refreshChecks() } }
        b.testButton.setOnClickListener {
            MonitorService.testAlarm(this)
            startActivity(AlarmActivity.intent(this))
        }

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
        if (prefs.armed && MonitorState.state.value.phase == Phase.IDLE && Permissions.hasScan(this)) {
            MonitorService.resume(this)
        }
    }

    private fun onArmClicked() {
        val phase = MonitorState.state.value.phase
        if (phase != Phase.IDLE || prefs.armed) {
            PinDialogs.askPin(this, getString(R.string.disarm_title)) {
                MonitorService.disarm(this)
                refreshChecks()
            }
            return
        }
        if (!DeviceLock.isActive(this)) {
            Toast.makeText(this, R.string.arm_without_admin, Toast.LENGTH_LONG).show()
        }
        MonitorService.arm(this)
    }

    private fun render(s: MonitorSnapshot) {
        val armed = s.phase != Phase.IDLE
        b.statusTitle.setText(
            when (s.phase) {
                Phase.IDLE -> R.string.status_disarmed
                Phase.WAITING_FOR_TAG -> R.string.status_waiting
                Phase.IN_RANGE -> R.string.status_in_range
                Phase.WEAK -> R.string.status_weak
                Phase.ALARMING -> if (s.testAlarm) R.string.status_test_alarm else R.string.status_alarming
            },
        )
        b.statusDetail.text = when (s.phase) {
            Phase.IDLE -> getString(R.string.status_idle_detail)
            Phase.WAITING_FOR_TAG -> getString(R.string.status_waiting_detail)
            Phase.IN_RANGE -> getString(R.string.status_signal, s.smoothedRssi?.roundToInt() ?: 0, s.thresholdDbm)
            Phase.WEAK -> if (!s.bluetoothOn) {
                getString(R.string.status_bt_off_detail, PinDialogs.seconds(s.alarmInMs ?: 0))
            } else {
                getString(R.string.status_weak_detail, s.smoothedRssi?.roundToInt() ?: 0, PinDialogs.seconds(s.alarmInMs ?: 0))
            }
            Phase.ALARMING -> getString(R.string.status_alarming_detail)
        }

        b.stopAlarmButton.isVisible = s.phase == Phase.ALARMING
        b.armButton.isVisible = s.phase != Phase.ALARMING
        b.armButton.setText(if (armed || prefs.armed) R.string.disarm else R.string.arm)

        // Settings can't change underneath a running monitor.
        b.calibrateButton.isEnabled = !armed
        b.testButton.isEnabled = !armed && pins.isSet

        if (s.phase == Phase.ALARMING && lastPhase != Phase.ALARMING &&
            lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        ) {
            startActivity(AlarmActivity.intent(this))
        }
        lastPhase = s.phase
        refreshArmEnabled()
    }

    private fun refreshChecks() {
        val permsOk = Permissions.hasAllRuntime(this)
        setCheck(
            b.checkPermissions, permsOk, required = true,
            label = R.string.check_permissions, detail = if (permsOk) R.string.check_permissions_ok else R.string.check_permissions_detail,
            action = R.string.grant,
        ) { requestPermissions() }

        val btOn = scanner.isBluetoothOn()
        setCheck(
            b.checkBluetooth, btOn, required = true,
            label = R.string.check_bluetooth, detail = if (btOn) R.string.check_bluetooth_ok else R.string.check_bluetooth_detail,
            action = R.string.open,
        ) { startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) }

        setCheck(
            b.checkPin, pins.isSet, required = true,
            label = R.string.check_pin, detail = if (pins.isSet) R.string.check_pin_ok else R.string.check_pin_detail,
            action = R.string.set,
        ) { PinDialogs.changePin(this) { refreshChecks() } }

        setCheck(
            b.checkTag, prefs.hasTag, required = true,
            label = R.string.check_tag, detailText = tagSummary(),
            action = R.string.calibrate,
        ) { startActivity(Intent(this, CalibrationActivity::class.java)) }

        val adminOn = DeviceLock.isActive(this)
        setCheck(
            b.checkAdmin, adminOn, required = false,
            label = R.string.check_admin, detail = if (adminOn) R.string.check_admin_ok else R.string.check_admin_detail,
            action = R.string.enable,
        ) { startActivity(DeviceLock.enableIntent(this)) }

        val fsiOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
            getSystemService(NotificationManager::class.java).canUseFullScreenIntent()
        setCheck(
            b.checkFullScreen, fsiOk, required = false,
            label = R.string.check_fullscreen, detail = if (fsiOk) R.string.check_fullscreen_ok else R.string.check_fullscreen_detail,
            action = R.string.allow,
        ) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, "package:$packageName".toUri()))
            }
        }

        val batteryOk = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        setCheck(
            b.checkBattery, batteryOk, required = false,
            label = R.string.check_battery, detail = if (batteryOk) R.string.check_battery_ok else R.string.check_battery_detail,
            action = R.string.allow,
        ) {
            @Suppress("BatteryLife") // a sideloaded anti-theft monitor genuinely needs to run all day
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:$packageName".toUri()))
        }

        refreshArmEnabled()
    }

    private fun refreshArmEnabled() {
        val armed = MonitorState.state.value.phase != Phase.IDLE || prefs.armed
        b.armButton.isEnabled = armed || (Permissions.hasScan(this) && pins.isSet && prefs.hasTag)
        b.testButton.isEnabled = !armed && pins.isSet
    }

    private fun tagSummary(): String {
        if (!prefs.hasTag) return getString(R.string.check_tag_detail)
        val who = if (prefs.matchMode == MatchMode.ANY_TILE) {
            getString(R.string.any_tile_tag)
        } else {
            getString(R.string.tag_label_address, prefs.tagLabel ?: getString(R.string.your_tag), prefs.tagAddress)
        }
        return getString(R.string.check_tag_ok, who, prefs.thresholdDbm, prefs.triggerSeconds)
    }

    private fun requestPermissions() {
        val missing = Permissions.runtime().filter { checkSelfPermission(it) != android.content.pm.PackageManager.PERMISSION_GRANTED }
        // After a "don't ask again" denial the system dialog no longer appears; send the user to Settings.
        val blocked = prefs.askedForPermissions && missing.none { shouldShowRequestPermissionRationale(it) }
        if (blocked) {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName".toUri()))
        } else {
            prefs.askedForPermissions = true
            permissionLauncher.launch(missing.toTypedArray())
        }
    }

    private fun setCheck(
        row: ItemCheckBinding,
        ok: Boolean,
        required: Boolean,
        label: Int,
        detail: Int = 0,
        detailText: String? = null,
        action: Int,
        onAction: () -> Unit,
    ) {
        row.icon.text = when {
            ok -> "✓"
            required -> "✗"
            else -> "!"
        }
        row.icon.setTextColor(
            getColor(
                when {
                    ok -> R.color.ok
                    required -> R.color.bad
                    else -> R.color.warn
                },
            ),
        )
        row.label.setText(label)
        row.detail.text = detailText ?: getString(detail)
        row.action.setText(action)
        row.action.visibility = if (ok && row !== b.checkTag) View.GONE else View.VISIBLE
        row.action.setOnClickListener { onAction() }
    }
}
