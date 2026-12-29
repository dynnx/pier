package app.harbor

import java.io.IOException
import java.net.HttpURLConnection
import java.net.MalformedURLException
import java.net.URL

/**
 * Asks for a video and all that belongs to it: its playlist, pieces, keys and
 * subtitles. The headers that came with the video can hold a sign-in under any
 * name, so they are for the site they were given for (scheme, host and port) and
 * no other: not when it sends us on, nor for a piece that is kept elsewhere. Only
 * http on port 80 may become https on port 443 under the same name, as with many
 * home servers, and a server at home may use another port of itself. Never from
 * https to http.
 *
 * The same rules as Pier's relay (src-tauri/src/http_redirect.rs), HARMLESS too.
 * Change them there as well. Nothing here knows about Android, so formal/ can
 * test it on a computer.
 */
class SiteHttp(given: List<String>, private val headers: Map<String, String>) {
  private val sites = given.mapNotNull { address ->
    try {
      URL(address)
    } catch (e: MalformedURLException) {
      // A film on the device itself has no site.
      null
    }
  }

  private fun given(to: URL) = sites.any { stays(it, to) }

  class Answer(val connection: HttpURLConnection, private val asked: String, private val back: Boolean) {
    /**
     * Where to ask for the next part. Not for one that went to another site and
     * came back: asked for directly, it would get the headers after all.
     */
    val direct: String get() = if (back) asked else connection.url.toString()
  }

  /**
   * The answer to a GET of [url], after any redirects. Java would follow those
   * with every header, and not from http to https. [extra] is the player's own.
   */
  fun open(
    url: String,
    extra: Map<String, String>,
    readTimeoutMs: Int,
    starting: (HttpURLConnection) -> Unit = {},
  ): Answer {
    var target = URL(url)
    var own = given(target)
    val first = own
    repeat(MAX_REDIRECTS) {
      val connection = target.openConnection() as HttpURLConnection
      connection.instanceFollowRedirects = false
      connection.connectTimeout = 20_000
      connection.readTimeout = readTimeoutMs
      (if (own) headers else elsewhere(target)).forEach(connection::setRequestProperty)
      extra.forEach(connection::setRequestProperty)
      starting(connection)
      if (connection.responseCode !in REDIRECTS) {
        return Answer(connection, url, first && !own && given(target))
      }
      val location = connection.getHeaderField("Location")
      connection.disconnect()
      val next = URL(target, location ?: throw IOException("redirect to nowhere"))
      if (next.protocol != "http" && next.protocol != "https") throw IOException("redirect to ${next.protocol}")
      // Once left, the first site gets them no more either: another site chose this address.
      own = own && given(next) && !(target.protocol == "https" && next.protocol == "http")
      target = next
    }
    throw IOException("too many redirects")
  }

  /** For a request that starts at [target]. */
  fun headersFor(target: URL): Map<String, String> = if (given(target)) headers else elsewhere(target)

  /** What another site may know. Many video sites answer only when told where the video belongs. */
  private fun elsewhere(to: URL): Map<String, String> {
    val out = LinkedHashMap<String, String>()
    for ((name, value) in headers) {
      when (val plain = name.lowercase()) {
        in HARMLESS -> out[name] = value
        "referer", "origin" -> nameOnly(value, to)?.let { out[name] = if (plain == "referer") "$it/" else it }
      }
    }
    return out
  }

  /** The site alone, as an address can hold a key. One with https is not named to one without. */
  private fun nameOnly(value: String, to: URL): String? = try {
    val from = URL(value)
    if (from.host.isEmpty() || (from.protocol != "http" && from.protocol != "https")) null
    else if (from.protocol == "https" && to.protocol != "https") null
    else "${from.protocol}://${from.host}" + if (from.port < 0 || from.port == from.defaultPort) "" else ":${from.port}"
  } catch (e: MalformedURLException) {
    null
  }

  companion object {
    private const val MAX_REDIRECTS = 20
    private val REDIRECTS = setOf(300, 301, 302, 303, 307, 308)
    private val HOME_ENDINGS = listOf(".local", ".lan", ".home.arpa", ".ts.net")
    private val HARMLESS = setOf("accept", "accept-language", "accept-encoding", "user-agent", "range")

    private fun port(url: URL) = if (url.port < 0) url.defaultPort else url.port

    private fun stays(from: URL, to: URL) = from.host.equals(to.host, true) &&
      ((from.protocol == to.protocol && port(from) == port(to)) ||
        (from.protocol == "http" && port(from) == 80 && to.protocol == "https" && port(to) == 443) ||
        (atHome(from.host) && (from.protocol == to.protocol || (from.protocol == "http" && to.protocol == "https"))))

    /**
     * A name or address that only counts at home: private addresses, one without a dot, and the
     * endings home networks and Tailscale use. There one name is one computer, whatever the port.
     * An IPv4 address inside an IPv6 one goes by the rule for IPv4.
     */
    private fun atHome(host: String): Boolean {
      // "nas.local." with the dot is the same name as "nas.local".
      val name = host.trim('[', ']').lowercase().removeSuffix(".")
      if (':' in name) {
        val g = groups(name)
        if (g.size != 8) return false
        val v4 = embeddedV4(g)
        return if (v4 != null) atHome(v4)
        else g[0] and 0xfe00 == 0xfc00 || g[0] and 0xffc0 == 0xfe80 || g == listOf(0, 0, 0, 0, 0, 0, 0, 1)
      }
      val ip = name.split('.').map { it.toIntOrNull() ?: -1 }
      if (ip.size == 4 && ip.all { it in 0..255 }) {
        val (a, b) = ip
        return a == 127 || a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) ||
          (a == 169 && b == 254) || (a == 100 && b in 64..127)
      }
      return '.' !in name || HOME_ENDINGS.any(name::endsWith)
    }

    /** The eight groups of an IPv6 address. */
    private fun groups(ip: String): List<Int> {
      fun read(side: String) = side.split(':').filter { it.isNotEmpty() }.flatMap { part ->
        if ('.' in part) part.split('.').map { it.toIntOrNull() ?: 0 }.chunked(2) { it[0] * 256 + it.last() }
        else listOf(part.toIntOrNull(16) ?: 0)
      }
      val sides = ip.substringBefore('%').split("::")
      val left = read(sides[0])
      val right = if (sides.size > 1) read(sides[1]) else emptyList()
      return left + List(maxOf(0, 8 - left.size - right.size)) { 0 } + right
    }

    /** The same ways of writing one inside the other as `embedded_v4` in src-tauri/src/http_fetch.rs. */
    private fun embeddedV4(g: List<Int>): String? {
      fun v4(hi: Int, lo: Int) = "${hi shr 8}.${hi and 255}.${lo shr 8}.${lo and 255}"
      val start = g.subList(0, 6)
      return when {
        g[0] == 0x2002 -> v4(g[1], g[2])
        // `::` and `::1` are IPv6's own.
        start.all { it == 0 } && g[6] == 0 && g[7] <= 1 -> null
        start == listOf(0, 0, 0, 0, 0, 0) || start == listOf(0, 0, 0, 0, 0, 0xffff) ||
          start == listOf(0, 0, 0, 0, 0xffff, 0) || start == listOf(0x64, 0xff9b, 0, 0, 0, 0) -> v4(g[6], g[7])
        else -> null
      }
    }
  }
}
