package app.fingertip.mobile

import android.content.Context
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlin.math.roundToInt

@CapacitorPlugin(name = "TactileHaptics")
class TactileHapticsPlugin : Plugin() {

    private var cachedSupportedPrimitives: Set<Int>? = null

    private val allowedMaterials = setOf(
        "smooth",
        "paper",
        "metal",
        "organic",
        "water",
        "wood",
        "stone",
        "hazard",
        "string",
    )

    private fun getVibrator(): Vibrator? {
        val ctx = context ?: return null
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ctx.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    private fun clampUnit(value: Double?, fallback: Float): Float {
        if (value == null || !value.isFinite()) {
            return fallback
        }
        return value.toFloat().coerceIn(0f, 1f)
    }

    private fun clampDurationMs(value: Int?, fallback: Int): Long {
        return (value ?: fallback).coerceIn(1, 250).toLong()
    }

    private fun clampBpm(value: Int?, fallback: Int): Int {
        return (value ?: fallback).coerceIn(40, 220)
    }

    private fun sanitizeMaterial(raw: String?): String {
        return if (raw != null && raw in allowedMaterials) raw else "smooth"
    }

    private fun toAmplitude(intensity: Float): Int {
        return (intensity.coerceIn(0f, 1f) * 255f).roundToInt().coerceIn(1, 255)
    }

    /**
     * Queries and caches LRA primitive support once per plugin lifecycle so 15Hz tactile pulses
     * avoid repeated Binder IPC queries to VibratorManagerService on Pixel 11 Pro / Android 16+.
     */
    private fun getSupportedPrimitives(vibrator: Vibrator): Set<Int> {
        cachedSupportedPrimitives?.let { return it }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            cachedSupportedPrimitives = emptySet()
            return emptySet()
        }
        val candidates = buildList {
            add(VibrationEffect.Composition.PRIMITIVE_CLICK)
            add(VibrationEffect.Composition.PRIMITIVE_TICK)
            add(VibrationEffect.Composition.PRIMITIVE_LOW_TICK)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(VibrationEffect.Composition.PRIMITIVE_THUD)
                add(VibrationEffect.Composition.PRIMITIVE_QUICK_RISE)
                add(VibrationEffect.Composition.PRIMITIVE_SPIN)
            }
        }
        val supported = runCatching {
            val flags = vibrator.arePrimitivesSupported(*candidates.toIntArray())
            buildSet {
                for (i in candidates.indices) {
                    if (i < flags.size && flags[i]) {
                        add(candidates[i])
                    }
                }
            }
        }.getOrDefault(emptySet())
        cachedSupportedPrimitives = supported
        return supported
    }

    private fun supportsPrimitive(vibrator: Vibrator, primitiveId: Int): Boolean {
        return primitiveId in getSupportedPrimitives(vibrator)
    }

    private fun hasLraComposition(vibrator: Vibrator?): Boolean {
        if (vibrator == null || !vibrator.hasVibrator()) {
            return false
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return false
        }
        val supported = getSupportedPrimitives(vibrator)
        return VibrationEffect.Composition.PRIMITIVE_CLICK in supported ||
            VibrationEffect.Composition.PRIMITIVE_TICK in supported ||
            VibrationEffect.Composition.PRIMITIVE_LOW_TICK in supported
    }

    /**
     * Routes pulses through explicit Android 13+ VibrationAttributes (USAGE_TOUCH for interactive
     * contour/surface exploration; USAGE_ACCESSIBILITY for safety hazards and cardiac beats) so
     * Pixel LRA feedback stays active and low-latency even when ringer/notification vibration is off.
     */
    private fun vibrateEffect(
        vibrator: Vibrator,
        effect: VibrationEffect,
        accessibilityPriority: Boolean = false,
    ) {
        if (!vibrator.hasVibrator()) {
            return
        }
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val usage = if (accessibilityPriority) {
                    VibrationAttributes.USAGE_ACCESSIBILITY
                } else {
                    VibrationAttributes.USAGE_TOUCH
                }
                val attrs = VibrationAttributes.Builder()
                    .setUsage(usage)
                    .build()
                vibrator.vibrate(effect, attrs)
            } else {
                vibrator.vibrate(effect)
            }
        }
    }

    @PluginMethod
    fun edgeTick(call: PluginCall) {
        val intensity = clampUnit(call.getDouble("intensity"), 0.7f)
        if (intensity <= 0.01f) {
            call.resolve()
            return
        }
        val sharpness = clampUnit(call.getDouble("sharpness"), 0.85f)
        val durationMs = clampDurationMs(call.getInt("durationMs"), 16)
        val vibrator = getVibrator()

        if (vibrator != null && vibrator.hasVibrator()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val preferred = if (sharpness >= 0.55f) {
                    VibrationEffect.Composition.PRIMITIVE_CLICK
                } else {
                    VibrationEffect.Composition.PRIMITIVE_TICK
                }
                val fallbackPrimitive = VibrationEffect.Composition.PRIMITIVE_CLICK
                val primitive = when {
                    supportsPrimitive(vibrator, preferred) -> preferred
                    supportsPrimitive(vibrator, fallbackPrimitive) -> fallbackPrimitive
                    else -> null
                }
                if (primitive != null) {
                    val effect = VibrationEffect.startComposition()
                        .addPrimitive(primitive, intensity)
                        .compose()
                    vibrateEffect(vibrator, effect)
                    call.resolve()
                    return
                }
            }
            val effect = VibrationEffect.createOneShot(durationMs, toAmplitude(intensity))
            vibrateEffect(vibrator, effect)
        }
        call.resolve()
    }

    @PluginMethod
    fun surfaceTexture(call: PluginCall) {
        val intensity = clampUnit(call.getDouble("intensity"), 0.45f)
        val velocity = clampUnit(call.getDouble("velocityNorm"), 0.5f)
        if (intensity <= 0.01f || velocity <= 0.02f) {
            call.resolve()
            return
        }
        val sharpness = clampUnit(call.getDouble("sharpness"), 0.5f)
        val material = sanitizeMaterial(call.getString("material"))
        val durationMs = clampDurationMs(call.getInt("durationMs"), 24)
        val scaledIntensity = (intensity * (0.45f + 0.55f * velocity)).coerceIn(0.05f, 1f)
        val vibrator = getVibrator()

        if (vibrator != null && vibrator.hasVibrator()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hasLraComposition(vibrator)) {
                val click = VibrationEffect.Composition.PRIMITIVE_CLICK
                val tick = VibrationEffect.Composition.PRIMITIVE_TICK
                val lowTick = VibrationEffect.Composition.PRIMITIVE_LOW_TICK

                val chosenLow = if (supportsPrimitive(vibrator, lowTick)) lowTick else tick
                val chosenTick = if (supportsPrimitive(vibrator, tick)) tick else click
                val chosenClick = if (supportsPrimitive(vibrator, click)) click else chosenTick

                val composition = VibrationEffect.startComposition()
                when (material) {
                    "smooth" -> composition.addPrimitive(chosenLow, scaledIntensity * 0.65f)
                    "paper" -> composition
                        .addPrimitive(chosenTick, scaledIntensity * 0.6f)
                        .addPrimitive(chosenLow, scaledIntensity * (0.5f + 0.35f * sharpness), 16)
                    "metal" -> composition.addPrimitive(chosenClick, scaledIntensity * (0.7f + 0.3f * sharpness))
                    "organic" -> composition.addPrimitive(chosenLow, scaledIntensity * 0.85f)
                    "water" -> composition
                        .addPrimitive(chosenLow, scaledIntensity * 0.55f)
                        .addPrimitive(chosenLow, scaledIntensity * 0.45f, 22)
                    "wood" -> composition
                        .addPrimitive(chosenLow, scaledIntensity * 0.8f)
                        .addPrimitive(chosenTick, scaledIntensity * 0.55f, 18)
                    "stone" -> composition
                        .addPrimitive(chosenClick, scaledIntensity * 0.8f)
                        .addPrimitive(chosenLow, scaledIntensity * 0.85f, 14)
                    "hazard" -> composition
                        .addPrimitive(chosenClick, scaledIntensity)
                        .addPrimitive(chosenClick, scaledIntensity, 24)
                    "string" -> composition
                        .addPrimitive(chosenClick, scaledIntensity * 0.9f)
                        .addPrimitive(chosenTick, scaledIntensity * 0.55f, 14)
                        .addPrimitive(chosenLow, scaledIntensity * 0.3f, 14)
                    else -> composition.addPrimitive(chosenLow, scaledIntensity * 0.65f)
                }
                vibrateEffect(vibrator, composition.compose())
                call.resolve()
                return
            }

            // API 26-29 (or non-primitive hardware) waveform fallback
            val amp = toAmplitude(scaledIntensity)
            val softAmp = toAmplitude(scaledIntensity * 0.65f)
            val effect = when (material) {
                "paper", "water", "wood" -> VibrationEffect.createWaveform(
                    longArrayOf(0L, 10L, 18L, 10L),
                    intArrayOf(0, amp, 0, softAmp),
                    -1,
                )
                "stone", "hazard" -> VibrationEffect.createWaveform(
                    longArrayOf(0L, 18L, 16L, 20L),
                    intArrayOf(0, amp, 0, amp),
                    -1,
                )
                "string" -> VibrationEffect.createWaveform(
                    longArrayOf(0L, 14L, 12L, 10L, 10L, 6L),
                    intArrayOf(0, amp, 0, softAmp, 0, toAmplitude(scaledIntensity * 0.35f)),
                    -1,
                )
                else -> VibrationEffect.createOneShot(durationMs, amp)
            }
            vibrateEffect(vibrator, effect)
        }
        call.resolve()
    }

    @PluginMethod
    fun heartbeat(call: PluginCall) {
        val bpm = clampBpm(call.getInt("bpm"), 72)
        val intensity = clampUnit(call.getDouble("intensity"), 0.7f)
        if (intensity <= 0.01f) {
            call.resolve()
            return
        }
        val beatPeriodMs = 60_000.0 / bpm.toDouble()
        val gapMs = (beatPeriodMs * 0.22).roundToInt().coerceIn(65, 180)
        val vibrator = getVibrator()

        if (vibrator != null && vibrator.hasVibrator()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hasLraComposition(vibrator)) {
                val lowTick = VibrationEffect.Composition.PRIMITIVE_LOW_TICK
                val tick = VibrationEffect.Composition.PRIMITIVE_TICK
                val click = VibrationEffect.Composition.PRIMITIVE_CLICK
                val hasThud = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    supportsPrimitive(vibrator, VibrationEffect.Composition.PRIMITIVE_THUD)
                // Pixel X-axis LRA PRIMITIVE_THUD produces a warm deep systolic "lub", followed by a crisp "dub".
                val lub = when {
                    hasThud -> VibrationEffect.Composition.PRIMITIVE_THUD
                    supportsPrimitive(vibrator, lowTick) -> lowTick
                    supportsPrimitive(vibrator, click) -> click
                    else -> tick
                }
                val dub = when {
                    supportsPrimitive(vibrator, lowTick) -> lowTick
                    supportsPrimitive(vibrator, tick) -> tick
                    supportsPrimitive(vibrator, click) -> click
                    else -> lub
                }
                val effect = VibrationEffect.startComposition()
                    .addPrimitive(lub, intensity)
                    .addPrimitive(dub, (intensity * 0.78f).coerceIn(0.1f, 1f), gapMs)
                    .compose()
                vibrateEffect(vibrator, effect, accessibilityPriority = true)
                call.resolve()
                return
            }

            val lubMs = (18 + (intensity * 18f).roundToInt()).coerceIn(1, 250).toLong()
            val dubMs = (12 + (intensity * 14f).roundToInt()).coerceIn(1, 250).toLong()
            val effect = VibrationEffect.createWaveform(
                longArrayOf(0L, lubMs, gapMs.toLong(), dubMs),
                intArrayOf(0, toAmplitude(intensity), 0, toAmplitude(intensity * 0.78f)),
                -1,
            )
            vibrateEffect(vibrator, effect, accessibilityPriority = true)
        }
        call.resolve()
    }

    @PluginMethod
    fun hazardPulse(call: PluginCall) {
        val intensity = clampUnit(call.getDouble("intensity"), 0.85f)
        if (intensity <= 0.01f) {
            call.resolve()
            return
        }
        val isHot = call.getString("severity") == "hot"
        val vibrator = getVibrator()

        if (vibrator != null && vibrator.hasVibrator()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hasLraComposition(vibrator)) {
                val click = VibrationEffect.Composition.PRIMITIVE_CLICK
                val tick = VibrationEffect.Composition.PRIMITIVE_TICK
                val primitive = if (supportsPrimitive(vibrator, click)) click else tick
                val hasQuickRise = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    supportsPrimitive(vibrator, VibrationEffect.Composition.PRIMITIVE_QUICK_RISE)
                val comp = VibrationEffect.startComposition()
                if (isHot && hasQuickRise) {
                    // Distinct rising thermal warning pulse on Pixel X-axis LRA + double sharp click
                    comp.addPrimitive(VibrationEffect.Composition.PRIMITIVE_QUICK_RISE, intensity)
                        .addPrimitive(primitive, intensity, 28)
                        .addPrimitive(primitive, (intensity * 0.92f).coerceIn(0.1f, 1f), 32)
                } else {
                    comp.addPrimitive(primitive, intensity)
                        .addPrimitive(primitive, intensity, 35)
                    if (isHot) {
                        comp.addPrimitive(primitive, (intensity * 0.9f).coerceIn(0.1f, 1f), 35)
                    }
                }
                vibrateEffect(vibrator, comp.compose(), accessibilityPriority = true)
                call.resolve()
                return
            }

            val amp = toAmplitude(intensity)
            val effect = if (isHot) {
                VibrationEffect.createWaveform(
                    longArrayOf(0L, 48L, 35L, 48L, 35L, 36L),
                    intArrayOf(0, amp, 0, amp, 0, toAmplitude(intensity * 0.85f)),
                    -1,
                )
            } else {
                VibrationEffect.createWaveform(
                    longArrayOf(0L, 38L, 45L, 30L),
                    intArrayOf(0, amp, 0, toAmplitude(intensity * 0.8f)),
                    -1,
                )
            }
            vibrateEffect(vibrator, effect, accessibilityPriority = true)
        }
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        runCatching {
            getVibrator()?.cancel()
        }
        call.resolve()
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        val vibrator = getVibrator()
        val supported = vibrator?.hasVibrator() == true
        val lraComposition = hasLraComposition(vibrator)

        val result = JSObject()
        result.put("platform", "android")
        result.put("supported", supported)
        result.put("hasLraComposition", lraComposition)
        result.put("hasCoreHaptics", false)
        result.put("hasWebVibrate", false)
        call.resolve(result)
    }
}
