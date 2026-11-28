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
     * Routes all tactile edge pulses through Android 13+ VibrationAttributes.USAGE_ACCESSIBILITY
     * so Pixel 11 Pro LRA hardware delivers full unattenuated physical force for blind users
     * (never scaled down by keyboard touch-feedback sliders or ringer-mute settings).
     */
    private fun vibrateEffect(
        vibrator: Vibrator,
        effect: VibrationEffect,
        @Suppress("UNUSED_PARAMETER") accessibilityPriority: Boolean = true,
    ) {
        if (!vibrator.hasVibrator()) {
            return
        }
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val attrs = VibrationAttributes.Builder()
                    .setUsage(VibrationAttributes.USAGE_ACCESSIBILITY)
                    .build()
                vibrator.vibrate(effect, attrs)
            } else {
                vibrator.vibrate(effect)
            }
        }
    }

    /**
     * Full-power Pixel 11 Pro LRA heavy ridge wall impact for primary OUTER silhouette crossings:
     * sustained max-amplitude (255) double-impact waveform (62ms hit + 16ms gap + 48ms punch) so
     * crossing the outer outline feels unmistakably like hitting a solid raised brass wire.
     */
    private fun triggerOuterContourPulse(
        vibrator: Vibrator,
        @Suppress("UNUSED_PARAMETER") intensity: Float,
        @Suppress("UNUSED_PARAMETER") durationMs: Long,
    ) {
        val effect = VibrationEffect.createWaveform(
            longArrayOf(0L, 62L, 16L, 48L),
            intArrayOf(0, 255, 0, 255),
            -1,
        )
        vibrateEffect(vibrator, effect, accessibilityPriority = true)
    }

    /**
     * Clear, unmistakable medium-firm Pixel 11 Pro LRA pulse for key INNER structural lines:
     * 26ms @ 185 amplitude — clearly felt under a gliding finger, yet ~2.5x lighter than the
     * thunderous double-impact 255-amplitude outer silhouette wall.
     */
    private fun triggerInnerLineTick(
        vibrator: Vibrator,
        intensity: Float,
        durationMs: Long,
    ) {
        val innerMs = durationMs.coerceIn(24L, 32L)
        val innerAmp = (165f + intensity.coerceIn(0.2f, 0.8f) * 35f).roundToInt().coerceIn(165, 195)
        vibrateEffect(
            vibrator,
            VibrationEffect.createOneShot(innerMs, innerAmp),
            accessibilityPriority = true,
        )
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
        val tier = (call.getString("tier") ?: call.getString("kind"))?.lowercase()
        val vibrator = getVibrator()

        if (vibrator != null && vibrator.hasVibrator()) {
            val isExplicitOuter = tier == "outer" || tier == "edgehit"
            val isExplicitInner = tier == "inner" || tier == "boundarytick"

            when {
                (isExplicitOuter && intensity >= 0.85f) ||
                    (!isExplicitInner && !isExplicitOuter && intensity >= 0.85f) -> {
                    // Heavy outer silhouette crossing thump (PRIMITIVE_THUD @ 1.0 + PRIMITIVE_CLICK @ 0.95)
                    triggerOuterContourPulse(vibrator, intensity, durationMs)
                }
                isExplicitOuter -> {
                    // Full-power sustained raised-wire glide pulse along the outer silhouette (36ms @ 255)
                    val glideMs = durationMs.coerceIn(34L, 48L)
                    vibrateEffect(
                        vibrator,
                        VibrationEffect.createOneShot(glideMs, 255),
                        accessibilityPriority = true,
                    )
                }
                isExplicitInner || intensity <= 0.45f -> {
                    // Rare inner structural line tick (~3x softer: PRIMITIVE_LOW_TICK @ 0.30)
                    triggerInnerLineTick(vibrator, intensity, durationMs)
                }
                else -> {
                    // Crisp mid-strength ridge pulse (e.g., gliding along outer wire without muddy buzz)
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
                            supportsPrimitive(vibrator, VibrationEffect.Composition.PRIMITIVE_LOW_TICK) ->
                                VibrationEffect.Composition.PRIMITIVE_LOW_TICK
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
                    val crispMs = durationMs.coerceIn(10L, 20L)
                    vibrateEffect(
                        vibrator,
                        VibrationEffect.createOneShot(crispMs, toAmplitude(intensity)),
                    )
                }
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun edgeHit(call: PluginCall) {
        val intensity = clampUnit(call.getDouble("intensity"), 1.0f)
        if (intensity <= 0.01f) {
            call.resolve()
            return
        }
        val durationMs = clampDurationMs(call.getInt("durationMs"), 36)
        val vibrator = getVibrator()
        if (vibrator != null && vibrator.hasVibrator()) {
            triggerOuterContourPulse(vibrator, intensity, durationMs)
        }
        call.resolve()
    }

    @PluginMethod
    fun boundaryTick(call: PluginCall) {
        val intensity = clampUnit(call.getDouble("intensity"), 0.30f)
        if (intensity <= 0.01f) {
            call.resolve()
            return
        }
        val durationMs = clampDurationMs(call.getInt("durationMs"), 10)
        val vibrator = getVibrator()
        if (vibrator != null && vibrator.hasVibrator()) {
            triggerInnerLineTick(vibrator, intensity, durationMs)
        }
        call.resolve()
    }

    @PluginMethod
    fun surfaceTexture(call: PluginCall) {
        val intensity = clampUnit(call.getDouble("intensity"), 0.35f)
        val velocity = clampUnit(call.getDouble("velocityNorm"), 0.5f)
        if (intensity <= 0.01f || velocity <= 0.02f) {
            call.resolve()
            return
        }
        val sharpness = clampUnit(call.getDouble("sharpness"), 0.5f)
        val material = sanitizeMaterial(call.getString("material"))
        val durationMs = clampDurationMs(call.getInt("durationMs"), 12)
        // Keep interior texture taps crisp and restrained so outer silhouette ridges dominate.
        val scaledIntensity = (intensity * (0.40f + 0.50f * velocity)).coerceIn(0.08f, 0.72f)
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
                    "smooth" -> composition.addPrimitive(chosenLow, (scaledIntensity * 0.45f).coerceIn(0.10f, 0.35f))
                    "paper" -> composition.addPrimitive(chosenTick, (scaledIntensity * 0.55f).coerceIn(0.12f, 0.45f))
                    "metal" -> composition.addPrimitive(chosenClick, (scaledIntensity * (0.65f + 0.25f * sharpness)).coerceIn(0.20f, 0.65f))
                    "organic" -> composition.addPrimitive(chosenLow, (scaledIntensity * 0.55f).coerceIn(0.12f, 0.40f))
                    "water" -> composition.addPrimitive(chosenLow, (scaledIntensity * 0.42f).coerceIn(0.10f, 0.32f))
                    "wood" -> composition.addPrimitive(chosenTick, (scaledIntensity * 0.58f).coerceIn(0.14f, 0.45f))
                    "stone" -> composition.addPrimitive(chosenClick, (scaledIntensity * 0.65f).coerceIn(0.18f, 0.55f))
                    "hazard" -> composition
                        .addPrimitive(chosenClick, (scaledIntensity * 1.15f).coerceIn(0.45f, 0.90f))
                        .addPrimitive(chosenClick, (scaledIntensity * 1.05f).coerceIn(0.40f, 0.85f), 20)
                    "string" -> composition
                        .addPrimitive(chosenClick, (scaledIntensity * 0.80f).coerceIn(0.20f, 0.65f))
                        .addPrimitive(chosenTick, (scaledIntensity * 0.42f).coerceIn(0.12f, 0.35f), 12)
                    else -> composition.addPrimitive(chosenLow, (scaledIntensity * 0.45f).coerceIn(0.10f, 0.35f))
                }
                vibrateEffect(vibrator, composition.compose())
                call.resolve()
                return
            }

            // API 26-29 (or non-primitive hardware) crisp short fallback (zero muddy buzz)
            val crispMs = durationMs.coerceIn(8L, 14L)
            val amp = toAmplitude(scaledIntensity)
            val softAmp = toAmplitude(scaledIntensity * 0.55f)
            val effect = when (material) {
                "hazard" -> VibrationEffect.createWaveform(
                    longArrayOf(0L, 14L, 18L, 14L),
                    intArrayOf(0, toAmplitude((scaledIntensity * 1.15f).coerceAtMost(0.9f)), 0, amp),
                    -1,
                )
                "string" -> VibrationEffect.createWaveform(
                    longArrayOf(0L, 12L, 12L, 8L),
                    intArrayOf(0, amp, 0, softAmp),
                    -1,
                )
                else -> VibrationEffect.createOneShot(crispMs, amp)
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
