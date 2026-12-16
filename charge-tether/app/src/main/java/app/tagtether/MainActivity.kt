package app.tagtether

import android.content.Intent
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.isVisible
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.tagtether.databinding.ActivityMainBinding
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.roundToInt

/**
 * The screen anyone can see: the tether's status, "5 more minutes" (PIN) and the way into settings
 * (settings code). Everything that changes how the tether works lives behind the code.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var b: ActivityMainBinding
    private lateinit var prefs: Prefs
    private var lastPhase: Phase? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()
        prefs = Prefs(this)

        b.extendButton.setOnClickListener {
            SecretDialogs.ask(this, Secret.PIN, getString(R.string.extend_title)) { TetherService.extend(this) }
        }
        b.settingsButton.setOnClickListener { openSettings() }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                combine(MonitorState.state, LockdownState.flow(this@MainActivity)) { s, lockdown -> s to lockdown }
                    .collect { (s, lockdown) -> render(s, lockdown) }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // Self-heal: armed, but the service isn't running (e.g. killed and not restarted).
        if (prefs.armed && MonitorState.state.value.phase == Phase.IDLE) TetherService.resume(this)
        // Lockdown belongs to an armed tether; clear any left over from a crash.
        if (!prefs.armed && LockdownState.isActive(this)) LockdownState.set(this, false)
        render(MonitorState.state.value, LockdownState.isActive(this))
    }

    private fun openSettings() {
        val enter = {
            SettingsSession.open()
            startActivity(Intent(this, SettingsActivity::class.java))
        }
        if (SecretStore(this, Secret.SETTINGS_CODE).isSet) {
            SecretDialogs.ask(this, Secret.SETTINGS_CODE, getString(R.string.code_enter_title), enter)
        } else {
            SecretDialogs.createFirstCode(this, enter)
        }
    }

    private fun render(s: MonitorSnapshot, lockdown: Boolean) {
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

        b.lockdownCard.isVisible = lockdown
        if (lockdown) {
            val text = getString(if (prefs.home == null) R.string.lockdown_detail_no_home else R.string.lockdown_detail)
            b.lockdownDetail.text = if (AppBlocker.isEnabled(this)) text else text + "\n" + getString(R.string.lockdown_blocker_off)
        }

        b.extendButton.isVisible = s.phase == Phase.GRACE || s.phase == Phase.LOCKED

        if (s.phase == Phase.LOCKED && lastPhase != Phase.LOCKED &&
            lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        ) {
            startActivity(LockActivity.intent(this))
        }
        lastPhase = s.phase
    }

    private fun clock(ms: Long): String {
        val total = SecretDialogs.seconds(ms)
        return String.format(Locale.US, "%d:%02d", total / 60, total % 60)
    }

    private fun distance(m: Double): String =
        if (m < 1_000) getString(R.string.distance_m, m.roundToInt()) else getString(R.string.distance_km, m / 1_000)
}
