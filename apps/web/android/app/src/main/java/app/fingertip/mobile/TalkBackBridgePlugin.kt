package app.fingertip.mobile

import android.content.Context
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.accessibility.AccessibilityManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "TalkBackBridge")
class TalkBackBridgePlugin : Plugin() {

    private data class CanvasRegion(
        val active: Boolean = false,
        val leftFrac: Float = 0f,
        val topFrac: Float = 0f,
        val rightFrac: Float = 0f,
        val bottomFrac: Float = 0f,
    )

    private val stateLock = Any()

    private var canvasRegion: CanvasRegion = CanvasRegion()
    private var inCanvasHover: Boolean = false
    private var lastMoveEmitMs: Long = 0L
    private var lastXFrac: Float = 0.5f
    private var lastYFrac: Float = 0.5f
    private var lastReportedTouchExploration: Boolean? = null
    private var lastReportedScreenReader: Boolean? = null
    private var destroyed: Boolean = false

    private var accessibilityManager: AccessibilityManager? = null
    private var touchExplorationListener: AccessibilityManager.TouchExplorationStateChangeListener? = null
    private var accessibilityStateListener: AccessibilityManager.AccessibilityStateChangeListener? = null

    override fun load() {
        super.load()
        val am = resolveAccessibilityManager()
        accessibilityManager = am

        val (initialTouchExploration, initialScreenReader) = readAccessibilityState(am)
        synchronized(stateLock) {
            destroyed = false
            lastReportedTouchExploration = initialTouchExploration
            lastReportedScreenReader = initialScreenReader
        }

        if (am != null) {
            val touchListener = AccessibilityManager.TouchExplorationStateChangeListener { enabled ->
                handleAccessibilityStateChanged(touchExplorationOverride = enabled)
            }
            val a11yListener = AccessibilityManager.AccessibilityStateChangeListener { enabled ->
                handleAccessibilityStateChanged(screenReaderOverride = enabled)
            }
            touchExplorationListener = touchListener
            accessibilityStateListener = a11yListener
            runCatching {
                am.addTouchExplorationStateChangeListener(touchListener)
            }
            runCatching {
                am.addAccessibilityStateChangeListener(a11yListener)
            }
        }
    }

    override fun handleOnPause() {
        super.handleOnPause()
        resetHoverState()
    }

