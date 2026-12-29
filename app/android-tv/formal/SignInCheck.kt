package app.harbor

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.URL
import java.net.URLStreamHandler
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import kotlin.system.exitProcess

// A sign-in is for the site it was given for. Run by replay.sh. SiteCheck.kt does the
// same with ExoPlayer itself, on an Android device.
object SignInCheck {
  private const val SIZE = 5_000_000
  private val file = ByteArray(SIZE) { (it * 31 % 251).toByte() }
  private val secrets = listOf("authorization", "cookie", "x-emby-token", "x-api-token", "anything")

  // Two sites need two names: at home, another port of the same name is still the same site.
  private class Site(name: String, redirect: ((String) -> String?) = { null }) {
    val seen = ConcurrentLinkedQueue<Pair<String, Map<String, String>>>()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    val url = "http://$name:${server.address.port}"

    init {
      server.executor = Executors.newCachedThreadPool { r -> Thread(r).apply { isDaemon = true } }
      server.createContext("/") { x ->
        val path = x.requestURI.path
        seen += path to x.requestHeaders.entries.associate { it.key.lowercase() to it.value.first() }
        val to = redirect(path)
        if (to != null) {
          x.responseHeaders.add("Location", to)
          x.sendResponseHeaders(if (path == "/choices") 300 else 302, -1)
          x.close()
        } else part(x)
      }
      server.start()
    }

    private fun part(x: HttpExchange) {
      val (from, to) = Regex("bytes=(\\d+)-(\\d+)").find(x.requestHeaders.getFirst("Range"))!!
        .destructured.let { (a, b) -> a.toInt() to b.toInt().coerceAtMost(SIZE - 1) }
      x.responseHeaders.add("Content-Range", "bytes $from-$to/$SIZE")
      x.sendResponseHeaders(206, (to - from + 1).toLong())
      x.responseBody.use { it.write(file, from, to - from + 1) }
    }

    /** What was asked since the last time. */
    fun take() = generateSequence { seen.poll() }.toList()
  }

  private fun headers(site: String) = mapOf(
    "Authorization" to "Bearer secret", "cookie" to "s=1", "X-Emby-Token" to "t",
    "x-api-token" to "t", "Anything" to "t",
    "User-Agent" to "Pier", "Accept-Language" to "nl",
    "Referer" to "$site/watch?token=t", "Origin" to "$site/?token=t",
  )

  private fun full(sent: Map<String, String>, site: String, where: String) {
    check(secrets.all { it in sent }) { "$where needs its sign-in: $sent" }
    check(sent["referer"] == "$site/watch?token=t") { "$where: $sent" }
    check("range" in sent) { "$where: no range" }
  }

  private fun bare(sent: Map<String, String>, site: String, where: String) {
    check(secrets.none { it in sent }) { "$where: the sign-in went to another site: $sent" }
    check(sent.values.none { "token" in it }) { "$where: a token went along: $sent" }
    check(sent["referer"] == "$site/" && sent["origin"] == site) { "$where: wrong site named: $sent" }
    check(sent["user-agent"] == "Pier" && sent["accept-language"] == "nl") { "$where: too much left out: $sent" }
    check("range" in sent) { "$where: no range" }
  }

  private fun watch(url: String, site: SiteHttp) {
    val found = ReadAhead.look(url, site) ?: error("no parts")
    ReadAhead.start(url, site, found, ByteBuffer.allocate(32 * 1024 * 1024)) {}.use {
      val piece = ByteArray(64 * 1024)
      var at = 0
      while (at < SIZE) {
        val n = it.read(at.toLong(), piece, 0, piece.size)
        check(n > 0 && (0 until n).all { i -> piece[i] == file[at + i] }) { "wrong bytes at $at" }
        at += n
      }
    }
  }

