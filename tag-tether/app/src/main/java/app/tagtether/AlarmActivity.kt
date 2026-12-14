package app.tagtether

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import android.widget.Button
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.tagtether.databinding.ActivityAlarmBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Full-screen PIN pad shown over the lock screen while the alarm sounds.
 * The phone itself stays locked: the PIN only silences the alarm and disarms monitoring.
 * It uses its own keypad rather than the soft keyboard, which is unreliable over the keyguard.
 */
class AlarmActivity : AppCompatActivity() {

    private lateinit var b: ActivityAlarmBinding
    private lateinit var pins: PinStore
    private val entered = StringBuilder()
    private var sawAlarm = false
    private var verifying = false
    private var lockoutJob: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        b = ActivityAlarmBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()
        pins = PinStore(this)

        // Back does nothing: only the PIN ends the alarm (closing this screen doesn't stop the siren anyway).
        onBackPressedDispatcher.addCallback(this) { }

        val digits = listOf(b.key0, b.key1, b.key2, b.key3, b.key4, b.key5, b.key6, b.key7, b.key8, b.key9)
        digits.forEachIndexed { digit, button -> button.setOnClickListener { press(digit) } }
        b.keyClear.setOnClickListener {
            entered.clear()
            updateDots()
        }
        b.keyOk.setOnClickListener { submit() }
        updateDots()

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                MonitorState.state.collect { s ->
                    if (s.phase == Phase.ALARMING) {
                        sawAlarm = true
                        b.subtitle.setText(if (s.testAlarm) R.string.alarm_subtitle_test else R.string.alarm_subtitle)
                    } else if (sawAlarm) {
                        finish() // disarmed (here or from the main screen)
                    }
                }
            }
        }
        // Opened from a stale notification, or the test alarm never started.
        lifecycleScope.launch {
            delay(STALE_CHECK_MS)
            if (!sawAlarm) finish()
        }

        pins.lockedForMs().takeIf { it > 0 }?.let { startLockout(it) }
    }

    private fun press(digit: Int) {
        if (entered.length >= PinHasher.MAX_LENGTH) return
        entered.append(digit)
        b.message.text = ""
        updateDots()
    }

    private fun updateDots() {
        b.dots.text = if (entered.isEmpty()) getString(R.string.alarm_enter_pin) else "●".repeat(entered.length)
    }

    private fun submit() {
        if (verifying || entered.isEmpty()) return
        verifying = true
        val pin = entered.toString()
        entered.clear()
        updateDots()
        lifecycleScope.launch {
            val result = withContext(Dispatchers.Default) { pins.verify(pin) }
            verifying = false
            when (result) {
                PinStore.Result.Ok, PinStore.Result.NotSet -> {
                    MonitorService.disarm(this@AlarmActivity)
                    finish()
                }
                is PinStore.Result.Wrong -> b.message.text = resources.getQuantityString(R.plurals.pin_wrong, result.triesLeft, result.triesLeft)
                is PinStore.Result.LockedOut -> startLockout(result.remainingMs)
            }
        }
    }

    private fun startLockout(ms: Long) {
        lockoutJob?.cancel()
        lockoutJob = lifecycleScope.launch {
            setKeypadEnabled(false)
            var left = ms
            while (left > 0) {
                b.message.text = getString(R.string.pin_locked, PinDialogs.seconds(left))
                delay(500)
                left = pins.lockedForMs()
            }
            b.message.text = ""
            setKeypadEnabled(true)
        }
    }

    private fun setKeypadEnabled(enabled: Boolean) {
        listOf<Button>(
            b.key0, b.key1, b.key2, b.key3, b.key4, b.key5, b.key6, b.key7, b.key8, b.key9, b.keyClear, b.keyOk,
        ).forEach { it.isEnabled = enabled }
    }

    companion object {
        private const val STALE_CHECK_MS = 4_000L

        fun intent(context: Context): Intent =
            Intent(context, AlarmActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
}
