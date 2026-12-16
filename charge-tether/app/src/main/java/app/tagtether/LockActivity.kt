package app.tagtether

import android.app.KeyguardManager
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
import app.tagtether.databinding.ActivityLockBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Friendly full-screen "time to plug in" screen shown over the lock screen once the grace period
 * runs out. Plugging in closes it automatically; the PIN buys 5 more minutes. It uses its own
 * keypad rather than the soft keyboard, which is unreliable over the lock screen.
 */
class LockActivity : AppCompatActivity() {

    private lateinit var b: ActivityLockBinding
    private lateinit var pins: PinStore
    private val entered = StringBuilder()
    private var sawLocked = false
    private var verifying = false
    private var leaving = false
    private var lockoutJob: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        b = ActivityLockBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()
        pins = PinStore(this)

        // Back does nothing: plugging in or the PIN are the ways out.
        onBackPressedDispatcher.addCallback(this) { }

        keys().forEachIndexed { digit, button -> if (digit <= 9) button.setOnClickListener { press(digit) } }
        b.keyClear.setOnClickListener {
            entered.clear()
            updateDots()
        }
        b.keyOk.setOnClickListener { submit() }
        updateDots()

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                MonitorState.state.collect { s ->
                    if (s.phase == Phase.LOCKED) {
                        sawLocked = true
                    } else if (sawLocked) {
                        leave() // plugged in, PIN entered, or taken away from home
                    }
                }
            }
        }
        // Opened from a stale notification.
        lifecycleScope.launch {
            delay(STALE_CHECK_MS)
            if (!sawLocked) finish()
        }

        pins.lockedForMs().takeIf { it > 0 }?.let { startLockout(it) }
    }

    /** key0..key9, then clear and OK. */
    private fun keys(): List<Button> = listOf(
        b.key0, b.key1, b.key2, b.key3, b.key4, b.key5, b.key6, b.key7, b.key8, b.key9, b.keyClear, b.keyOk,
    )

    private fun press(digit: Int) {
        if (entered.length >= PinHasher.MAX_LENGTH) return
        entered.append(digit)
        b.message.text = ""
        updateDots()
    }

    private fun updateDots() {
        b.dots.text = if (entered.isEmpty()) getString(R.string.lock_enter_pin) else "●".repeat(entered.length)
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
                    TetherService.extend(this@LockActivity)
                    leave()
                }
                is PinStore.Result.Wrong ->
                    b.message.text = resources.getQuantityString(R.plurals.pin_wrong, result.triesLeft, result.triesLeft)
                is PinStore.Result.LockedOut -> startLockout(result.remainingMs)
            }
        }
    }

    /**
     * The tether no longer holds the phone, but Android's own lock screen is still up (apps can't
     * skip it). Bring up its unlock prompt straight away rather than making the user swipe first.
     */
    private fun leave() {
        if (leaving) return
        leaving = true
        val km = getSystemService(KeyguardManager::class.java)
        if (!km.isKeyguardLocked) {
            finish()
            return
        }
        km.requestDismissKeyguard(
            this,
            object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = finish()
                override fun onDismissCancelled() = finish()
                override fun onDismissError() = finish()
            },
        )
    }

    private fun startLockout(ms: Long) {
        lockoutJob?.cancel()
        lockoutJob = lifecycleScope.launch {
            keys().forEach { it.isEnabled = false }
            var left = ms
            while (left > 0) {
                b.message.text = getString(R.string.pin_locked, PinDialogs.seconds(left))
                delay(500)
                left = pins.lockedForMs()
            }
            b.message.text = ""
            keys().forEach { it.isEnabled = true }
        }
    }

    companion object {
        private const val STALE_CHECK_MS = 4_000L

        fun intent(context: Context): Intent =
            Intent(context, LockActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
}