  /** Ports 80 and 443 can't be had here, so these answers are made up. Java allows that once: do it last. */
  private fun moves() {
    var steps = emptyMap<String, String>()
    val asked = ArrayList<Pair<String, String>>()
    class Made(url: URL) : HttpURLConnection(url) {
      private val sent = HashMap<String, String>()
      override fun setRequestProperty(name: String, value: String) { sent[name.lowercase()] = value }
      private var told = false
      override fun getResponseCode(): Int {
        if (told) return 206
        told = "$url" !in steps
        val had = secrets.count { it in sent }
        asked += "$url" to if (had == secrets.size) "full" else if (had > 0) "some" else "none"
        check(sent["range"] == "bytes=0-0") { "$url: no range" }
        return if ("$url" in steps) 302 else 206
      }
      override fun getHeaderField(name: String): String? =
        if (name == "Location") steps["$url"] else if (name == "Content-Range") "bytes 0-0/$SIZE" else null
      override fun connect() = Unit
      override fun disconnect() = Unit
      override fun usingProxy() = false
    }
    URL.setURLStreamHandlerFactory {
      object : URLStreamHandler() {
        override fun openConnection(url: URL) = Made(url)
        override fun getDefaultPort() = if (it == "https") 443 else 80
      }
    }
    fun go(name: String, hops: List<String>, sent: List<String>, straight: Boolean = true) {
      steps = hops.zipWithNext().toMap()
      val site = SiteHttp(listOf(hops[0]), headers("http://a.test"))
      val found = ReadAhead.look(hops[0], site)!!
      check(asked == hops.zip(sent)) { "$name: $asked" }
      asked.clear()
      // The next part goes straight to the end, unless that would give back what was dropped.
      check(found.direct == if (straight) hops.last() else hops[0]) { "$name: next part from ${found.direct}" }
      ReadAhead.look(found.direct, site)
      check(asked == if (straight) hops.zip(sent).takeLast(1) else hops.zip(sent)) { "$name, next part: $asked" }
      asked.clear()
    }
    go("http to https, same name", listOf("http://a.test/f", "https://a.test/f"), listOf("full", "full"))
    go("ports written out", listOf("http://a.test:80/f", "https://A.test:443/f"), listOf("full", "full"))
    go("https to http", listOf("https://a.test/f", "http://a.test/f"), listOf("full", "none"))
    go("from port 8096", listOf("http://a.test:8096/f", "https://a.test/f"), listOf("full", "none"))
    go("to port 8920", listOf("http://a.test/f", "https://a.test:8920/f"), listOf("full", "none"))
    for (home in listOf("nas", "192.168.1.2", "172.31.0.2", "100.100.1.2", "[fd00::2]", "jelly.local", "pc.tail1.ts.net",
      "[::1]", "[::ffff:192.168.1.5]", "[::192.168.1.5]", "[::ffff:0:192.168.1.5]", "[64:ff9b::192.168.1.5]", "[2002:c0a8:105::1]", "nas.", "jelly.local.")) {
      go("$home, another port", listOf("http://$home:8096/f", "https://$home:8920/f"), listOf("full", "full"))
      go("$home, https to http", listOf("https://$home:8920/f", "http://$home:8096/f"), listOf("full", "none"))
    }
    go("two computers at home", listOf("http://nas:8096/f", "http://nas2:8096/f"), listOf("full", "none"))
    for (away in listOf("a.test", "8.8.8.8", "172.32.0.2", "100.128.1.2", "[2001:db8::2]", "a.local.test",
      "[::ffff:8.8.8.8]", "[::8.8.8.8]", "[::ffff:0:8.8.8.8]", "[64:ff9b::8.8.8.8]", "[2002:808:808::1]", "[::2]", "a.test.", "a.local.test.")) {
      go("$away, another port", listOf("http://$away:8096/f", "https://$away:8920/f"), listOf("full", "none"))
    }
    go("another name", listOf("http://a.test/f", "https://b.a.test/f"), listOf("full", "none"))
    go("another site in between", listOf("http://a.test/f", "https://b.test/f", "https://a.test/g"), listOf("full", "none", "none"), false)
    go("to https and back", listOf("http://a.test/f", "https://a.test/f", "http://a.test/g"), listOf("full", "full", "none"), false)

    // By its rules only: one with https is not named to one without.
    val safe = SiteHttp(listOf("https://a.test/film"), headers("https://a.test:443"))
    fun sent(url: String) = safe.headersFor(URL(url)).mapKeys { it.key.lowercase() }
    check(sent("https://b.test/")["referer"] == "https://a.test/") { "${sent("https://b.test/")}" }
    sent("http://a.test/").let { check(it.keys == setOf("user-agent", "accept-language")) { "$it" } }
    // A piece that a playlist names itself.
    check("cookie" in SiteHttp(listOf("http://a.test/list.m3u8"), headers("http://a.test")).headersFor(URL("https://a.test/piece.ts")))
  }

  fun run() {
    lateinit var first: Site
    val other = Site("localhost") { path -> if (path == "/back") "${first.url}/home?key=k" else null }
    first = Site("127.0.0.1") { path ->
      when (path) {
        "/away", "/choices" -> "${other.url}/file?key=k"
        "/around" -> "/file"
        "/round-trip" -> "${other.url}/back"
        else -> null
      }
    }
    val site = SiteHttp(listOf("${first.url}/film", ""), headers(first.url))
    fun ask(url: String) = site.open(url, mapOf("Range" to "bytes=0-9"), 5_000).run {
      check(connection.responseCode == 206)
      connection.disconnect()
      direct
    }

    // Reading ahead, and the first look at a film that turns out to be small.
    watch("${first.url}/around", site)
    first.take().let { all ->
      check(all.size >= 4)
      all.forEach { (path, sent) -> full(sent, first.url, path) }
    }
    watch("${first.url}/away", site)
    first.take().forEach { (path, sent) -> full(sent, first.url, path) }
    other.take().let { all ->
      check(all.size >= 3) { "asked ${all.size} times" }
      all.forEach { (path, sent) -> bare(sent, first.url, path) }
    }

    // One request at a time, as for a playlist, its pieces, its key and its subtitles.
    for (path in listOf("/list.m3u8", "/piece.ts", "/key", "/subs.vtt")) {
      ask(first.url + path)
      full(first.take().single().second, first.url, path)
      ask(other.url + path)
      bare(other.take().single().second, first.url, "$path elsewhere")
    }
    check(ask("${first.url}/away") == "${other.url}/file?key=k")
    first.take(); other.take()
    // "300 Multiple Choices" with an address is one of those too.
    check(ask("${first.url}/choices") == "${other.url}/file?key=k")
    full(first.take().single().second, first.url, "choices")
    bare(other.take().single().second, first.url, "one of the choices")

    // There and back again: the first site was reached by an address another site chose.
    check(ask("${first.url}/round-trip") == "${first.url}/round-trip") { "a next part would skip the detour" }
    val back = first.take()
    full(back[0].second, first.url, "round trip")
    check(secrets.none { it in back[1].second }) { "back at the first site: ${back[1]}" }
    other.take()
    watch("${first.url}/round-trip", site)
    first.take().filter { it.first == "/home" }.forEach { (_, sent) ->
      check(secrets.none { it in sent }) { "reading ahead after a round trip: $sent" }
    }
    other.take()

    // Named for the second address as well: sound beside the picture.
    SiteHttp(listOf(first.url, "${other.url}/sound"), headers(first.url))
      .open("${other.url}/sound", mapOf("Range" to "bytes=0-9"), 5_000).connection.run { responseCode; disconnect() }
    full(other.take().single().second, first.url, "sound with headers of its own")

    moves()
    println("sign-in: ok")
  }
}

fun main() {
  // Android sends any header it is told to. Java on a computer keeps back a few, Origin among them.
  System.setProperty("sun.net.http.allowRestrictedHeaders", "true")
  try {
    SignInCheck.run()
  } catch (e: Throwable) {
    System.err.println("sign-in: ${e.message}")
    exitProcess(1)
  }
  // The little sites would keep it running.
  exitProcess(0)
}
