package app.tagtether

import android.text.InputFilter
import android.text.InputType
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

object PinDialogs {

    /** Asks for the PIN and runs [onSuccess] only if it's right. */
    fun askPin(activity: AppCompatActivity, title: String, onSuccess: () -> Unit) {
        val pins = PinStore(activity)
        val field = pinField(activity, R.string.pin_hint)
        MaterialAlertDialogBuilder(activity)
            .setTitle(title)
            .setView(wrap(activity, field))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(android.R.string.ok) { _, _ ->
                val pin = field.text.toString()
                activity.lifecycleScope.launch {
                    val result = withContext(Dispatchers.Default) { pins.verify(pin) }
                    when (result) {
                        PinStore.Result.Ok, PinStore.Result.NotSet -> onSuccess()
                        is PinStore.Result.Wrong -> toast(activity, activity.resources.getQuantityString(R.plurals.pin_wrong, result.triesLeft, result.triesLeft))
                        is PinStore.Result.LockedOut -> toast(activity, activity.getString(R.string.pin_locked, seconds(result.remainingMs)))
                    }
                }
            }
            .show()
    }

    /** Sets a new PIN; if one exists, the current PIN is required first. */
    fun changePin(activity: AppCompatActivity, onDone: () -> Unit) {
        if (PinStore(activity).isSet) {
            askPin(activity, activity.getString(R.string.pin_current_title)) { newPin(activity, onDone) }
        } else {
            newPin(activity, onDone)
        }
    }

    private fun newPin(activity: AppCompatActivity, onDone: () -> Unit) {
        val first = pinField(activity, R.string.pin_new_hint)
        val second = pinField(activity, R.string.pin_confirm_hint)
        MaterialAlertDialogBuilder(activity)
            .setTitle(R.string.pin_new_title)
            .setMessage(activity.getString(R.string.pin_new_message, PinHasher.MIN_LENGTH, PinHasher.MAX_LENGTH))
            .setView(wrap(activity, first, second))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(R.string.save) { _, _ ->
                val a = first.text.toString()
                val b = second.text.toString()
                when {
                    !PinHasher.isValidPin(a) ->
                        toast(activity, activity.getString(R.string.pin_invalid, PinHasher.MIN_LENGTH, PinHasher.MAX_LENGTH))
                    a != b -> toast(activity, activity.getString(R.string.pin_mismatch))
                    else -> activity.lifecycleScope.launch {
                        withContext(Dispatchers.Default) { PinStore(activity).setPin(a) }
                        toast(activity, activity.getString(R.string.pin_saved))
                        onDone()
                    }
                }
            }
            .show()
    }

    private fun pinField(activity: AppCompatActivity, hint: Int) = EditText(activity).apply {
        inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        filters = arrayOf(InputFilter.LengthFilter(PinHasher.MAX_LENGTH))
        setHint(hint)
    }

    private fun wrap(activity: AppCompatActivity, vararg fields: EditText): LinearLayout {
        val pad = (20 * activity.resources.displayMetrics.density).toInt()
        return LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            fields.forEach { addView(it) }
        }
    }

    private fun toast(activity: AppCompatActivity, text: String) =
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show()

    fun seconds(ms: Long): Int = ((ms + 999) / 1000).toInt()
}
