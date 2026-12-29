package androidx.webkit

import android.net.Uri
import android.webkit.WebView

// Only for site-check.sh, which has no page to talk to.
abstract class JavaScriptReplyProxy {
  abstract fun postMessage(message: String)
}

class WebMessageCompat(val data: String?)

object WebViewFeature {
  const val WEB_MESSAGE_LISTENER = ""
  fun isFeatureSupported(name: String) = false
}

object WebViewCompat {
  fun interface Listener {
    fun onPostMessage(web: WebView, message: WebMessageCompat, from: Uri, isMainFrame: Boolean, reply: JavaScriptReplyProxy)
  }

  fun addWebMessageListener(web: WebView, name: String, from: Set<String>, listener: Listener) = Unit
}
