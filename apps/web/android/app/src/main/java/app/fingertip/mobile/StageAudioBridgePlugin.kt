package app.fingertip.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Detects active external USB-C / REMOTE_SUBMIX stage audio mirroring (explicitly flagged via
 * MainActivity's `stageAudioMirror` launch extra from the stage launcher or via Android's
 * `TYPE_REMOTE_SUBMIX` output device) so the WebView stays in `MODE_NORMAL` and avoids
 * speaker-pinned AAudio MMAP streams while mirroring audio over HDMI to venue speakers.
 */
@CapacitorPlugin(name = "StageAudioBridge")
class StageAudioBridgePlugin : Plugin() {

    private val stateLock = Any()

    private var audioManager: AudioManager? = null
    private var deviceCallback: AudioDeviceCallback? = null
    private var powerDisconnectReceiver: BroadcastReceiver? = null
    private var lastReportedExternalMirror: Boolean? = null
    private var destroyed: Boolean = false

    override fun load() {
        super.load()
        val am = resolveAudioManager()
        audioManager = am

        val initialActive = isExternalAudioMirrorActive(am)
        synchronized(stateLock) {
            destroyed = false
            lastReportedExternalMirror = initialActive
        }
        activeInstance = this

        if (am != null) {
            val callback = object : AudioDeviceCallback() {
                override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
                    refreshAndEmitIfChanged()
                }

                override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
                    refreshAndEmitIfChanged()
                }
            }
            deviceCallback = callback
            runCatching {
                am.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper()))
            }
        }

        context?.let { ctx ->
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    if (intent?.action == Intent.ACTION_POWER_DISCONNECTED) {
                        setExplicitStageMirror(false)
                    }
                }
            }
            powerDisconnectReceiver = receiver
            runCatching {
                ContextCompat.registerReceiver(
                    ctx,
                    receiver,
                    IntentFilter(Intent.ACTION_POWER_DISCONNECTED),
                    ContextCompat.RECEIVER_NOT_EXPORTED,
                )
            }
        }
    }

    override fun handleOnDestroy() {
        if (activeInstance === this) {
            activeInstance = null
        }
        synchronized(stateLock) {
            destroyed = true
            lastReportedExternalMirror = null
        }

        val am = audioManager
        val callback = deviceCallback
        deviceCallback = null
        audioManager = null

        if (am != null && callback != null) {
            runCatching {
                am.unregisterAudioDeviceCallback(callback)
            }
        }

        val receiver = powerDisconnectReceiver
        powerDisconnectReceiver = null
        if (receiver != null) {
            context?.let { ctx ->
                runCatching {
                    ctx.unregisterReceiver(receiver)
                }
            }
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getState(call: PluginCall) {
        val active = isExternalAudioMirrorActive()
        synchronized(stateLock) {
            if (!destroyed) {
                lastReportedExternalMirror = active
            }
        }
        call.resolve(buildStatePayload(active))
    }

    internal fun refreshAndEmitIfChanged() {
        val active = isExternalAudioMirrorActive()
        var payloadToEmit: JSObject? = null
        synchronized(stateLock) {
            if (!destroyed && active != lastReportedExternalMirror) {
                lastReportedExternalMirror = active
                payloadToEmit = buildStatePayload(active)
            }
        }
        payloadToEmit?.let { emitEvent(EVENT_MIRROR_STATE_CHANGE, it) }
    }

    private fun resolveAudioManager(): AudioManager? {
        val ctx = context ?: return null
        return ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    }

    private fun isExternalAudioMirrorActive(
        am: AudioManager? = audioManager ?: resolveAudioManager(),
    ): Boolean {
        if (explicitStageMirror) {
            return true
        }
        if (am == null) {
            return false
        }
        return runCatching {
            am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
                .any { it.type == AudioDeviceInfo.TYPE_REMOTE_SUBMIX }
        }.getOrDefault(false)
    }

    private fun buildStatePayload(externalAudioMirror: Boolean): JSObject {
        val payload = JSObject()
        payload.put("externalAudioMirror", externalAudioMirror)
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
        const val PLUGIN_NAME = "StageAudioBridge"
        private const val EVENT_MIRROR_STATE_CHANGE = "mirrorStateChange"

        @Volatile
        private var explicitStageMirror: Boolean = false

        @Volatile
        private var activeInstance: StageAudioBridgePlugin? = null

        fun setExplicitStageMirror(enabled: Boolean) {
            explicitStageMirror = enabled
            activeInstance?.refreshAndEmitIfChanged()
        }
    }
}