    override fun handleOnDestroy() {
        resetHoverState()
        synchronized(stateLock) {
            destroyed = true
            inCanvasHover = false
            lastMoveEmitMs = 0L
            canvasRegion = CanvasRegion()
        }

        val am = accessibilityManager
        val touchListener = touchExplorationListener
        val a11yListener = accessibilityStateListener
        touchExplorationListener = null
        accessibilityStateListener = null
        accessibilityManager = null

        if (am != null) {
            if (touchListener != null) {
                runCatching {
                    am.removeTouchExplorationStateChangeListener(touchListener)
                }
            }
            if (a11yListener != null) {
                runCatching {
                    am.removeAccessibilityStateChangeListener(a11yListener)
                }
            }
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getState(call: PluginCall) {
        val (touchExplorationEnabled, screenReaderEnabled) = readAccessibilityState()
        call.resolve(buildStatePayload(touchExplorationEnabled, screenReaderEnabled))
    }

    @PluginMethod
    fun setCanvasRegion(call: PluginCall) {
        val requestedActive = call.getBoolean("active", false) == true
        val rawLeft = call.getDouble("leftFrac")
        val rawTop = call.getDouble("topFrac")
        val rawRight = call.getDouble("rightFrac")
        val rawBottom = call.getDouble("bottomFrac")

        val nextRegion = if (
            requestedActive &&
            rawLeft != null && rawLeft.isFinite() &&
            rawTop != null && rawTop.isFinite() &&
            rawRight != null && rawRight.isFinite() &&
            rawBottom != null && rawBottom.isFinite()
        ) {
            val left = rawLeft.toFloat().coerceIn(0f, 1f)
            val top = rawTop.toFloat().coerceIn(0f, 1f)
            val right = rawRight.toFloat().coerceIn(0f, 1f)
            val bottom = rawBottom.toFloat().coerceIn(0f, 1f)
            if (left < right && top < bottom) {
                CanvasRegion(
                    active = true,
                    leftFrac = left,
                    topFrac = top,
                    rightFrac = right,
                    bottomFrac = bottom,
                )
            } else {
                CanvasRegion()
            }
        } else {
            CanvasRegion()
        }

        var endPayload: JSObject? = null
        synchronized(stateLock) {
            if (!destroyed) {
                canvasRegion = nextRegion
                if (!nextRegion.active && inCanvasHover) {
                    inCanvasHover = false
                    lastMoveEmitMs = 0L
                    endPayload = buildHoverPayload(
                        phase = PHASE_END,
                        xFrac = lastXFrac,
                        yFrac = lastYFrac,
                        timestampMs = SystemClock.uptimeMillis(),
                    )
                }
            }
        }

        endPayload?.let { emitEvent(EVENT_DIRECT_HOVER, it) }
        call.resolve()
    }

    /**
     * Intercepts Android TalkBack Explore-by-Touch ACTION_HOVER_* events strictly within the
     * active normalized canvas bounds so TalkBack stays silent on the tactile drawing while
     * continuing to navigate app chrome (top header, Menu, bottom Voice button, open dialogs).
     */
    fun handleWebViewHover(view: View, event: MotionEvent): Boolean {
        val action = event.actionMasked
        if (
            action != MotionEvent.ACTION_HOVER_ENTER &&
            action != MotionEvent.ACTION_HOVER_MOVE &&
            action != MotionEvent.ACTION_HOVER_EXIT
        ) {
            return false
        }

        val nowMs = resolveEventTimestampMs(event)
        val touchExplorationEnabled = isTouchExplorationActive()
        val width = view.width
        val height = view.height
        val rawX = event.x
        val rawY = event.y
        val hasValidCoords = width > 0 && height > 0 && rawX.isFinite() && rawY.isFinite()

        var payloadToEmit: JSObject? = null
        var consume = false

        synchronized(stateLock) {
            if (destroyed) {
                return false
            }

            if (!touchExplorationEnabled || !canvasRegion.active) {
                if (inCanvasHover) {
                    inCanvasHover = false
                    lastMoveEmitMs = 0L
                    payloadToEmit = buildHoverPayload(PHASE_END, lastXFrac, lastYFrac, nowMs)
                }
                consume = false
            } else if (!hasValidCoords) {
                if (inCanvasHover) {
                    inCanvasHover = false
                    lastMoveEmitMs = 0L
                    payloadToEmit = buildHoverPayload(PHASE_END, lastXFrac, lastYFrac, nowMs)
                }
                consume = false
            } else {
                val xFrac = (rawX / width.toFloat()).coerceIn(0f, 1f)
                val yFrac = (rawY / height.toFloat()).coerceIn(0f, 1f)
                val inside = xFrac in canvasRegion.leftFrac..canvasRegion.rightFrac &&
                    yFrac in canvasRegion.topFrac..canvasRegion.bottomFrac

                when (action) {
                    MotionEvent.ACTION_HOVER_ENTER,
                    MotionEvent.ACTION_HOVER_MOVE,
                    -> {
                        if (inside) {
                            lastXFrac = xFrac
                            lastYFrac = yFrac
                            consume = true
                            if (!inCanvasHover) {
                                inCanvasHover = true
                                lastMoveEmitMs = nowMs
                                payloadToEmit = buildHoverPayload(PHASE_START, xFrac, yFrac, nowMs)
                            } else {
                                val elapsedMs = nowMs - lastMoveEmitMs
                                if (elapsedMs >= MOVE_THROTTLE_MS || elapsedMs < 0L) {
                                    lastMoveEmitMs = nowMs
                                    payloadToEmit = buildHoverPayload(PHASE_MOVE, xFrac, yFrac, nowMs)
                                }
                            }
                        } else {
                            consume = false
                            if (inCanvasHover) {
                                inCanvasHover = false
                                lastMoveEmitMs = 0L
                                lastXFrac = xFrac
                                lastYFrac = yFrac
                                payloadToEmit = buildHoverPayload(PHASE_END, xFrac, yFrac, nowMs)
                            }
                        }
                    }

                    MotionEvent.ACTION_HOVER_EXIT -> {
                        if (inCanvasHover) {
                            inCanvasHover = false
                            lastMoveEmitMs = 0L
                            lastXFrac = xFrac
                            lastYFrac = yFrac
                            payloadToEmit = buildHoverPayload(PHASE_END, xFrac, yFrac, nowMs)
                            consume = true
                        } else {
                            consume = false
                        }
                    }
                }
            }
        }

        payloadToEmit?.let { emitEvent(EVENT_DIRECT_HOVER, it) }
        return consume
    }

    /**
     * Immediately terminates any active direct-hover trace so app backgrounding, window focus
     * loss, or teardown never leaves a stuck finger tracing state in JS.
     */
    fun resetHoverState() {
        var endPayload: JSObject? = null
        synchronized(stateLock) {
            if (!destroyed && inCanvasHover) {
                inCanvasHover = false
                lastMoveEmitMs = 0L
                endPayload = buildHoverPayload(
                    phase = PHASE_END,
                    xFrac = lastXFrac,
                    yFrac = lastYFrac,
                    timestampMs = SystemClock.uptimeMillis(),
                )
            }
        }
        endPayload?.let { emitEvent(EVENT_DIRECT_HOVER, it) }
    }

    private fun handleAccessibilityStateChanged(
        touchExplorationOverride: Boolean? = null,
        screenReaderOverride: Boolean? = null,
    ) {
        val am = accessibilityManager ?: resolveAccessibilityManager()
        val touchExplorationEnabled = touchExplorationOverride ?: (am?.isTouchExplorationEnabled == true)
        val screenReaderEnabled = (screenReaderOverride ?: (am?.isEnabled == true)) || touchExplorationEnabled

        var endPayload: JSObject? = null
        var statePayload: JSObject? = null

        synchronized(stateLock) {
            if (destroyed) {
                return
            }

            if (!touchExplorationEnabled && inCanvasHover) {
                inCanvasHover = false
                lastMoveEmitMs = 0L
                endPayload = buildHoverPayload(
                    phase = PHASE_END,
                    xFrac = lastXFrac,
                    yFrac = lastYFrac,
                    timestampMs = SystemClock.uptimeMillis(),
                )
            }

            if (
                touchExplorationEnabled != lastReportedTouchExploration ||
                screenReaderEnabled != lastReportedScreenReader
            ) {
                lastReportedTouchExploration = touchExplorationEnabled
                lastReportedScreenReader = screenReaderEnabled
                statePayload = buildStatePayload(touchExplorationEnabled, screenReaderEnabled)
            }
        }

        endPayload?.let { emitEvent(EVENT_DIRECT_HOVER, it) }
        statePayload?.let { emitEvent(EVENT_STATE_CHANGE, it) }
    }

    private fun resolveAccessibilityManager(): AccessibilityManager? {
        val ctx = context ?: return null
        return ctx.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
    }

    private fun isTouchExplorationActive(): Boolean {
        val am = accessibilityManager ?: resolveAccessibilityManager()
        return am?.isTouchExplorationEnabled == true
    }

    private fun readAccessibilityState(
        am: AccessibilityManager? = accessibilityManager ?: resolveAccessibilityManager(),
    ): Pair<Boolean, Boolean> {
        val touchExploration = am?.isTouchExplorationEnabled == true
        val screenReader = (am?.isEnabled == true) || touchExploration
        return touchExploration to screenReader
    }

    private fun resolveEventTimestampMs(event: MotionEvent): Long {
        val eventTime = event.eventTime
        return if (eventTime > 0L) eventTime else SystemClock.uptimeMillis()
    }

    private fun buildHoverPayload(
        phase: String,
        xFrac: Float,
        yFrac: Float,
        timestampMs: Long,
    ): JSObject {
        val payload = JSObject()
        payload.put("phase", phase)
        payload.put("xFrac", xFrac.coerceIn(0f, 1f).toDouble())
        payload.put("yFrac", yFrac.coerceIn(0f, 1f).toDouble())
        payload.put("timestampMs", timestampMs)
        return payload
    }

    private fun buildStatePayload(
        touchExplorationEnabled: Boolean,
        screenReaderEnabled: Boolean,
    ): JSObject {
        val payload = JSObject()
        payload.put("touchExplorationEnabled", touchExplorationEnabled)
        payload.put("screenReaderEnabled", screenReaderEnabled)
        payload.put("platform", PLATFORM_ANDROID)
        return payload
    }

    private fun emitEvent(eventName: String, payload: JSObject) {
        val activeBridge = bridge ?: return
        runCatching {
            activeBridge.execute {
                val isDestroyed = synchronized(stateLock) { destroyed }
                if (!isDestroyed) {
                    notifyListeners(eventName, payload)
                }
            }
        }
    }

    companion object {
        const val PLUGIN_NAME = "TalkBackBridge"

        private const val EVENT_DIRECT_HOVER = "directHover"
        private const val EVENT_STATE_CHANGE = "stateChange"
        private const val PHASE_START = "start"
        private const val PHASE_MOVE = "move"
        private const val PHASE_END = "end"
        private const val PLATFORM_ANDROID = "android"
        private const val MOVE_THROTTLE_MS = 12L
    }
}
