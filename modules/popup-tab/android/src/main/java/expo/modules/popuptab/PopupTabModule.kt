package expo.modules.popuptab

import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Matches the tab's result to this module.
private const val REQUEST_CODE = 4711
private const val CHROME = "com.android.chrome"

// Opens a URL in a Chrome Custom Tab that covers part of the screen (Chrome calls it a
// Partial Custom Tab), and closes it when the app asks.
class PopupTabModule : Module() {
  // Resolves when the tab closes.
  private var closed: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("PopupTab")

    AsyncFunction("open") { url: String, heightRatio: Double, promise: Promise ->
      val activity = appContext.throwingActivity
      val height = (activity.resources.displayMetrics.heightPixels * heightRatio).toInt()
      val intent = CustomTabsIntent.Builder()
        // The user can drag the tab by its bar: down closes it, up makes it full screen.
        .setInitialActivityHeightPx(height, CustomTabsIntent.ACTIVITY_HEIGHT_ADJUSTABLE)
        .setToolbarCornerRadiusDp(16)
        // The checkout URL is private to this order, so the bar has no share button.
        .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
        .build()
        .intent
      intent.data = Uri.parse(url)
      // Another default browser may ignore the height, so use Chrome when it is installed.
      // Without Chrome this is null, and the default browser opens the page.
      intent.setPackage(CustomTabsClient.getPackageName(activity, listOf(CHROME), true))
      closed?.resolve(null)
      closed = promise
      // Chrome shows a partial tab only when it is started for a result.
      activity.startActivityForResult(intent, REQUEST_CODE)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("close") {
      appContext.currentActivity?.finishActivity(REQUEST_CODE)
    }.runOnQueue(Queues.MAIN)

    // React Native pauses setTimeout while the tab is in front, so the app waits here instead.
    AsyncFunction("wait") { ms: Int, promise: Promise ->
      Handler(Looper.getMainLooper()).postDelayed({ promise.resolve(null) }, ms.toLong())
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == REQUEST_CODE) {
        closed?.resolve(null)
        closed = null
      }
    }
  }
}
