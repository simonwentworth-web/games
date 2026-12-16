package app.tagtether

import android.graphics.Typeface
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.textfield.TextInputEditText
import com.google.android.material.textfield.TextInputLayout
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Dialogs for entering, creating and changing the PIN and the settings code. */
object SecretDialogs {

    /** Asks for [secret] and runs [onSuccess] only if it's right (or if none has been set). */
    fun ask(activity: AppCompatActivity, secret: Secret, title: String, onSuccess: () -> Unit) {
        val store = SecretStore(activity, secret)
        val field = field(activity, secret, if (secret == Secret.PIN) R.string.pin_hint else R.string.code_hint)
        MaterialAlertDialogBuilder(activity)
            .setTitle(title)
            .setView(wrap(activity, field.layout))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(android.R.string.ok) { _, _ ->
                val value = field.text()
                activity.lifecycleScope.launch {
                    val result = withContext(Dispatchers.Default) { store.verify(value) }
                    when (result) {
                        SecretStore.Result.Ok, SecretStore.Result.NotSet -> onSuccess()
                        is SecretStore.Result.Wrong -> {
                            val plural = if (secret == Secret.PIN) R.plurals.pin_wrong else R.plurals.code_wrong
                            toast(activity, activity.resources.getQuantityString(plural, result.triesLeft, result.triesLeft))
                        }
                        is SecretStore.Result.LockedOut ->
                            toast(activity, activity.getString(R.string.secret_locked, seconds(result.remainingMs)))
                    }
                }
            }
            .show()
    }

    /** Sets a new [secret]; if one exists, the current one is required first. */
    fun change(activity: AppCompatActivity, secret: Secret, onDone: () -> Unit) {
        if (SecretStore(activity, secret).isSet) {
            val title = if (secret == Secret.PIN) R.string.pin_current_title else R.string.code_current_title
            ask(activity, secret, activity.getString(title)) { create(activity, secret, onDone) }
        } else {
            create(activity, secret, onDone)
        }
    }

    /**
     * The first settings code. If a PIN is already set (an upgrade from version 2, where the PIN
     * turned the tether off), it's asked for first, so whoever has the phone can't make up a code.
     */
    fun createFirstCode(activity: AppCompatActivity, onDone: () -> Unit) {
        if (SecretStore(activity, Secret.PIN).isSet) {
            ask(activity, Secret.PIN, activity.getString(R.string.code_first_pin_title)) {
                create(activity, Secret.SETTINGS_CODE, onDone)
            }
        } else {
            create(activity, Secret.SETTINGS_CODE, onDone)
        }
    }

    private fun create(activity: AppCompatActivity, secret: Secret, onDone: () -> Unit) = when (secret) {
        Secret.PIN -> typeNew(activity, secret, onDone)
        Secret.SETTINGS_CODE -> offerRandomCode(activity, Secret.randomCode(), onDone)
    }

    /** Suggests a random code to write down; "Choose my own" lets the user type one instead. */
    private fun offerRandomCode(activity: AppCompatActivity, code: String, onDone: () -> Unit) {
        val codeView = TextView(activity).apply {
            text = Secret.group(code)
            typeface = Typeface.MONOSPACE
            textSize = 24f
            gravity = Gravity.CENTER
            setTextIsSelectable(true)
            textAlignment = View.TEXT_ALIGNMENT_CENTER
        }
        MaterialAlertDialogBuilder(activity)
            .setTitle(R.string.code_new_title)
            .setMessage(R.string.code_new_message)
            .setView(wrap(activity, codeView))
            .setCancelable(false)
            .setPositiveButton(R.string.code_written_down) { _, _ -> confirmRandomCode(activity, code, onDone) }
            .setNeutralButton(R.string.code_choose_own) { _, _ -> typeNew(activity, Secret.SETTINGS_CODE, onDone) }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /** Makes sure the code was written down correctly before it's saved. */
    private fun confirmRandomCode(activity: AppCompatActivity, code: String, onDone: () -> Unit) {
        val field = field(activity, Secret.SETTINGS_CODE, R.string.code_confirm_hint)
        MaterialAlertDialogBuilder(activity)
            .setTitle(R.string.code_confirm_title)
            .setMessage(R.string.code_confirm_message)
            .setView(wrap(activity, field.layout))
            .setCancelable(false)
            .setNegativeButton(R.string.back) { _, _ -> offerRandomCode(activity, code, onDone) }
            .setPositiveButton(R.string.save) { _, _ ->
                if (field.text() == code) {
                    save(activity, Secret.SETTINGS_CODE, code, onDone)
                } else {
                    toast(activity, activity.getString(R.string.code_confirm_mismatch))
                    offerRandomCode(activity, code, onDone)
                }
            }
            .show()
    }

    private fun typeNew(activity: AppCompatActivity, secret: Secret, onDone: () -> Unit) {
        val pin = secret == Secret.PIN
        val first = field(activity, secret, if (pin) R.string.pin_new_hint else R.string.code_new_hint)
        val second = field(activity, secret, if (pin) R.string.pin_confirm_hint else R.string.code_repeat_hint)
        MaterialAlertDialogBuilder(activity)
            .setTitle(if (pin) R.string.pin_new_title else R.string.code_own_title)
            .setMessage(
                if (pin) {
                    activity.getString(R.string.pin_new_message, secret.minLength, secret.maxLength)
                } else {
                    activity.getString(R.string.code_own_message, secret.maxLength)
                },
            )
            .setView(wrap(activity, first.layout, second.layout))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(R.string.save) { _, _ ->
                val a = first.text()
                val b = second.text()
                when {
                    !secret.isValid(a) -> toast(
                        activity,
                        if (pin) {
                            activity.getString(R.string.pin_invalid, secret.minLength, secret.maxLength)
                        } else {
                            activity.getString(R.string.code_invalid, secret.maxLength)
                        },
                    )
                    a != b -> toast(activity, activity.getString(if (pin) R.string.pin_mismatch else R.string.code_mismatch))
                    else -> save(activity, secret, a, onDone)
                }
            }
            .show()
    }

    private fun save(activity: AppCompatActivity, secret: Secret, value: String, onDone: () -> Unit) {
        activity.lifecycleScope.launch {
            withContext(Dispatchers.Default) { SecretStore(activity, secret).set(value) }
            toast(activity, activity.getString(if (secret == Secret.PIN) R.string.pin_saved else R.string.code_saved))
            onDone()
        }
    }

    private class Field(val layout: TextInputLayout, private val edit: TextInputEditText) {
        fun text(): String = edit.text?.toString().orEmpty().filter { it in '0'..'9' }
    }

    private fun field(activity: AppCompatActivity, secret: Secret, hint: Int): Field {
        val layout = TextInputLayout(activity)
        val edit = TextInputEditText(layout.context).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            filters = arrayOf(InputFilter.LengthFilter(secret.maxLength))
        }
        layout.addView(edit, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        layout.hint = activity.getString(hint)
        layout.endIconMode = TextInputLayout.END_ICON_PASSWORD_TOGGLE
        if (secret.maxLength > Secret.PIN.maxLength) {
            layout.isCounterEnabled = true
            layout.counterMaxLength = secret.maxLength
        }
        return Field(layout, edit)
    }

    private fun wrap(activity: AppCompatActivity, vararg views: View): LinearLayout {
        val pad = (20 * activity.resources.displayMetrics.density).toInt()
        return LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            views.forEach { addView(it) }
        }
    }

    private fun toast(activity: AppCompatActivity, text: String) =
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show()

    fun seconds(ms: Long): Int = ((ms + 999) / 1000).toInt()
}
