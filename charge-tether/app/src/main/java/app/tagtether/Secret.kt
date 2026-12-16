package app.tagtether

import java.security.SecureRandom

/**
 * The app's two secrets.
 *  - [PIN]: short, for "5 more minutes" when the phone is counting down or locked.
 *  - [SETTINGS_CODE]: 20 digits, for the settings screen and for unlocking apps during lockdown.
 *
 * [prefix] names the stored keys. "pin" matches the keys the PIN has always used, so it survives
 * the upgrade from version 2.
 */
enum class Secret(val prefix: String, val minLength: Int, val maxLength: Int) {
    PIN("pin", 4, 8),
    SETTINGS_CODE("code", 20, 20);

    fun isValid(value: String): Boolean = value.length in minLength..maxLength && value.all { it in '0'..'9' }

    companion object {
        fun randomCode(length: Int = SETTINGS_CODE.maxLength, random: SecureRandom = SecureRandom()): String =
            buildString(length) { repeat(length) { append('0' + random.nextInt(10)) } }

        /** "12345678" -> "1234 5678", so a long code is easier to read and write down. */
        fun group(value: String, size: Int = 4): String = value.chunked(size).joinToString(" ")
    }
}
