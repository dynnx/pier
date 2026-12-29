@file:Suppress("UNUSED_PARAMETER")

package androidx.media3.ui

import android.content.Context
import android.view.SurfaceView
import android.view.View
import android.widget.FrameLayout
import androidx.media3.common.Player

// Only for site-check.sh: the player's view without the pictures and texts that belong to the real one.
object AspectRatioFrameLayout {
  const val RESIZE_MODE_FIT = 0
  const val RESIZE_MODE_FILL = 3
  const val RESIZE_MODE_ZOOM = 4
}

class PlayerView(context: Context) : FrameLayout(context) {
  private val surface = SurfaceView(context).also { addView(it) }
  var useController = true
  var resizeMode = 0
  val subtitleView: View? = null
  var player: Player? = null
    set(value) {
      field?.clearVideoSurfaceView(surface)
      field = value
      value?.setVideoSurfaceView(surface)
    }

  fun setShutterBackgroundColor(color: Int) = Unit
}
