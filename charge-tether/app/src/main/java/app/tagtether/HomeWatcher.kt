package app.tagtether

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.Handler
import android.os.Looper
import android.util.Log

private fun LocationManager.bestProviders(): List<String> =
    if (hasProvider(LocationManager.FUSED_PROVIDER)) {
        listOf(LocationManager.FUSED_PROVIDER)
    } else {
        listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).filter { hasProvider(it) }
    }

/**
 * Background location updates for the home zone, at three rates, all precise:
 *  - NEAR (every 30 s): counting down near home, or on a charger during lockdown, so leaving or
 *    arriving is noticed quickly.
 *  - CHARGING (every 2 minutes): on a charger, to notice it leaving home on one (a car).
 *  - SLOW (every 3 minutes): locked or well away, to save battery.
 * All precise, because the home zone ignores fixes vaguer than 100 m, and power-saving fixes away
 * from Wi-Fi are often far vaguer than that.
 * Mock locations are ignored.
 */
class HomeWatcher(context: Context, private val onLocation: (Location) -> Unit) {
    enum class Mode { OFF, NEAR, CHARGING, SLOW }

    private val appContext = context.applicationContext
    private val lm = appContext.getSystemService(LocationManager::class.java)
    private val listener = LocationListener { loc -> if (!loc.isMock) onLocation(loc) }

    var mode = Mode.OFF
        private set

    fun isLocationEnabled(): Boolean = lm.isLocationEnabled

    @SuppressLint("MissingPermission") // checked via Permissions.hasBackgroundLocation
    fun setMode(newMode: Mode) {
        if (newMode == mode) return
        lm.removeUpdates(listener)
        mode = Mode.OFF
        if (newMode == Mode.OFF || !Permissions.hasBackgroundLocation(appContext)) return
        val request = when (newMode) {
            Mode.NEAR -> LocationRequest.Builder(NEAR_INTERVAL_MS)
                .setQuality(LocationRequest.QUALITY_HIGH_ACCURACY)
                .setMinUpdateIntervalMillis(NEAR_INTERVAL_MS / 2)
            Mode.CHARGING -> LocationRequest.Builder(CHARGING_INTERVAL_MS)
                .setQuality(LocationRequest.QUALITY_HIGH_ACCURACY)
                .setMinUpdateIntervalMillis(NEAR_INTERVAL_MS)
            else -> LocationRequest.Builder(SLOW_INTERVAL_MS)
                .setQuality(LocationRequest.QUALITY_HIGH_ACCURACY)
                .setMinUpdateIntervalMillis(SLOW_INTERVAL_MS / 2)
        }.build()
        try {
            lm.bestProviders().forEach { lm.requestLocationUpdates(it, request, appContext.mainExecutor, listener) }
            mode = newMode
        } catch (e: RuntimeException) {
            Log.w(TAG, "Couldn't request location updates", e)
        }
    }

    fun stop() = setMode(Mode.OFF)

    private companion object {
        const val TAG = "HomeWatcher"
        const val NEAR_INTERVAL_MS = 30_000L
        const val CHARGING_INTERVAL_MS = 2 * 60_000L
        const val SLOW_INTERVAL_MS = 3 * 60_000L
    }
}

/**
 * Collects precise fixes for up to [maxMs] and reports the most accurate one, stopping early
 * once a fix is within [goodEnoughM]. Used by "Set home to here".
 */
class LocationSampler(
    context: Context,
    private val onProgress: (Location) -> Unit,
    private val onDone: (Location?) -> Unit,
    private val maxMs: Long = 25_000L,
    private val goodEnoughM: Float = 12f,
) {
    private val appContext = context.applicationContext
    private val lm = appContext.getSystemService(LocationManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private var best: Location? = null
    private var done = false

    private val listener = LocationListener { loc ->
        if (loc.isMock || !loc.hasAccuracy()) return@LocationListener
        val b = best
        if (b == null || loc.accuracy < b.accuracy) {
            best = loc
            onProgress(loc)
        }
        if (loc.accuracy <= goodEnoughM) finish()
    }

    @SuppressLint("MissingPermission") // checked via Permissions.hasForegroundLocation
    fun start(): Boolean {
        if (!Permissions.hasForegroundLocation(appContext) || !lm.isLocationEnabled) return false
        val request = LocationRequest.Builder(1_000L).setQuality(LocationRequest.QUALITY_HIGH_ACCURACY).build()
        return try {
            lm.bestProviders().forEach { lm.requestLocationUpdates(it, request, appContext.mainExecutor, listener) }
            handler.postDelayed(::finish, maxMs)
            true
        } catch (e: RuntimeException) {
            Log.w("LocationSampler", "Couldn't request location", e)
            false
        }
    }

    fun cancel() {
        done = true
        stopUpdates()
    }

    private fun finish() {
        if (done) return
        done = true
        stopUpdates()
        onDone(best)
    }

    private fun stopUpdates() {
        handler.removeCallbacksAndMessages(null)
        lm.removeUpdates(listener)
    }
}
