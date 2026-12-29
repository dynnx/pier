package app.harbor

import android.app.Activity
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebView
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import org.json.JSONObject
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.concurrent.thread

// The Google TV player itself on an Android device, with two sites made up on that device.
// Built and started by site-check.sh, which reads the outcome from the log.
class MainActivity : Activity() {
  private val secrets = listOf("authorization", "cookie", "x-emby-token", "x-api-token")
  private val main = Handler(Looper.getMainLooper())

  fun keepScreenOn(on: Boolean) = Unit

  private inner class Site(private val other: () -> String) {
    val seen = ConcurrentLinkedQueue<Pair<String, Map<String, String>>>()
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val url = "http://127.0.0.1:${server.localPort}"

    init {
      thread(isDaemon = true) { while (true) server.accept().let { thread(isDaemon = true) { it.use(::answer) } } }
    }

    private fun answer(socket: Socket) {
      val lines = socket.getInputStream().bufferedReader()
      val path = lines.readLine()?.split(" ")?.get(1)?.substringBefore('?') ?: return
      val sent = generateSequence { lines.readLine()?.takeIf { it.isNotEmpty() } }
        .associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
      seen += path to sent
      val out = socket.getOutputStream()
      fun head(text: String) = out.write("HTTP/1.1 $text\r\nConnection: close\r\n\r\n".toByteArray())
      when {
        path.startsWith("/away/") -> return head("302 Found\r\nLocation: ${other()}/${path.drop(6)}?key=k")
        path.startsWith("/trip/") -> return head("302 Found\r\nLocation: ${other()}/away/${path.drop(6)}")
      }
      var body = runCatching { assets.open(path.drop(1)).readBytes() }.getOrElse { return head("404 Not Found") }
      if (path.endsWith(".m3u8")) body = String(body).replace("OTHER", other()).toByteArray()
      val range = Regex("bytes=(\\d+)-(\\d*)").find(sent["range"] ?: "")?.groupValues
      val from = range?.get(1)?.toInt() ?: 0
      val to = range?.get(2)?.toIntOrNull()?.coerceAtMost(body.size - 1) ?: (body.size - 1)
      val status = if (range == null) "200 OK" else "206 Partial Content\r\nContent-Range: bytes $from-$to/${body.size}"
      head("$status\r\nContent-Length: ${to - from + 1}")
      runCatching { out.write(body, from, to - from + 1) }
    }
  }

  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    val web = WebView(this)
    setContentView(web)
    val player = HarborPlayer(this, web)
    thread {
      val bad = runCatching { check(player) }.getOrElse { listOf("$it") }
      bad.forEach { Log.i("SiteCheck", "WRONG $it") }
      Log.i("SiteCheck", "DONE ${bad.size}")
    }
  }

  private fun check(player: HarborPlayer): List<String> {
    lateinit var first: Site
    val second = Site { first.url }
    first = Site { second.url }
    val bad = ArrayList<String>()
    for (ahead in listOf(false, true)) for ((name, path, sound) in listOf(
      Triple("film", "film.mp4", ""),
      Triple("film moved", "away/film.mp4", ""),
      Triple("there and back", "trip/film.mp4", ""),
      Triple("playlist, the rest elsewhere", "list.m3u8", ""),
      Triple("playlist moved, the rest back here", "away/list.m3u8", ""),
      Triple("sound named elsewhere", "film.mp4", "${second.url}/film.mp4"),
    )) {
      val case = "$name${if (ahead) ", reading ahead" else ""}"
      first.seen.clear(); second.seen.clear()
      val end = play(player, JSONObject().put("c", "load").put("load", 1).put("play", true)
        .put("ahead", ahead).put("url", "${first.url}/$path").put("sound", sound)
        .put("headers", JSONObject().put("Authorization", "Bearer secret").put("Cookie", "s=1")
          .put("X-Emby-Token", "t").put("x-api-token", "t").put("User-Agent", "Pier")
          .put("Referer", "${first.url}/watch?token=t")))
      if (end != "played") bad += "$case: $end"
      val here = first.seen.toList(); val there = second.seen.toList()
      Log.i("SiteCheck", "$case: $end; first ${here.map { it.first }.toSet()}, second ${there.map { it.first }.toSet()}")
      // A detour's last stop is at the first site, at an address the second one chose.
      here.filter { name != "there and back" || it.first.startsWith("/trip/") }.forEach { (at, sent) ->
        if (!secrets.all { it in sent }) bad += "$case: $at lacks its sign-in"
      }
      if (name == "there and back") here.filter { it.first.startsWith("/film") }.forEach { (at, sent) ->
        if (secrets.any { it in sent }) bad += "$case: $at got the sign-in back"
      }
      there.forEach { (at, sent) ->
        if (sound.isNotEmpty()) {
          if (!secrets.all { it in sent }) bad += "$case: $at lacks its sign-in"
        } else {
          secrets.filter { it in sent }.let { if (it.isNotEmpty()) bad += "$case: second site got $it for $at" }
          if (sent["referer"] != "${first.url}/") bad += "$case: $at told ${sent["referer"]}"
        }
        if (sent["user-agent"] != "Pier") bad += "$case: $at user agent ${sent["user-agent"]}"
      }
      val elsewhere = if (name.startsWith("playlist m")) here else there
      if ("list" in path) for (part in listOf("key", ".ts", ".vtt")) {
        if (elsewhere.none { part in it.first }) bad += "$case: never asked for $part"
      }
    }
    return bad.distinct()
  }

  private fun play(player: HarborPlayer, load: JSONObject): String {
    var end: String? = null
    main.post {
      HarborPlayer::class.java.getDeclaredMethod("handle", JSONObject::class.java)
        .apply { isAccessible = true }.invoke(player, load)
      val exo = HarborPlayer::class.java.getDeclaredField("exo").apply { isAccessible = true }.get(player) as ExoPlayer
      exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false).setPreferredTextLanguage("en").build()
      exo.addListener(object : Player.Listener {
        override fun onPlaybackStateChanged(now: Int) { if (now == Player.STATE_ENDED) end = "played" }
        override fun onPlayerError(error: PlaybackException) { end = "${error.errorCodeName}: ${error.cause}" }
      })
    }
    val until = System.nanoTime() + 90_000_000_000
    while (end == null && System.nanoTime() < until) Thread.sleep(50)
    main.post { player.release() }
    return end ?: "never ended"
  }
}
