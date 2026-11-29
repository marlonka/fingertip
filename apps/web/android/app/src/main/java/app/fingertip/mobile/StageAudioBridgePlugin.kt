package app.fingertip.mobile

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Detects active Android REMOTE_SUBMIX audio mirroring (such as USB-C `scrcpy` stage capture)
 * so the WebView can switch microphone capture out of `MODE_IN_COMMUNICATION` and avoid
 * speaker-pinned AAudio MMAP streams while mirroring audio over HDMI to venue speakers.
 */
@CapacitorPlugin(name = "StageAudioBridge")
class StageAudioBridgePlugin : Plugin() {

    private val stateLock = Any()

    private var audioManager: AudioManager? = null
    private var deviceCallback: AudioDeviceCallback? = null
    private var lastReportedExternalMirror: Boolean? = null
    private var destroyed: Boolean = false

    override fun load() {
        super.load()
        val am = resolveAudioManager()
        audioManager = am

        val initialActive = isRemoteSubmixOutputActive(am)
        synchronized(stateLock) {
            destroyed = false
            lastReportedExternalMirror = initialActive
        }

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
    }

    override fun handleOnDestroy() {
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
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getState(call: PluginCall) {
        val active = isRemoteSubmixOutputActive()
        synchronized(stateLock) {
            if (!destroyed) {
                lastReportedExternalMirror = active
            }
        }
        call.resolve(buildStatePayload(active))
    }

    private fun refreshAndEmitIfChanged() {
        val active = isRemoteSubmixOutputActive()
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

    private fun isRemoteSubmixOutputActive(
        am: AudioManager? = audioManager ?: resolveAudioManager(),
    ): Boolean {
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
    }
}
