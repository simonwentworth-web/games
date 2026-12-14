package app.tagtether

import android.bluetooth.le.ScanResult
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.isVisible
import app.tagtether.databinding.ActivityCalibrationBinding
import java.util.Locale
import java.util.UUID
import kotlin.math.roundToInt

/**
 * Step 1: pick the tag from a live list of nearby BLE devices (Tile tags flagged).
 * Step 2: watch its signal live, record "near" and "far" readings, and set the threshold,
 * trigger delay and match mode. A preview runs the real [ProximityDetector] with the
 * on-screen settings, so you can walk around and see exactly when the alarm would fire.
 */
class CalibrationActivity : AppCompatActivity() {

    private lateinit var b: ActivityCalibrationBinding
    private lateinit var prefs: Prefs
    private lateinit var scanner: BeaconScanner
    private val handler = Handler(Looper.getMainLooper())

    private class Seen(val address: String) {
        var name: String? = null
        var isTile = false
        var uuids: Set<UUID> = emptySet()
        var rssi = -127
        var smoothed = -127.0
        var lastSeen = 0L
    }

    private class Recording(val far: Boolean, val endsAt: Long) {
        val samples = ArrayList<Int>()
    }

    private val seen = HashMap<String, Seen>()
    private val listItems = ArrayList<Seen>()
    private lateinit var adapter: ArrayAdapter<Seen>
    private var lastSortAt = 0L

    private var selected: Seen? = null
    private var preview: ProximityDetector? = null
    private val arrivals = ArrayDeque<Long>()
    private var recording: Recording? = null
    private var nearMedian: Int? = null
    private var farMedian: Int? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        b = ActivityCalibrationBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()

        prefs = Prefs(this)
        if (prefs.armed) {
            Toast.makeText(this, R.string.cal_disarm_first, Toast.LENGTH_LONG).show()
            finish()
            return
        }
        scanner = BeaconScanner(this, ::onScanResult)

        setUpPicker()
        setUpControls()

