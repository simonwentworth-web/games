package app.tagtether

import android.content.Intent
import android.graphics.drawable.Drawable
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.Toast
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.net.toUri
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.lifecycleScope
import app.tagtether.databinding.ActivityAppPickerBinding
import app.tagtether.databinding.ItemAppBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Chooses the apps that lockdown blocks. Lists every app with a launcher icon, except this one,
 * the phone app (emergency calls) and the home screen. Changes are saved as they're made.
 * Part of settings, so it needs an open [SettingsSession].
 */
class AppPickerActivity : AppCompatActivity() {

    private data class App(val pkg: String, val label: String, val icon: Drawable)

    private lateinit var b: ActivityAppPickerBinding
    private lateinit var prefs: Prefs
    private val selected = mutableSetOf<String>()
    private var all: List<App> = emptyList()
    private var shown: List<App> = emptyList()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        b = ActivityAppPickerBinding.inflate(layoutInflater)
        setContentView(b.root)
        b.root.applySystemBarPadding()
        prefs = Prefs(this)
        selected += prefs.lockdownApps

        b.list.adapter = adapter
        b.list.setOnItemClickListener { _, _, position, _ -> toggle(shown[position]) }
        b.search.doAfterTextChanged { filter() }

        lifecycleScope.launch {
            all = withContext(Dispatchers.Default) { loadApps() }
            b.loading.visibility = View.GONE
            filter()
        }
    }

    override fun onResume() {
        super.onResume()
        if (!SettingsSession.isOpen) {
            Toast.makeText(this, R.string.settings_timed_out, Toast.LENGTH_LONG).show()
            finish()
        }
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        SettingsSession.touch()
    }

    override fun onPause() {
        super.onPause()
        SettingsSession.touch()
    }

    private fun loadApps(): List<App> {
        val pm = packageManager
        fun packagesFor(intent: Intent) = pm.queryIntentActivities(intent, 0).map { it.activityInfo.packageName }
        val excluded = buildSet {
            add(packageName)
            addAll(packagesFor(Intent(Intent.ACTION_DIAL)))
            addAll(packagesFor(Intent(Intent.ACTION_DIAL, "tel:".toUri())))
            addAll(packagesFor(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)))
        }
        return pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.activityInfo.applicationInfo }
            .distinctBy { it.packageName }
            .filter { it.packageName !in excluded }
            .map { App(it.packageName, it.loadLabel(pm).toString(), it.loadIcon(pm)) }
            // Already-chosen apps first, so it's easy to see what's locked.
            .sortedWith(compareBy<App> { it.pkg !in selected }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.label })
    }

    private fun filter() {
        val query = b.search.text?.toString()?.trim().orEmpty()
        shown = if (query.isEmpty()) all else all.filter { it.label.contains(query, ignoreCase = true) }
        adapter.notifyDataSetChanged()
    }

    private fun toggle(app: App) {
        if (!selected.remove(app.pkg)) selected += app.pkg
        prefs.lockdownApps = selected
        adapter.notifyDataSetChanged()
    }

    private val adapter = object : BaseAdapter() {
        override fun getCount() = shown.size
        override fun getItem(position: Int) = shown[position]
        override fun getItemId(position: Int) = position.toLong()

        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val row = convertView?.tag as? ItemAppBinding
                ?: ItemAppBinding.inflate(layoutInflater, parent, false).also { it.root.tag = it }
            val app = shown[position]
            row.icon.setImageDrawable(app.icon)
            row.label.text = app.label
            row.check.isChecked = app.pkg in selected
            return row.root
        }
    }
}
