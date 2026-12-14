package app.tagtether

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.util.Log

/** Thin wrapper around BluetoothLeScanner. Callbacks arrive on the main thread. */
class BeaconScanner(
    context: Context,
    private val onResult: (ScanResult) -> Unit,
    private val onFailure: (Int) -> Unit = {},
) {
    private val appContext = context.applicationContext
    private val adapter = appContext.getSystemService(BluetoothManager::class.java)?.adapter
    private var callback: ScanCallback? = null

    val isScanning: Boolean get() = callback != null

    fun isBluetoothOn(): Boolean = adapter?.isEnabled == true

    @SuppressLint("MissingPermission") // checked via Permissions.hasScan
    fun start(filters: List<ScanFilter>, scanMode: Int = ScanSettings.SCAN_MODE_LOW_LATENCY): Boolean {
        stop()
        if (!Permissions.hasScan(appContext)) return false
        val scanner = adapter?.takeIf { it.isEnabled }?.bluetoothLeScanner ?: return false
        val settings = ScanSettings.Builder()
            .setScanMode(scanMode)
            .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES)
            .setReportDelay(0)
            .build()
        val cb = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) = onResult(result)
            override fun onBatchScanResults(results: MutableList<ScanResult>) = results.forEach(onResult)
            override fun onScanFailed(errorCode: Int) {
                Log.w(TAG, "BLE scan failed: $errorCode")
                if (callback === this) callback = null
                onFailure(errorCode)
            }
        }
        return try {
            scanner.startScan(filters, settings, cb)
            callback = cb
            true
        } catch (e: RuntimeException) { // SecurityException, or IllegalStateException if BT just turned off
            Log.w(TAG, "startScan failed", e)
            false
        }
    }

    @SuppressLint("MissingPermission") // checked via Permissions.hasScan
    fun stop() {
        val cb = callback ?: return
        callback = null
        if (!Permissions.hasScan(appContext)) return
        try {
            adapter?.takeIf { it.isEnabled }?.bluetoothLeScanner?.stopScan(cb)
        } catch (e: RuntimeException) {
            Log.w(TAG, "stopScan failed", e)
        }
    }

    private companion object {
        const val TAG = "BeaconScanner"
    }
}
