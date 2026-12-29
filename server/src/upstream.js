// Every request the server makes to the outside goes through here, so the address rules hold for
// the first address, for every redirect, and for the socket that is really opened.
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import { pipeline } from "node:stream";
import { embeddedV4 } from "./guard.js";

const MAX_REDIRECTS = 8;
const HEADERS_TIMEOUT_MS = 30_000;
const IDLE_TIMEOUT_MS = 60_000;

// Never passed on: they belong to one connection, to the person's browser, or to this server.
const DROP_REQUEST =
  /^(host|connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|expect|content-length|accept-encoding|cookie2?|x-harbor.*|x-forwarded-.*|forwarded|via|sec-.*)$/i;
const DROP_RESPONSE =
  /^(connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|set-cookie2?|content-encoding|content-length|strict-transport-security|alt-svc|clear-site-data)$/i;

const NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;

/** Allowed when the headers were written for this call and did not come from the person's browser. */
const GIVEN_REQUEST = /^(cookie|sec-(?!websocket).*)$/i;

// What any site may know. A sign-in can have any name, so everything else is for one site only. The
// same list as Pier's relay (app/src-tauri/src/http_redirect.rs) and Google TV (SiteHttp.kt).
export const HARMLESS = new Set(["accept", "accept-language", "accept-encoding", "user-agent", "range"]);

/** The site alone, as an address can hold a key. One with https is not named to one without. */
function siteOnly(value, to) {
  if (!URL.canParse(value)) return null;
  const { protocol, origin } = new URL(value);
  if (!/^https?:$/.test(protocol) || (protocol === "https:" && new URL(to).protocol !== "https:")) return null;
  return origin;
}

/**
 * A name or address that only counts at home: private addresses, one without a dot, and the endings
 * home networks and Tailscale use. There one name is one computer, whatever the port. An IPv4 address
 * inside an IPv6 one goes by the rule for IPv4.
 */
function atHome(hostname) {
  if (hostname.startsWith("[")) {
    const v4 = embeddedV4(hostname.slice(1, -1));
    return v4 ? atHome(v4) : hostname === "[::1]" || /^\[f([cd][0-9a-f]|e[89ab])[0-9a-f]:/.test(hostname);
  }
  if (/^[\d.]+$/.test(hostname))
    return /^(127|10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(hostname);
  // "nas.local." with the dot is the same name as "nas.local".
  const name = hostname.replace(/\.$/, "");
  return !name.includes(".") || /\.(local|lan|home\.arpa|ts\.net)$/.test(name);
}

/**
 * May the address `to` have what was given for `from`? The same scheme, name and port, or a site that
 * moves from plain http (80) to https (443) under its own name, as many home servers do, or a server at
 * home on another port of itself. Never from https to http.
 */
export const sharesHeaders = (from, to) =>
  from.origin === to.origin ||
  (from.hostname === to.hostname &&
    (from.protocol === to.protocol || (from.protocol === "http:" && to.protocol === "https:")) &&
    ((from.protocol !== to.protocol && !from.port && !to.port) || atHome(from.hostname)));

/** The headers for the address `to`, which is on another site than the one they were given for. */
export function forOtherSite(headers, to) {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    const plain = name.toLowerCase();
    if (HARMLESS.has(plain)) out[name] = value;
    if (plain !== "referer" && plain !== "origin") continue;
    const origin = siteOnly(value, to);
    if (origin) out[name] = plain === "referer" ? `${origin}/` : origin;
  }
  return out;
}

/** `given`: an add-on or a stream named these headers for one address, so its own cookies stay. */
export function cleanRequestHeaders(headers, given = false) {
  const out = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (!NAME.test(name) || (DROP_REQUEST.test(name) && !(given && GIVEN_REQUEST.test(name)))) continue;
    const text = String(value);
    if (/[\r\n\0]/.test(text)) continue;
    // Node refuses characters outside latin1.
    out[name.toLowerCase()] = /^[\t\x20-\x7e\x80-\xff]*$/.test(text) ? text : encodeURI(text);
  }
  return out;
}

export function cleanResponseHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || DROP_RESPONSE.test(name)) continue;
    out[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}

function unpacked(response) {
  const coding = String(response.headers["content-encoding"] ?? "").trim().toLowerCase();
  const flush = { flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH };
  const unpack =
    coding === "gzip" || coding === "x-gzip"
      ? zlib.createGunzip(flush)
      : coding === "deflate"
        ? zlib.createInflate(flush)
        : coding === "br"
          ? zlib.createBrotliDecompress()
          : null;
  if (!unpack) return response;
  pipeline(response, unpack, () => {});
  return unpack;
}