        // Already calibrated: jump straight to step 2 with the saved tag.
        val address = prefs.tagAddress
        if (address != null) {
            val s = Seen(address).apply {
                name = prefs.tagLabel
                isTile = prefs.tagIsTile
                uuids = prefs.tagServiceUuids
            }
            seen[address] = s
            nearMedian = prefs.nearRssi
            farMedian = prefs.farRssi
            select(s, keepReadings = true)
        } else {
            showPicker()
        }
    }

    override fun onResume() {
        super.onResume()
        if (!Permissions.hasScan(this) || !scanner.isBluetoothOn()) {
            b.pickerEmpty.setText(R.string.cal_no_bluetooth)
            b.liveStatus.setText(R.string.cal_no_bluetooth)
        } else {
            // Unfiltered is fine here: the screen is on while this activity is visible.
            scanner.start(emptyList())
        }
        handler.post(refresh)
    }

    override fun onPause() {
        super.onPause()
        scanner.stop()
        handler.removeCallbacks(refresh)
        recording = null
        updateRecordButtons()
    }

    // ---- Step 1: picker --------------------------------------------------------------------

    private fun setUpPicker() {
        adapter = object : ArrayAdapter<Seen>(this, android.R.layout.simple_list_item_2, android.R.id.text1, listItems) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val v = super.getView(position, convertView, parent)
                val s = getItem(position) ?: return v
                v.findViewById<TextView>(android.R.id.text1).text =
                    getString(R.string.cal_row_title, labelFor(s), s.smoothed.roundToInt())
                v.findViewById<TextView>(android.R.id.text2).text =
                    if (s.isTile) getString(R.string.cal_row_tile, s.address) else s.address
                return v
            }
        }
        b.deviceList.adapter = adapter
        b.deviceList.emptyView = b.pickerEmpty
        b.deviceList.setOnItemClickListener { _, _, position, _ -> listItems.getOrNull(position)?.let { select(it) } }
        b.onlyTiles.setOnCheckedChangeListener { _, _ ->
            lastSortAt = 0
            refreshList(SystemClock.elapsedRealtime())
        }
        b.changeTagButton.setOnClickListener { showPicker() }
    }

    private fun showPicker() {
        b.pickerPanel.isVisible = true
        b.calibratePanel.isVisible = false
        recording = null
    }

    private fun select(s: Seen, keepReadings: Boolean = false) {
        val changed = selected?.address != s.address
        selected = s
        if (changed && !keepReadings) {
            nearMedian = null
            farMedian = null
        }
        arrivals.clear()
        b.graph.clear()
        rebuildPreview()
        b.selectedTitle.text = getString(R.string.tag_label_address, labelFor(s), s.address)
        b.modeGroup.isVisible = s.isTile
        if (!s.isTile) b.modeExact.isChecked = true
        b.pickerPanel.isVisible = false
        b.calibratePanel.isVisible = true
        updateReadings()
    }

    private fun refreshList(now: Long) {
        // Re-sort only every few seconds so rows don't jump around under your finger.
        if (now - lastSortAt < SORT_INTERVAL_MS) {
            adapter.notifyDataSetChanged()
            return
        }
        lastSortAt = now
        listItems.clear()
        seen.values
            .filter { now - it.lastSeen < FORGET_DEVICE_MS }
            .filter { !b.onlyTiles.isChecked || it.isTile }
            .sortedByDescending { it.smoothed }
            .take(MAX_ROWS)
            .forEach { listItems += it }
        adapter.notifyDataSetChanged()
        if (listItems.isEmpty()) {
            b.pickerEmpty.setText(if (b.onlyTiles.isChecked && seen.isNotEmpty()) R.string.cal_no_tiles else R.string.cal_listening)
        }
    }

    private fun labelFor(s: Seen): String =
        s.name ?: getString(if (s.isTile) R.string.tile_tag else R.string.ble_device)

    // ---- Scanning --------------------------------------------------------------------------

    private fun onScanResult(result: ScanResult) {
        val now = result.timestampNanos / 1_000_000
        val address = result.device.address
        val s = seen.getOrPut(address) { Seen(address) }
        result.scanRecord?.deviceName?.let { s.name = it }
        val uuids = result.advertisedServiceUuids()
        if (uuids.isNotEmpty()) s.uuids = uuids
        if (uuids.any(TileIds::isTileService)) s.isTile = true
        s.smoothed = if (now - s.lastSeen > 5_000) result.rssi.toDouble() else s.smoothed + 0.3 * (result.rssi - s.smoothed)
        s.rssi = result.rssi
        s.lastSeen = now

        if (selected?.address == address) {
            selected = s
            preview?.addSample(address, result.rssi, now)
            arrivals.addLast(now)
            while (arrivals.size > 30) arrivals.removeFirst()
            b.graph.add(now, result.rssi, preview?.lastSmoothedRssi)
            recording?.samples?.add(result.rssi)
        }
    }

    private val refresh = object : Runnable {
        override fun run() {
            val now = SystemClock.elapsedRealtime()
            if (b.pickerPanel.isVisible) refreshList(now)
            if (b.calibratePanel.isVisible) refreshLive(now)
            handler.postDelayed(this, REFRESH_MS)
        }
    }

    // ---- Step 2: live view + calibration ---------------------------------------------------

    private fun setUpControls() {
        b.thresholdSeek.min = Calibration.MIN_THRESHOLD_DBM
        b.thresholdSeek.max = Calibration.MAX_THRESHOLD_DBM
        b.thresholdSeek.progress = prefs.thresholdDbm
        b.triggerSeek.min = Calibration.MIN_TRIGGER_SECONDS
        b.triggerSeek.max = Calibration.MAX_TRIGGER_SECONDS
        b.triggerSeek.progress = prefs.triggerSeconds
        val listener = object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar, progress: Int, fromUser: Boolean) {
                updateSettingLabels()
                rebuildPreview()
            }

            override fun onStartTrackingTouch(seekBar: SeekBar) = Unit
            override fun onStopTrackingTouch(seekBar: SeekBar) = Unit
        }
        b.thresholdSeek.setOnSeekBarChangeListener(listener)
        b.triggerSeek.setOnSeekBarChangeListener(listener)
        updateSettingLabels()

        if (prefs.matchMode == MatchMode.ANY_TILE) b.modeAnyTile.isChecked = true else b.modeExact.isChecked = true

        b.recordNear.setOnClickListener { startRecording(far = false) }
        b.recordFar.setOnClickListener { startRecording(far = true) }
        b.saveButton.setOnClickListener { save() }
    }

    private fun updateSettingLabels() {
        b.thresholdLabel.text = getString(R.string.cal_threshold_label, b.thresholdSeek.progress)
        b.triggerLabel.text = getString(R.string.cal_trigger_label, b.triggerSeek.progress)
        b.graph.thresholdDbm = b.thresholdSeek.progress
    }

    private fun rebuildPreview() {
        preview = ProximityDetector(b.thresholdSeek.progress, b.triggerSeek.progress * 1000L)
    }

    private fun refreshLive(now: Long) {
        val s = selected ?: return
        val p = preview
        val heardAgo = if (s.lastSeen > 0) now - s.lastSeen else null

        b.liveRssi.text = p?.lastSmoothedRssi?.let { getString(R.string.cal_dbm, it.roundToInt()) } ?: getString(R.string.dash)
        b.liveDetail.text = if (heardAgo == null) {
            getString(R.string.cal_not_heard)
        } else {
            getString(R.string.cal_live_detail, s.rssi, String.format(Locale.US, "%.1f", heardAgo / 1000.0), intervalText())
        }
        if (!scanner.isScanning) b.liveDetail.setText(R.string.cal_no_bluetooth)

        val (text, color) = when (val v = p?.evaluate(now)) {
            null, ProximityDetector.Verdict.WaitingForTag -> getString(R.string.cal_preview_waiting) to R.color.warn
            is ProximityDetector.Verdict.InRange -> getString(R.string.cal_preview_in_range) to R.color.ok
            is ProximityDetector.Verdict.Weak -> getString(R.string.cal_preview_weak, PinDialogs.seconds(v.alarmInMs)) to R.color.warn
            is ProximityDetector.Verdict.Triggered -> getString(R.string.cal_preview_triggered) to R.color.bad
        }
        b.liveStatus.text = text
        b.liveStatus.setTextColor(getColor(color))
        b.graph.invalidate()

        recording?.let { r ->
            if (now >= r.endsAt) finishRecording(r) else updateRecordButtons(PinDialogs.seconds(r.endsAt - now))
        }
    }

    private fun intervalText(): String {
        if (arrivals.size < 3) return getString(R.string.cal_interval_unknown)
        val avgMs = (arrivals.last() - arrivals.first()).toDouble() / (arrivals.size - 1)
        return getString(R.string.cal_interval, String.format(Locale.US, "%.1f", avgMs / 1000.0))
    }

    private fun startRecording(far: Boolean) {
        recording = Recording(far, SystemClock.elapsedRealtime() + Calibration.RECORD_MS)
        updateRecordButtons(PinDialogs.seconds(Calibration.RECORD_MS))
    }

    private fun finishRecording(r: Recording) {
        recording = null
        updateRecordButtons()
        val median = Calibration.median(r.samples)
        if (median == null) {
            Toast.makeText(this, R.string.cal_record_nothing, Toast.LENGTH_LONG).show()
            return
        }
        if (r.far) {
            farMedian = median
            b.thresholdSeek.progress = Calibration.suggestThreshold(median)
        } else {
            nearMedian = median
        }
        updateReadings()
    }

    private fun updateRecordButtons(secondsLeft: Int? = null) {
        val r = recording
        b.recordNear.isEnabled = r == null
        b.recordFar.isEnabled = r == null
        b.recordNear.text = if (r != null && !r.far) getString(R.string.cal_recording, secondsLeft ?: 0) else getString(R.string.cal_record_near)
        b.recordFar.text = if (r != null && r.far) getString(R.string.cal_recording, secondsLeft ?: 0) else getString(R.string.cal_record_far)
    }

    private fun updateReadings() {
        b.nearValue.text = nearMedian?.let { getString(R.string.cal_dbm, it) } ?: getString(R.string.dash)
        b.farValue.text = farMedian?.let { getString(R.string.cal_dbm, it) } ?: getString(R.string.dash)
        val sep = Calibration.separationDb(nearMedian, farMedian)
        b.advice.text = when {
            farMedian == null -> getString(R.string.cal_advice_start)
            sep == null -> getString(R.string.cal_advice_far_only, farMedian)
            Calibration.isSeparationGood(nearMedian, farMedian) == true -> getString(R.string.cal_advice_good, sep, farMedian)
            else -> getString(R.string.cal_advice_poor, sep)
        }
    }

    private fun save() {
        val s = selected ?: return
        prefs.saveTag(s.address, labelFor(s), s.isTile, s.uuids)
        prefs.matchMode = if (s.isTile && b.modeAnyTile.isChecked) MatchMode.ANY_TILE else MatchMode.EXACT_DEVICE
        prefs.thresholdDbm = b.thresholdSeek.progress
        prefs.triggerSeconds = b.triggerSeek.progress
        prefs.nearRssi = nearMedian
        prefs.farRssi = farMedian
        Toast.makeText(this, R.string.cal_saved, Toast.LENGTH_SHORT).show()
        finish()
    }

    private companion object {
        const val REFRESH_MS = 500L
        const val SORT_INTERVAL_MS = 3_000L
        const val FORGET_DEVICE_MS = 30_000L
        const val MAX_ROWS = 25
    }
}
