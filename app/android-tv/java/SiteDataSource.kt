package app.harbor

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.HttpUtil
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.net.HttpURLConnection
import java.util.zip.GZIPInputStream

/**
 * ExoPlayer's way to the network. Its own one sends a video's headers to every
 * site, on redirects too, and leaves no room to change that. See [SiteHttp].
 */
@OptIn(UnstableApi::class)
class SiteDataSource(private val site: SiteHttp) : BaseDataSource(true), HttpDataSource {
  class Factory(private val site: SiteHttp) : DataSource.Factory {
    override fun createDataSource(): DataSource = SiteDataSource(site)
  }

  private val own = LinkedHashMap<String, String>()
  private var spec: DataSpec? = null
  private var connection: HttpURLConnection? = null
  private var input: InputStream? = null
  private var opened = false
  private var code = -1
  // What is still to come. Unset when the server did not say.
  private var left = UNSET

  override fun open(dataSpec: DataSpec): Long {
    spec = dataSpec
    transferInitializing(dataSpec)
    try {
      return connect(dataSpec)
    } catch (e: HttpDataSource.HttpDataSourceException) {
      hangUp()
      throw e
    } catch (e: IOException) {
      hangUp()
      throw HttpDataSource.HttpDataSourceException.createForIOException(
        e, dataSpec, HttpDataSource.HttpDataSourceException.TYPE_OPEN,
      )
    }
  }

  private fun connect(dataSpec: DataSpec): Long {
    if (dataSpec.httpMethod != DataSpec.HTTP_METHOD_GET) throw IOException("only GET")
    val extra = LinkedHashMap(own)
    extra.putAll(dataSpec.httpRequestHeaders)
    HttpUtil.buildRangeRequestHeader(dataSpec.position, dataSpec.length)?.let { extra["Range"] = it }
    extra["Accept-Encoding"] = if (dataSpec.isFlagSet(DataSpec.FLAG_ALLOW_GZIP)) "gzip" else "identity"
    val answer = site.open(dataSpec.uri.toString(), extra, 30_000) { connection = it }.connection
    connection = answer
    code = answer.responseCode
    if (code !in 200..299) return refused(answer, dataSpec)

    // A server that does not know about parts sends all from the start.
    var skip = if (code == 200) dataSpec.position else 0
    val packed = answer.contentEncoding.equals("gzip", true)
    left = dataSpec.length
    if (left == UNSET && !packed) {
      val size = HttpUtil.getContentLength(
        answer.getHeaderField("Content-Length"), answer.getHeaderField("Content-Range"),
      )
      if (size != UNSET) left = size - skip
    }
    val stream = answer.inputStream.let { if (packed) GZIPInputStream(it) else it }
    input = stream
    begin(dataSpec)
    val buffer = ByteArray(4096)
    while (skip > 0) {
      if (Thread.currentThread().isInterrupted) throw InterruptedIOException()
      val n = stream.read(buffer, 0, minOf(skip, buffer.size.toLong()).toInt())
      if (n < 0) throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
      skip -= n
      bytesTransferred(n)
    }
    return left
  }

  private fun begin(dataSpec: DataSpec) {
    opened = true
    transferStarted(dataSpec)
  }

  private fun refused(answer: HttpURLConnection, dataSpec: DataSpec): Long {
    val beyond = code == 416
    if (beyond && dataSpec.position == HttpUtil.getDocumentSize(answer.getHeaderField("Content-Range"))) {
      // Exactly at the end: nothing more to come, which is no error.
      left = 0
      begin(dataSpec)
      return if (dataSpec.length == UNSET) 0 else dataSpec.length
    }
    val said = try {
      answer.errorStream?.use { it.readBytes() } ?: ByteArray(0)
    } catch (e: IOException) {
      ByteArray(0)
    }
    throw HttpDataSource.InvalidResponseCodeException(
      code, answer.responseMessage,
      if (beyond) DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE) else null,
      responseHeaders, dataSpec, said,
    )
  }

  override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
    if (length == 0) return 0
    if (left == 0L) return C.RESULT_END_OF_INPUT
    try {
      val most = if (left == UNSET) length else minOf(length.toLong(), left).toInt()
      val n = input!!.read(buffer, offset, most)
      if (n < 0) return C.RESULT_END_OF_INPUT
      if (left != UNSET) left -= n
      bytesTransferred(n)
      return n
    } catch (e: IOException) {
      throw HttpDataSource.HttpDataSourceException.createForIOException(
        e, spec!!, HttpDataSource.HttpDataSourceException.TYPE_READ,
      )
    }
  }

  override fun close() {
    hangUp()
    if (!opened) return
    opened = false
    transferEnded()
  }

  private fun hangUp() {
    runCatching { input?.close() }
    input = null
    runCatching { connection?.disconnect() }
    connection = null
  }

  /** Where it really is, which the addresses inside a playlist start from. */
  override fun getUri(): Uri? = connection?.let { Uri.parse(it.url.toString()) } ?: spec?.uri

  override fun getResponseCode(): Int = if (connection == null) -1 else code

  @Suppress("SENSELESS_COMPARISON")
  override fun getResponseHeaders(): Map<String, List<String>> =
    connection?.headerFields?.filterKeys { it != null } ?: emptyMap()

  override fun setRequestProperty(name: String, value: String) {
    own[name] = value
  }

  override fun clearRequestProperty(name: String) {
    own.remove(name)
  }

  override fun clearAllRequestProperties() = own.clear()

  private companion object {
    const val UNSET = C.LENGTH_UNSET.toLong()
  }
}
