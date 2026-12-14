package app.tagtether

import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.os.ParcelUuid
import java.util.UUID

/** Every service UUID a scan result advertises, from both the UUID list and service data. */
fun ScanResult.advertisedServiceUuids(): Set<UUID> {
    val record = scanRecord ?: return emptySet()
    val listed = record.serviceUuids.orEmpty().map { it.uuid }
    val withData = record.serviceData?.keys.orEmpty().map { it.uuid }
    return (listed + withData).toSet()
}

fun ScanResult.looksLikeTile(): Boolean = advertisedServiceUuids().any(TileIds::isTileService)

/** Which advertisements count as "my tag", and the hardware scan filters that find them. */
data class TargetSpec(
    val address: String?,
    val mode: MatchMode,
    val serviceUuids: Set<UUID>,
) {
    /**
     * Android pauses unfiltered scans while the screen is off, so a filter is mandatory.
     * Filters are OR-ed: we add an address filter plus filters on whatever the tag advertises,
     * then confirm the address in [matches]. That keeps working even on phones whose Bluetooth
     * controller mishandles address filters for random-static addresses.
     */
    fun scanFilters(): List<ScanFilter> {
        val filters = mutableListOf<ScanFilter>()
        val uuids = when (mode) {
            MatchMode.EXACT_DEVICE -> {
                address?.let { filters += ScanFilter.Builder().setDeviceAddress(it).build() }
                serviceUuids
            }
            MatchMode.ANY_TILE -> setOf(TileIds.FEED)
        }
        for (uuid in uuids) {
            val parcel = ParcelUuid(uuid)
            filters += ScanFilter.Builder().setServiceUuid(parcel).build()
            filters += ScanFilter.Builder().setServiceData(parcel, ByteArray(0)).build()
        }
        return filters
    }

    fun matches(result: ScanResult): Boolean = when (mode) {
        MatchMode.EXACT_DEVICE -> address != null && result.device.address.equals(address, ignoreCase = true)
        MatchMode.ANY_TILE -> TileIds.FEED in result.advertisedServiceUuids()
    }

    companion object {
        fun from(prefs: Prefs): TargetSpec? {
            val mode = prefs.matchMode
            val address = prefs.tagAddress
            if (mode == MatchMode.EXACT_DEVICE && address == null) return null
            return TargetSpec(address, mode, prefs.tagServiceUuids)
        }
    }
}
