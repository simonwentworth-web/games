package app.tagtether

import android.widget.Button
import app.tagtether.databinding.ViewKeypadBinding

/**
 * Drives the on-screen number pad: digits up to [maxLength], ⌫ deletes one (hold to clear), OK
 * submits. [onChange] gets the digits so far; [onSubmit] gets them on OK, after the pad is cleared.
 */
class KeypadController(
    private val keys: ViewKeypadBinding,
    private val maxLength: Int,
    private val onChange: (String) -> Unit,
    private val onSubmit: (String) -> Unit,
) {
    private val entered = StringBuilder()

    init {
        digitKeys().forEachIndexed { digit, button -> button.setOnClickListener { press(digit) } }
        keys.keyBack.setOnClickListener {
            if (entered.isNotEmpty()) {
                entered.deleteCharAt(entered.lastIndex)
                onChange(entered.toString())
            }
        }
        keys.keyBack.setOnLongClickListener {
            clear()
            true
        }
        keys.keyOk.setOnClickListener {
            if (entered.isEmpty()) return@setOnClickListener
            val value = entered.toString()
            clear()
            onSubmit(value)
        }
    }

    fun clear() {
        entered.clear()
        onChange("")
    }

    fun setEnabled(enabled: Boolean) {
        (digitKeys() + keys.keyBack + keys.keyOk).forEach { it.isEnabled = enabled }
    }

    private fun press(digit: Int) {
        if (entered.length >= maxLength) return
        entered.append(digit)
        onChange(entered.toString())
    }

    /** key0..key9, so the index is the digit. */
    private fun digitKeys(): List<Button> = listOf(
        keys.key0, keys.key1, keys.key2, keys.key3, keys.key4, keys.key5, keys.key6, keys.key7, keys.key8, keys.key9,
    )

    companion object {
        /** "●●●● ●●●● ●●" for a long code, so it's clear how far through it you are. */
        fun dots(entered: String, groupSize: Int): String =
            entered.chunked(groupSize).joinToString(" ") { "●".repeat(it.length) }
    }
}
