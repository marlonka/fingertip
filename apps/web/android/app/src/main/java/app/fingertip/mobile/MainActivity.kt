package app.fingertip.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Rect
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.PermissionRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebChromeClient

class MainActivity : BridgeActivity() {

    private var pendingPermissionRequest: PermissionRequest? = null
    private var pendingAllowedResources: List<String> = emptyList()
    private var talkBackBridgePlugin: TalkBackBridgePlugin? = null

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
        applyStageAudioMirrorIntent(intent)
        registerPlugin(TactileHapticsPlugin::class.java)
        registerPlugin(TalkBackBridgePlugin::class.java)
        registerPlugin(StageAudioBridgePlugin::class.java)
        super.onCreate(savedInstanceState)

        // Enforce F13 Signature pure white (#FFFFFF) system-bar canvas and dark status/nav icons
        // so Pixel 11 Pro / Android 16 edge-to-edge system bars stay legible and never clash.
        window.decorView.setBackgroundColor(Color.WHITE)
        val insetsController = WindowInsetsControllerCompat(window, window.decorView)
        insetsController.isAppearanceLightStatusBars = true
        insetsController.isAppearanceLightNavigationBars = true

        // Pad the root content frame by systemBars + displayCutout (and IME when open) so the
        // entire WebView starts cleanly below the status bar/camera cutout and above gesture nav.
        findViewById<View>(android.R.id.content)?.let { contentView ->
            contentView.setBackgroundColor(Color.WHITE)
            ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
                val bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
                )
                val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
                view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
                WindowInsetsCompat.CONSUMED
            }
            ViewCompat.requestApplyInsets(contentView)
        }

        // Route hardware volume keys to media/tactile audio stream and prevent display sleep
        // during eyes-closed tactile exploration on Pixel 11 Pro / Android 16+.
        volumeControlStream = AudioManager.STREAM_MUSIC
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val currentBridge = bridge ?: return
        val webView = currentBridge.webView ?: return
        webView.setBackgroundColor(Color.WHITE)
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

        // Intercept Android TalkBack Explore-by-Touch hover events strictly inside active canvas
        // bounds so raised-line tracing works while TalkBack keeps full access to app chrome.
        talkBackBridgePlugin =
            currentBridge.getPlugin(TalkBackBridgePlugin.PLUGIN_NAME)?.instance as? TalkBackBridgePlugin
        if (talkBackBridgePlugin != null) {
            webView.setOnHoverListener { view, event ->
                talkBackBridgePlugin?.handleWebViewHover(view, event) == true
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyStageAudioMirrorIntent(intent)
    }

    override fun onPause() {
        talkBackBridgePlugin?.resetHoverState()
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) {
            talkBackBridgePlugin?.resetHoverState()
        }
    }

    override fun onDestroy() {
        bridge?.webView?.setOnHoverListener(null)
        talkBackBridgePlugin?.resetHoverState()
        talkBackBridgePlugin = null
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
            resource == PermissionRequest.RESOURCE_AUDIO_CAPTURE
        }

        if (allowedResources.isEmpty()) {
            request.deny()
            return
        }

        val requiredPermissions = buildList {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE in allowedResources) {
                add(Manifest.permission.RECORD_AUDIO)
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

    private fun applyStageAudioMirrorIntent(intent: Intent?) {
        if (intent?.hasExtra(EXTRA_STAGE_AUDIO_MIRROR) == true) {
            val enabled = intent.getBooleanExtra(EXTRA_STAGE_AUDIO_MIRROR, false)
            StageAudioBridgePlugin.setExplicitStageMirror(enabled)
        }
    }

    companion object {
        private const val ALLOWED_WEBVIEW_ORIGIN = "https://localhost"
        private const val EXTRA_STAGE_AUDIO_MIRROR = "stageAudioMirror"
    }
}
