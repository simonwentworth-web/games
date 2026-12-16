package app.tagtether

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.tagtether.databinding.ActivityBlockBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * "This app is locked" screen, put over a locked app during lockdown by [AppBlockerService].
 * The 20-digit settings code ends lockdown and opens the app; otherwise the only way on is the
 * home screen. It closes by itself if lockdown ends (home and on a charger).
 */
class AppBlockActivity : AppCompatActivity() {

    private lateinit var b: ActivityBlockBinding
    private lateinit var codes: SecretStore
    private lateinit var keypad: KeypadController
    private var blockedPackage: String? = null
    private var verifying = false
    private var lockoutJob: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        b = ActivityBlockBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()
        codes = SecretStore(this, Secret.SETTINGS_CODE)

        // Back would return to the locked app, so it goes to the home screen instead.
        onBackPressedDispatcher.addCallback(this) { goHome() }
        b.closeButton.setOnClickListener { goHome() }

        keypad = KeypadController(b.keypad, Secret.SETTINGS_CODE.maxLength, onChange = ::showEntered, onSubmit = ::submit)
        showApp(intent)
        showEntered("")

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                LockdownState.flow(this@AppBlockActivity).collect { on -> if (!on) finish() }
            }
        }
        codes.lockedForMs().takeIf { it > 0 }?.let { startLockout(it) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        showApp(intent)
        keypad.clear()
    }

    private fun showApp(intent: Intent) {
        val pkg = intent.getStringExtra(EXTRA_PACKAGE)
        blockedPackage = pkg
        val info = pkg?.let {
            try {
                packageManager.getApplicationInfo(it, 0)
            } catch (_: PackageManager.NameNotFoundException) {
                null
            }
        }
        val label = info?.loadLabel(packageManager)?.toString() ?: getString(R.string.block_this_app)
        b.title.text = getString(R.string.block_title, label)
        if (info != null) b.appIcon.setImageDrawable(info.loadIcon(packageManager)) else b.appIcon.setImageDrawable(null)
    }

    private fun showEntered(entered: String) {
        b.dots.text = if (entered.isEmpty()) getString(R.string.block_enter_code) else KeypadController.dots(entered, 4)
        if (entered.isNotEmpty() && lockoutJob?.isActive != true) b.message.text = ""
    }

    private fun submit(code: String) {
        if (verifying) return
        verifying = true
        lifecycleScope.launch {
            val result = withContext(Dispatchers.Default) { codes.verify(code) }
            verifying = false
            when (result) {
                SecretStore.Result.Ok, SecretStore.Result.NotSet -> unlock()
                is SecretStore.Result.Wrong ->
                    b.message.text = resources.getQuantityString(R.plurals.code_wrong, result.triesLeft, result.triesLeft)
                is SecretStore.Result.LockedOut -> startLockout(result.remainingMs)
            }
        }
    }

    private fun unlock() {
        TetherService.endLockdown(this)
        // Same as tapping the app's icon: it comes back as it was.
        blockedPackage?.let { packageManager.getLaunchIntentForPackage(it) }?.let { launch ->
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
            runCatching { startActivity(launch) }
        }
        finish()
    }

    private fun goHome() {
        startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    private fun startLockout(ms: Long) {
        lockoutJob?.cancel()
        lockoutJob = lifecycleScope.launch {
            keypad.setEnabled(false)
            var left = ms
            while (left > 0) {
                b.message.text = getString(R.string.secret_locked, SecretDialogs.seconds(left))
                delay(500)
                left = codes.lockedForMs()
            }
            b.message.text = ""
            keypad.setEnabled(true)
        }
    }

    companion object {
        private const val EXTRA_PACKAGE = "app.tagtether.extra.PACKAGE"

        fun intent(context: Context, blockedPackage: String): Intent =
            Intent(context, AppBlockActivity::class.java)
                .putExtra(EXTRA_PACKAGE, blockedPackage)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
