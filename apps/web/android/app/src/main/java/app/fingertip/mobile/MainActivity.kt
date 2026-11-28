package app.fingertip.mobile

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Rect
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import android.webkit.PermissionRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebChromeClient

class MainActivity : BridgeActivity() {

    private var pendingPermissionRequest: PermissionRequest? = null
    private var pendingAllowedResources: List<String> = emptyList()

    private val mediaPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            val request = pendingPermissionRequest
            val requestedResources = pendingAllowedResources
            pendingPermissionRequest = null
            pendingAllowedResources = emptyList()

            if (request == null) {
                return@registerForActivityResult
            }

            val grantedResources = requestedResources.filter { resource ->
                when (resource) {
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE ->
                        isPermissionGranted(Manifest.permission.RECORD_AUDIO)
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE ->
                        isPermissionGranted(Manifest.permission.CAMERA)
                    else -> false
                }
            }

            if (grantedResources.isNotEmpty()) {
                request.grant(grantedResources.toTypedArray())
            } else {
                request.deny()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(TactileHapticsPlugin::class.java)
        super.onCreate(savedInstanceState)

        // Route hardware volume keys to media/tactile audio stream and prevent display sleep
        // during eyes-closed OLED Screen Curtain exploration on Pixel 11 Pro / Android 16+.
        volumeControlStream = AudioManager.STREAM_MUSIC
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val currentBridge = bridge ?: return
        val webView = currentBridge.webView ?: return
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.isHapticFeedbackEnabled = true

        // Shield central 200dp vertical touch band from Android predictive swipe-back edge gestures
        // while keeping top/bottom navigation regions accessible.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            webView.addOnLayoutChangeListener { view, _, _, _, _, _, _, _, _ ->
                val width = view.width
                val height = view.height
                if (width > 0 && height > 0) {
                    val density = resources.displayMetrics.density
                    val edgeWidthPx = (40f * density).toInt().coerceAtMost(width / 4)
                    val bandHeightPx = (200f * density).toInt().coerceAtMost(height)
                    val top = ((height - bandHeightPx) / 2).coerceAtLeast(0)
                    val bottom = (top + bandHeightPx).coerceAtMost(height)
                    view.systemGestureExclusionRects = listOf(
                        Rect(0, top, edgeWidthPx, bottom),
                        Rect(width - edgeWidthPx, top, width, bottom),
                    )
                }
            }
        }

        webView.webChromeClient = object : BridgeWebChromeClient(currentBridge) {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    handleWebViewPermissionRequest(request)
                }
            }
        }
    }

    override fun onDestroy() {
        pendingPermissionRequest?.deny()
        pendingPermissionRequest = null
        pendingAllowedResources = emptyList()
        super.onDestroy()
    }

    private fun isAllowedOrigin(origin: Uri?): Boolean {
        if (origin == null) {
            return false
        }
        val normalized = origin.toString().removeSuffix("/")
        val path = origin.path
        return normalized == ALLOWED_WEBVIEW_ORIGIN &&
            origin.scheme == "https" &&
            origin.host == "localhost" &&
            origin.port == -1 &&
            origin.userInfo == null &&
            (path.isNullOrEmpty() || path == "/")
    }

    private fun isPermissionGranted(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(this, permission) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun handleWebViewPermissionRequest(request: PermissionRequest) {
        if (!isAllowedOrigin(request.origin)) {
            request.deny()
            return
        }

        val allowedResources = request.resources.filter { resource ->
            resource == PermissionRequest.RESOURCE_AUDIO_CAPTURE ||
                resource == PermissionRequest.RESOURCE_VIDEO_CAPTURE
        }

        if (allowedResources.isEmpty()) {
            request.deny()
            return
        }

        val requiredPermissions = buildList {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE in allowedResources) {
                add(Manifest.permission.RECORD_AUDIO)
            }
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE in allowedResources) {
                add(Manifest.permission.CAMERA)
            }
        }

        val missingPermissions = requiredPermissions.filterNot { isPermissionGranted(it) }
        if (missingPermissions.isEmpty()) {
            request.grant(allowedResources.toTypedArray())
            return
        }

        pendingPermissionRequest?.deny()
        pendingPermissionRequest = request
        pendingAllowedResources = allowedResources
        mediaPermissionLauncher.launch(missingPermissions.toTypedArray())
    }

    companion object {
        private const val ALLOWED_WEBVIEW_ORIGIN = "https://localhost"
    }
}
