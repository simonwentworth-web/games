package app.tagtether

import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.os.SystemClock
import android.util.AttributeSet
import android.view.View
import com.google.android.material.color.MaterialColors

/** Scrolling chart of the last minute of RSSI: raw readings as dots, smoothed as a line. */
class RssiGraphView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
) : View(context, attrs) {

    private data class Point(val at: Long, val raw: Int, val smoothed: Double?)

    private val points = ArrayDeque<Point>()
    private val windowMs = 60_000L
    private val minDbm = -105
    private val maxDbm = -25

    var thresholdDbm: Int = Calibration.DEFAULT_THRESHOLD_DBM
        set(value) {
            field = value
            invalidate()
        }

    private val density = resources.displayMetrics.density
    private val onSurface = MaterialColors.getColor(this, com.google.android.material.R.attr.colorOnSurface)
    private val primary = MaterialColors.getColor(this, androidx.appcompat.R.attr.colorPrimary)
    private val error = MaterialColors.getColor(this, androidx.appcompat.R.attr.colorError)

    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = onSurface
        alpha = 40
        strokeWidth = density
    }
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = onSurface
        alpha = 150
        textSize = 10 * density
    }
    private val rawPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = onSurface
        alpha = 110
    }
    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = primary
        style = Paint.Style.STROKE
        strokeWidth = 2.5f * density
        strokeJoin = Paint.Join.ROUND
    }
    private val thresholdPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = error
        style = Paint.Style.STROKE
        strokeWidth = 2 * density
        pathEffect = DashPathEffect(floatArrayOf(8 * density, 6 * density), 0f)
    }
    private val path = Path()

    fun add(at: Long, raw: Int, smoothed: Double?) {
        points.addLast(Point(at, raw, smoothed))
        trim(at)
    }

    fun clear() {
        points.clear()
        invalidate()
    }

    private fun trim(now: Long) {
        while (points.isNotEmpty() && now - points.first().at > windowMs) points.removeFirst()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val now = SystemClock.elapsedRealtime()
        trim(now)
        val left = 34 * density
        val w = width - left
        val h = height.toFloat()
        fun y(dbm: Double) = (h * (maxDbm - dbm) / (maxDbm - minDbm)).toFloat()
        fun x(at: Long) = left + w * (1f - (now - at).toFloat() / windowMs)

        var d = -30
        while (d >= -100) {
            val yy = y(d.toDouble())
            canvas.drawLine(left, yy, width.toFloat(), yy, gridPaint)
            canvas.drawText(d.toString(), 2 * density, yy + 4 * density, labelPaint)
            d -= 10
        }

        val ty = y(thresholdDbm.toDouble())
        canvas.drawLine(left, ty, width.toFloat(), ty, thresholdPaint)

        val r = 2.2f * density
        for (p in points) canvas.drawCircle(x(p.at), y(p.raw.toDouble()), r, rawPaint)

        path.reset()
        var started = false
        for (p in points) {
            val s = p.smoothed ?: continue
            if (!started) path.moveTo(x(p.at), y(s)) else path.lineTo(x(p.at), y(s))
            started = true
        }
        if (started) canvas.drawPath(path, linePaint)
    }
}