export function createUpstream(guard) {
  const agents = {
    "http:": new http.Agent({ keepAlive: true, maxSockets: 64, timeout: 30_000 }),
    "https:": new https.Agent({ keepAlive: true, maxSockets: 64, timeout: 30_000 }),
  };

  function once(url, { method, headers, body, signal }) {
    return new Promise((resolve, reject) => {
      const lib = url.protocol === "https:" ? https : http;
      const port = url.port || (url.protocol === "https:" ? 443 : 80);
      const request = lib.request(url, {
        method,
        headers,
        signal,
        agent: agents[url.protocol],
        lookup: guard.lookupFor(port),
        auth: url.username
          ? `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
          : undefined,
      });
      const timer = setTimeout(
        () => request.destroy(Object.assign(new Error("The site took too long to answer."), { code: "ETIMEDOUT" })),
        HEADERS_TIMEOUT_MS,
      );
      request.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      request.on("response", (response) => {
        clearTimeout(timer);
        resolve(response);
      });
      if (body?.length) request.end(body);
      else request.end();
    });
  }

  /**
   * redirect: "follow", "manual" (hand the 3xx back) or "error".
   * given: the headers were written for this address, cookies included.
   * A redirect to another site drops all but the harmless ones. `strayed` in the answer tells that one did.
   * raw: leave the bytes as they come (media). idle: 0 turns the stalled-body limit off.
   */
  async function open(address, options = {}) {
    const { redirect = "follow", raw = false, signal, idle = IDLE_TIMEOUT_MS } = options;
    let method = String(options.method ?? "GET").toUpperCase();
    if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|PROPFIND)$/.test(method))
      throw new Error("That kind of request is not supported.");
    let body = options.body;
    let url = guard.check(address);
    let headers = cleanRequestHeaders(options.headers, options.given === true);
    headers["accept-encoding"] = raw ? "identity" : "gzip, deflate, br";
    if (!headers.accept) headers.accept = "*/*";
    // A page can't name its browser here, and some sites (GitHub's API) refuse a call without a name.
    if (!headers["user-agent"]) headers["user-agent"] = "Harbor";

    let strayed = false;
    for (let hop = 0; ; hop += 1) {
      if (body?.length) headers["content-length"] = String(body.length);
      else if (method === "POST" || method === "PUT") headers["content-length"] = "0";
      const response = await once(url, { method, headers, body, signal });
      const location = response.headers.location;
      if (![301, 302, 303, 307, 308].includes(response.statusCode) || !location || redirect === "manual") {
        if (idle) {
          response.setTimeout(idle, () => {
            // Bytes that nobody took yet: the viewer paused, the site did not stop.
            if (response.readableLength > 0) response.socket?.setTimeout(idle);
            else response.destroy(new Error("The site stopped sending."));
          });
        }
        response.on("error", () => {});
        const stream = raw || method === "HEAD" ? response : unpacked(response);
        stream.on("error", () => {});
        return {
          status: response.statusCode,
          headers: response.headers,
          url: url.href,
          strayed,
          stream,
          /** Stops the transfer at once. */
          close: () => response.destroy(),
        };
      }
      response.resume();
      if (redirect === "error") throw new Error("The site sent us somewhere else.");
      if (hop >= MAX_REDIRECTS) throw new Error("The site kept sending us somewhere else.");
      const next = guard.check(new URL(location, url).href);
      if (!sharesHeaders(url, next)) {
        strayed = true;
        const type = headers["content-type"];
        headers = forOtherSite(headers, next.href);
        // Says what the body is, which goes along.
        if (type) headers["content-type"] = type;
      }
      if (
        response.statusCode === 303 ||
        ((response.statusCode === 301 || response.statusCode === 302) && method === "POST")
      ) {
        if (method !== "HEAD") method = "GET";
        body = undefined;
        delete headers["content-type"];
        delete headers["content-length"];
      }
      url = next;
    }
  }

  /** The whole answer in memory, at most `limit` bytes. */
  async function read(address, options = {}, limit = 5 * 1024 * 1024) {
    const answer = await open(address, options);
    return { ...answer, body: await drain(answer, limit) };
  }

  return { open, read, close: () => Object.values(agents).forEach((a) => a.destroy()) };
}

/** Reads a stream to the end, or fails once it is over `limit` bytes. */
export async function drain(answer, limit) {
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of answer.stream) {
      size += chunk.length;
      if (size > limit) throw new Error("The answer is too big.");
      chunks.push(chunk);
    }
  } finally {
    answer.close?.();
  }
  return Buffer.concat(chunks);
}
