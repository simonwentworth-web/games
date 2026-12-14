package app.tagtether

import java.util.UUID

/**
 * Bluetooth SIG 16-bit service UUIDs assigned to Tile, Inc.
 * 0xFEED is what activated Tile tags advertise; 0xFEEC is used before activation.
 */
object TileIds {
    val FEED: UUID = UUID.fromString("0000feed-0000-1000-8000-00805f9b34fb")
    val FEEC: UUID = UUID.fromString("0000feec-0000-1000-8000-00805f9b34fb")

    fun isTileService(uuid: UUID): Boolean = uuid == FEED || uuid == FEEC
}
