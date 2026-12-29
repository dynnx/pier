// Made by apple/iOS/Tools/together-room/build.sh. Do not edit by hand.
(() => {
  // shims.ts
  var g = globalThis;
  var toChars = (bytes) => {
    let out = "";
    for (let i = 0; i < bytes.length; i += 4096)
      out += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return out;
  };
  var toBytes = (chars) => {
    const out = new Uint8Array(chars.length);
    for (let i = 0; i < chars.length; i += 1) out[i] = chars.charCodeAt(i);
    return out;
  };
  g.TextEncoder ??= class {
    // Lone surrogates become U+FFFD, as in a browser.
    encode(text2 = "") {
      const whole = text2.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "�");
      return toBytes(unescape(encodeURIComponent(whole)));
    }
  };
  g.TextDecoder ??= class {
    decode(bytes = new Uint8Array(0)) {
      return decodeURIComponent(escape(toChars(bytes)));
    }
  };
  var lastId = 0;
  var timers = /* @__PURE__ */ new Map();
  var start = (run, ms, repeats) => {
    const id = ++lastId;
    timers.set(id, { run, every: repeats ? ms : null });
    native.timer(id, Math.max(0, ms || 0));
    return id;
  };
  var stop = (id) => {
    if (id != null && timers.delete(id)) native.cancel(id);
  };
  g.setTimeout = (run, ms) => start(run, ms, false);
  g.setInterval = (run, ms) => start(run, ms, true);
  g.clearTimeout = g.clearInterval = stop;
  g.queueMicrotask ??= (run) => {
    Promise.resolve().then(run);
  };
  g.console ??= { error: (...all) => native.log(all.map(String).join(" ")) };
  g.crypto = {
    getRandomValues(into) {
      into.set(toBytes(native.random(into.length)));
      return into;
    },
    subtle: {
      importKey: async (_kind, words) => words,
      deriveBits: (how, words, bits) => new Promise(
        (done, fail) => native.stretch(
          toChars(words),
          toChars(how.salt),
          how.iterations,
          bits / 8,
          (raw) => raw.length === bits / 8 ? done(toBytes(raw).buffer) : fail(new Error("no key"))
        )
      )
    }
  };
  g.URL = class {
    constructor(text2) {
      const parts = native.address(text2);
      if (!parts) throw new TypeError("Invalid URL");
      Object.assign(this, parts);
    }
  };
  var sockets = /* @__PURE__ */ new Map();
  g.WebSocket = class {
    readyState = 0;
    binaryType = "arraybuffer";
    onopen = null;
    onmessage = null;
    onclose = null;
    onerror = null;
    id = ++lastId;
    constructor(url, protocol) {
      sockets.set(this.id, this);
      native.socketOpen(this.id, url, protocol);
    }
    send(bytes) {
      native.socketSend(this.id, toChars(bytes));
    }
    close() {
      if (this.readyState >= 2) return;
      this.readyState = 3;
      sockets.delete(this.id);
      native.socketClose(this.id);
    }
  };
  g.PierNative = {
    fire(id) {
      const timer = timers.get(id);
      if (!timer) return;
      if (timer.every === null) timers.delete(id);
      else native.timer(id, timer.every);
      timer.run();
    },
    socketOpened(id) {
      const ws = sockets.get(id);
      if (!ws) return;
      ws.readyState = 1;
      ws.onopen?.({});
    },
    socketBytes(id, chars) {
      sockets.get(id)?.onmessage?.({ data: toBytes(chars).buffer });
    },
    socketClosed(id) {
      const ws = sockets.get(id);
      if (!ws) return;
      sockets.delete(id);
      ws.readyState = 3;
      ws.onclose?.({});
    }
  };

  // ../../../../../../pier/app/node_modules/.pnpm/@noble+ciphers@1.3.0/node_modules/@noble/ciphers/esm/utils.js
  function isBytes(a) {
    return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
  }
  function abool(b) {
    if (typeof b !== "boolean")
      throw new Error(`boolean expected, not ${b}`);
  }
  function abytes(b, ...lengths) {
    if (!isBytes(b))
      throw new Error("Uint8Array expected");
    if (lengths.length > 0 && !lengths.includes(b.length))
      throw new Error("Uint8Array expected of length " + lengths + ", got length=" + b.length);
  }
  function aexists(instance, checkFinished = true) {
    if (instance.destroyed)
      throw new Error("Hash instance has been destroyed");
    if (checkFinished && instance.finished)
      throw new Error("Hash#digest() has already been called");
  }
  function aoutput(out, instance) {
    abytes(out);
    const min = instance.outputLen;
    if (out.length < min) {
      throw new Error("digestInto() expects output buffer of length at least " + min);
    }
  }
  function u8(arr) {
    return new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  }
  function u32(arr) {
    return new Uint32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
  }
  function clean(...arrays) {
    for (let i = 0; i < arrays.length; i++) {
      arrays[i].fill(0);
    }
  }
  function createView(arr) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  }
  var isLE = /* @__PURE__ */ (() => new Uint8Array(new Uint32Array([287454020]).buffer)[0] === 68)();
  function utf8ToBytes(str) {
    if (typeof str !== "string")
      throw new Error("string expected");
    return new Uint8Array(new TextEncoder().encode(str));
  }
  function toBytes2(data) {
    if (typeof data === "string")
      data = utf8ToBytes(data);
    else if (isBytes(data))
      data = copyBytes(data);
    else
      throw new Error("Uint8Array expected, got " + typeof data);
    return data;
  }
  function equalBytes(a, b) {
    if (a.length !== b.length)
      return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++)
      diff |= a[i] ^ b[i];
    return diff === 0;
  }
  var wrapCipher = /* @__NO_SIDE_EFFECTS__ */ (params, constructor) => {
    function wrappedCipher(key, ...args) {
      abytes(key);
      if (!isLE)
        throw new Error("Non little-endian hardware is not yet supported");
      if (params.nonceLength !== void 0) {
        const nonce = args[0];
        if (!nonce)
          throw new Error("nonce / iv required");
        if (params.varSizeNonce)
          abytes(nonce);
        else
          abytes(nonce, params.nonceLength);
      }
      const tagl = params.tagLength;
      if (tagl && args[1] !== void 0) {
        abytes(args[1]);
      }
      const cipher = constructor(key, ...args);
      const checkOutput = (fnLength, output) => {
        if (output !== void 0) {
          if (fnLength !== 2)
            throw new Error("cipher output not supported");
          abytes(output);
        }
      };
      let called = false;
      const wrCipher = {
        encrypt(data, output) {
          if (called)
            throw new Error("cannot encrypt() twice with same key + nonce");
          called = true;
          abytes(data);
          checkOutput(cipher.encrypt.length, output);
          return cipher.encrypt(data, output);
        },
        decrypt(data, output) {
          abytes(data);
          if (tagl && data.length < tagl)
            throw new Error("invalid ciphertext length: smaller than tagLength=" + tagl);
          checkOutput(cipher.decrypt.length, output);
          return cipher.decrypt(data, output);
        }
      };
      return wrCipher;
    }
    Object.assign(wrappedCipher, params);
    return wrappedCipher;
  };
  function getOutput(expectedLength, out, onlyAligned = true) {
    if (out === void 0)
      return new Uint8Array(expectedLength);
    if (out.length !== expectedLength)
      throw new Error("invalid output length, expected " + expectedLength + ", got: " + out.length);
    if (onlyAligned && !isAligned32(out))
      throw new Error("invalid output, must be aligned");
    return out;
  }
  function setBigUint64(view, byteOffset, value, isLE2) {
    if (typeof view.setBigUint64 === "function")
      return view.setBigUint64(byteOffset, value, isLE2);
    const _32n = BigInt(32);
    const _u32_max = BigInt(4294967295);
    const wh = Number(value >> _32n & _u32_max);
    const wl = Number(value & _u32_max);
    const h = isLE2 ? 4 : 0;
    const l = isLE2 ? 0 : 4;
    view.setUint32(byteOffset + h, wh, isLE2);
    view.setUint32(byteOffset + l, wl, isLE2);
  }
  function u64Lengths(dataLength, aadLength, isLE2) {
    abool(isLE2);
    const num = new Uint8Array(16);
    const view = createView(num);
    setBigUint64(view, 0, BigInt(aadLength), isLE2);
    setBigUint64(view, 8, BigInt(dataLength), isLE2);
    return num;
  }
  function isAligned32(bytes) {
    return bytes.byteOffset % 4 === 0;
  }
  function copyBytes(bytes) {
    return Uint8Array.from(bytes);
  }

  // ../../../../../../pier/app/node_modules/.pnpm/@noble+ciphers@1.3.0/node_modules/@noble/ciphers/esm/_polyval.js
  var BLOCK_SIZE = 16;
  var ZEROS16 = /* @__PURE__ */ new Uint8Array(16);
  var ZEROS32 = u32(ZEROS16);
  var POLY = 225;
  var mul2 = (s0, s1, s2, s3) => {
    const hiBit = s3 & 1;
    return {
      s3: s2 << 31 | s3 >>> 1,
      s2: s1 << 31 | s2 >>> 1,
      s1: s0 << 31 | s1 >>> 1,
      s0: s0 >>> 1 ^ POLY << 24 & -(hiBit & 1)
      // reduce % poly
    };
  };
  var swapLE = (n) => (n >>> 0 & 255) << 24 | (n >>> 8 & 255) << 16 | (n >>> 16 & 255) << 8 | n >>> 24 & 255 | 0;
  function _toGHASHKey(k) {
    k.reverse();
    const hiBit = k[15] & 1;
    let carry = 0;
    for (let i = 0; i < k.length; i++) {
      const t = k[i];
      k[i] = t >>> 1 | carry;
      carry = (t & 1) << 7;
    }
    k[0] ^= -hiBit & 225;
    return k;
  }
  var estimateWindow = (bytes) => {
    if (bytes > 64 * 1024)
      return 8;
    if (bytes > 1024)
      return 4;
    return 2;
  };
  var GHASH = class {
    // We select bits per window adaptively based on expectedLength
    constructor(key, expectedLength) {
      this.blockLen = BLOCK_SIZE;
      this.outputLen = BLOCK_SIZE;
      this.s0 = 0;
      this.s1 = 0;
      this.s2 = 0;
      this.s3 = 0;
      this.finished = false;
      key = toBytes2(key);
      abytes(key, 16);
      const kView = createView(key);
      let k0 = kView.getUint32(0, false);
      let k1 = kView.getUint32(4, false);
      let k2 = kView.getUint32(8, false);
      let k3 = kView.getUint32(12, false);
      const doubles = [];
      for (let i = 0; i < 128; i++) {
        doubles.push({ s0: swapLE(k0), s1: swapLE(k1), s2: swapLE(k2), s3: swapLE(k3) });
        ({ s0: k0, s1: k1, s2: k2, s3: k3 } = mul2(k0, k1, k2, k3));
      }
      const W = estimateWindow(expectedLength || 1024);
      if (![1, 2, 4, 8].includes(W))
        throw new Error("ghash: invalid window size, expected 2, 4 or 8");
      this.W = W;
      const bits = 128;
      const windows = bits / W;
      const windowSize = this.windowSize = 2 ** W;
      const items = [];
      for (let w = 0; w < windows; w++) {
        for (let byte = 0; byte < windowSize; byte++) {
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let j = 0; j < W; j++) {
            const bit = byte >>> W - j - 1 & 1;
            if (!bit)
              continue;
            const { s0: d0, s1: d1, s2: d2, s3: d3 } = doubles[W * w + j];
            s0 ^= d0, s1 ^= d1, s2 ^= d2, s3 ^= d3;
          }
          items.push({ s0, s1, s2, s3 });
        }
      }
      this.t = items;
    }
    _updateBlock(s0, s1, s2, s3) {
      s0 ^= this.s0, s1 ^= this.s1, s2 ^= this.s2, s3 ^= this.s3;
      const { W, t, windowSize } = this;
      let o0 = 0, o1 = 0, o2 = 0, o3 = 0;
      const mask = (1 << W) - 1;
      let w = 0;
      for (const num of [s0, s1, s2, s3]) {
        for (let bytePos = 0; bytePos < 4; bytePos++) {
          const byte = num >>> 8 * bytePos & 255;
          for (let bitPos = 8 / W - 1; bitPos >= 0; bitPos--) {
            const bit = byte >>> W * bitPos & mask;
            const { s0: e0, s1: e1, s2: e2, s3: e3 } = t[w * windowSize + bit];
            o0 ^= e0, o1 ^= e1, o2 ^= e2, o3 ^= e3;
            w += 1;
          }
        }
      }
      this.s0 = o0;
      this.s1 = o1;
      this.s2 = o2;
      this.s3 = o3;
    }
    update(data) {
      aexists(this);
      data = toBytes2(data);
      abytes(data);
      const b32 = u32(data);
      const blocks = Math.floor(data.length / BLOCK_SIZE);
      const left = data.length % BLOCK_SIZE;
      for (let i = 0; i < blocks; i++) {
        this._updateBlock(b32[i * 4 + 0], b32[i * 4 + 1], b32[i * 4 + 2], b32[i * 4 + 3]);
      }
      if (left) {
        ZEROS16.set(data.subarray(blocks * BLOCK_SIZE));
        this._updateBlock(ZEROS32[0], ZEROS32[1], ZEROS32[2], ZEROS32[3]);
        clean(ZEROS32);
      }
      return this;
    }
    destroy() {
      const { t } = this;
      for (const elm of t) {
        elm.s0 = 0, elm.s1 = 0, elm.s2 = 0, elm.s3 = 0;
      }
    }
    digestInto(out) {
      aexists(this);
      aoutput(out, this);
      this.finished = true;
      const { s0, s1, s2, s3 } = this;
      const o32 = u32(out);
      o32[0] = s0;
      o32[1] = s1;
      o32[2] = s2;
      o32[3] = s3;
      return out;
    }
    digest() {
      const res = new Uint8Array(BLOCK_SIZE);
      this.digestInto(res);
      this.destroy();
      return res;
    }
  };
  var Polyval = class extends GHASH {
    constructor(key, expectedLength) {
      key = toBytes2(key);
      abytes(key);
      const ghKey = _toGHASHKey(copyBytes(key));
      super(ghKey, expectedLength);
      clean(ghKey);
    }
    update(data) {
      data = toBytes2(data);
      aexists(this);
      const b32 = u32(data);
      const left = data.length % BLOCK_SIZE;
      const blocks = Math.floor(data.length / BLOCK_SIZE);
      for (let i = 0; i < blocks; i++) {
        this._updateBlock(swapLE(b32[i * 4 + 3]), swapLE(b32[i * 4 + 2]), swapLE(b32[i * 4 + 1]), swapLE(b32[i * 4 + 0]));
      }
      if (left) {
        ZEROS16.set(data.subarray(blocks * BLOCK_SIZE));
        this._updateBlock(swapLE(ZEROS32[3]), swapLE(ZEROS32[2]), swapLE(ZEROS32[1]), swapLE(ZEROS32[0]));
        clean(ZEROS32);
      }
      return this;
    }
    digestInto(out) {
      aexists(this);
      aoutput(out, this);
      this.finished = true;
      const { s0, s1, s2, s3 } = this;
      const o32 = u32(out);
      o32[0] = s0;
      o32[1] = s1;
      o32[2] = s2;
      o32[3] = s3;
      return out.reverse();
    }
  };
  function wrapConstructorWithKey(hashCons) {
    const hashC = (msg, key) => hashCons(key, msg.length).update(toBytes2(msg)).digest();
    const tmp = hashCons(new Uint8Array(16), 0);
    hashC.outputLen = tmp.outputLen;
    hashC.blockLen = tmp.blockLen;
    hashC.create = (key, expectedLength) => hashCons(key, expectedLength);
    return hashC;
  }
  var ghash = wrapConstructorWithKey((key, expectedLength) => new GHASH(key, expectedLength));
  var polyval = wrapConstructorWithKey((key, expectedLength) => new Polyval(key, expectedLength));

  // ../../../../../../pier/app/node_modules/.pnpm/@noble+ciphers@1.3.0/node_modules/@noble/ciphers/esm/aes.js
  var BLOCK_SIZE2 = 16;
  var BLOCK_SIZE32 = 4;
  var EMPTY_BLOCK = /* @__PURE__ */ new Uint8Array(BLOCK_SIZE2);
  var POLY2 = 283;
  function mul22(n) {
    return n << 1 ^ POLY2 & -(n >> 7);
  }
  function mul(a, b) {
    let res = 0;
    for (; b > 0; b >>= 1) {
      res ^= a & -(b & 1);
      a = mul22(a);
    }
    return res;
  }
  var sbox = /* @__PURE__ */ (() => {
    const t = new Uint8Array(256);
    for (let i = 0, x = 1; i < 256; i++, x ^= mul22(x))
      t[i] = x;
    const box = new Uint8Array(256);
    box[0] = 99;
    for (let i = 0; i < 255; i++) {
      let x = t[255 - i];
      x |= x << 8;
      box[t[i]] = (x ^ x >> 4 ^ x >> 5 ^ x >> 6 ^ x >> 7 ^ 99) & 255;
    }
    clean(t);
    return box;
  })();
  var rotr32_8 = (n) => n << 24 | n >>> 8;
  var rotl32_8 = (n) => n << 8 | n >>> 24;
  function genTtable(sbox2, fn) {
    if (sbox2.length !== 256)
      throw new Error("Wrong sbox length");
    const T0 = new Uint32Array(256).map((_, j) => fn(sbox2[j]));
    const T1 = T0.map(rotl32_8);
    const T2 = T1.map(rotl32_8);
    const T3 = T2.map(rotl32_8);
    const T01 = new Uint32Array(256 * 256);
    const T23 = new Uint32Array(256 * 256);
    const sbox22 = new Uint16Array(256 * 256);
    for (let i = 0; i < 256; i++) {
      for (let j = 0; j < 256; j++) {
        const idx = i * 256 + j;
        T01[idx] = T0[i] ^ T1[j];
        T23[idx] = T2[i] ^ T3[j];
        sbox22[idx] = sbox2[i] << 8 | sbox2[j];
      }
    }
    return { sbox: sbox2, sbox2: sbox22, T0, T1, T2, T3, T01, T23 };
  }
  var tableEncoding = /* @__PURE__ */ genTtable(sbox, (s) => mul(s, 3) << 24 | s << 16 | s << 8 | mul(s, 2));
  var xPowers = /* @__PURE__ */ (() => {
    const p = new Uint8Array(16);
    for (let i = 0, x = 1; i < 16; i++, x = mul22(x))
      p[i] = x;
    return p;
  })();
  function expandKeyLE(key) {
    abytes(key);
    const len = key.length;
    if (![16, 24, 32].includes(len))
      throw new Error("aes: invalid key size, should be 16, 24 or 32, got " + len);
    const { sbox2 } = tableEncoding;
    const toClean = [];
    if (!isAligned32(key))
      toClean.push(key = copyBytes(key));
    const k32 = u32(key);
    const Nk = k32.length;
    const subByte = (n) => applySbox(sbox2, n, n, n, n);
    const xk = new Uint32Array(len + 28);
    xk.set(k32);
    for (let i = Nk; i < xk.length; i++) {
      let t = xk[i - 1];
      if (i % Nk === 0)
        t = subByte(rotr32_8(t)) ^ xPowers[i / Nk - 1];
      else if (Nk > 6 && i % Nk === 4)
        t = subByte(t);
      xk[i] = xk[i - Nk] ^ t;
    }
    clean(...toClean);
    return xk;
  }
  function apply0123(T01, T23, s0, s1, s2, s3) {
    return T01[s0 << 8 & 65280 | s1 >>> 8 & 255] ^ T23[s2 >>> 8 & 65280 | s3 >>> 24 & 255];
  }
  function applySbox(sbox2, s0, s1, s2, s3) {
    return sbox2[s0 & 255 | s1 & 65280] | sbox2[s2 >>> 16 & 255 | s3 >>> 16 & 65280] << 16;
  }
  function encrypt(xk, s0, s1, s2, s3) {
    const { sbox2, T01, T23 } = tableEncoding;
    let k = 0;
    s0 ^= xk[k++], s1 ^= xk[k++], s2 ^= xk[k++], s3 ^= xk[k++];
    const rounds = xk.length / 4 - 2;
    for (let i = 0; i < rounds; i++) {
      const t02 = xk[k++] ^ apply0123(T01, T23, s0, s1, s2, s3);
      const t12 = xk[k++] ^ apply0123(T01, T23, s1, s2, s3, s0);
      const t22 = xk[k++] ^ apply0123(T01, T23, s2, s3, s0, s1);
      const t32 = xk[k++] ^ apply0123(T01, T23, s3, s0, s1, s2);
      s0 = t02, s1 = t12, s2 = t22, s3 = t32;
    }
    const t0 = xk[k++] ^ applySbox(sbox2, s0, s1, s2, s3);
    const t1 = xk[k++] ^ applySbox(sbox2, s1, s2, s3, s0);
    const t2 = xk[k++] ^ applySbox(sbox2, s2, s3, s0, s1);
    const t3 = xk[k++] ^ applySbox(sbox2, s3, s0, s1, s2);
    return { s0: t0, s1: t1, s2: t2, s3: t3 };
  }
  function ctr32(xk, isLE2, nonce, src, dst) {
    abytes(nonce, BLOCK_SIZE2);
    abytes(src);
    dst = getOutput(src.length, dst);
    const ctr = nonce;
    const c32 = u32(ctr);
    const view = createView(ctr);
    const src32 = u32(src);
    const dst32 = u32(dst);
    const ctrPos = isLE2 ? 0 : 12;
    const srcLen = src.length;
    let ctrNum = view.getUint32(ctrPos, isLE2);
    let { s0, s1, s2, s3 } = encrypt(xk, c32[0], c32[1], c32[2], c32[3]);
    for (let i = 0; i + 4 <= src32.length; i += 4) {
      dst32[i + 0] = src32[i + 0] ^ s0;
      dst32[i + 1] = src32[i + 1] ^ s1;
      dst32[i + 2] = src32[i + 2] ^ s2;
      dst32[i + 3] = src32[i + 3] ^ s3;
      ctrNum = ctrNum + 1 >>> 0;
      view.setUint32(ctrPos, ctrNum, isLE2);
      ({ s0, s1, s2, s3 } = encrypt(xk, c32[0], c32[1], c32[2], c32[3]));
    }
    const start2 = BLOCK_SIZE2 * Math.floor(src32.length / BLOCK_SIZE32);
    if (start2 < srcLen) {
      const b32 = new Uint32Array([s0, s1, s2, s3]);
      const buf = u8(b32);
      for (let i = start2, pos = 0; i < srcLen; i++, pos++)
        dst[i] = src[i] ^ buf[pos];
      clean(b32);
    }
    return dst;
  }
  function computeTag(fn, isLE2, key, data, AAD) {
    const aadLength = AAD ? AAD.length : 0;
    const h = fn.create(key, data.length + aadLength);
    if (AAD)
      h.update(AAD);
    const num = u64Lengths(8 * data.length, 8 * aadLength, isLE2);
    h.update(data);
    h.update(num);
    const res = h.digest();
    clean(num);
    return res;
  }
  var gcm = /* @__PURE__ */ wrapCipher({ blockSize: 16, nonceLength: 12, tagLength: 16, varSizeNonce: true }, function aesgcm(key, nonce, AAD) {
    if (nonce.length < 8)
      throw new Error("aes/gcm: invalid nonce length");
    const tagLength = 16;
    function _computeTag(authKey, tagMask, data) {
      const tag = computeTag(ghash, false, authKey, data, AAD);
      for (let i = 0; i < tagMask.length; i++)
        tag[i] ^= tagMask[i];
      return tag;
    }
    function deriveKeys() {
      const xk = expandKeyLE(key);
      const authKey = EMPTY_BLOCK.slice();
      const counter = EMPTY_BLOCK.slice();
      ctr32(xk, false, counter, counter, authKey);
      if (nonce.length === 12) {
        counter.set(nonce);
      } else {
        const nonceLen = EMPTY_BLOCK.slice();
        const view = createView(nonceLen);
        setBigUint64(view, 8, BigInt(nonce.length * 8), false);
        const g2 = ghash.create(authKey).update(nonce).update(nonceLen);
        g2.digestInto(counter);
        g2.destroy();
      }
      const tagMask = ctr32(xk, false, counter, EMPTY_BLOCK);
      return { xk, authKey, counter, tagMask };
    }
    return {
      encrypt(plaintext) {
        const { xk, authKey, counter, tagMask } = deriveKeys();
        const out = new Uint8Array(plaintext.length + tagLength);
        const toClean = [xk, authKey, counter, tagMask];
        if (!isAligned32(plaintext))
          toClean.push(plaintext = copyBytes(plaintext));
        ctr32(xk, false, counter, plaintext, out.subarray(0, plaintext.length));
        const tag = _computeTag(authKey, tagMask, out.subarray(0, out.length - tagLength));
        toClean.push(tag);
        out.set(tag, plaintext.length);
        clean(...toClean);
        return out;
      },
      decrypt(ciphertext) {
        const { xk, authKey, counter, tagMask } = deriveKeys();
        const toClean = [xk, authKey, tagMask, counter];
        if (!isAligned32(ciphertext))
          toClean.push(ciphertext = copyBytes(ciphertext));
        const data = ciphertext.subarray(0, -tagLength);
        const passedTag = ciphertext.subarray(-tagLength);
        const tag = _computeTag(authKey, tagMask, data);
        toClean.push(tag);
        if (!equalBytes(tag, passedTag))
          throw new Error("aes/gcm: invalid ghash tag");
        const out = ctr32(xk, false, counter, data);
        clean(...toClean);
        return out;
      }
    };
  });

  // ../../../../../../pier/app/node_modules/.pnpm/@noble+hashes@1.8.0/node_modules/@noble/hashes/esm/utils.js
  function isBytes2(a) {
    return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
  }
  function anumber(n) {
    if (!Number.isSafeInteger(n) || n < 0)
      throw new Error("positive integer expected, got " + n);
  }
  function abytes2(b, ...lengths) {
    if (!isBytes2(b))
      throw new Error("Uint8Array expected");
    if (lengths.length > 0 && !lengths.includes(b.length))
      throw new Error("Uint8Array expected of length " + lengths + ", got length=" + b.length);
  }
  function ahash(h) {
    if (typeof h !== "function" || typeof h.create !== "function")
      throw new Error("Hash should be wrapped by utils.createHasher");
    anumber(h.outputLen);
    anumber(h.blockLen);
  }
  function aexists2(instance, checkFinished = true) {
    if (instance.destroyed)
      throw new Error("Hash instance has been destroyed");
    if (checkFinished && instance.finished)
      throw new Error("Hash#digest() has already been called");
  }
  function aoutput2(out, instance) {
    abytes2(out);
    const min = instance.outputLen;
    if (out.length < min) {
      throw new Error("digestInto() expects output buffer of length at least " + min);
    }
  }
  function clean2(...arrays) {
    for (let i = 0; i < arrays.length; i++) {
      arrays[i].fill(0);
    }
  }
  function createView2(arr) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  }
  function rotr(word, shift) {
    return word << 32 - shift | word >>> shift;
  }
  var nextTick = async () => {
  };
  async function asyncLoop(iters, tick, cb) {
    let ts = Date.now();
    for (let i = 0; i < iters; i++) {
      cb(i);
      const diff = Date.now() - ts;
      if (diff >= 0 && diff < tick)
        continue;
      await nextTick();
      ts += diff;
    }
  }
  function utf8ToBytes2(str) {
    if (typeof str !== "string")
      throw new Error("string expected");
    return new Uint8Array(new TextEncoder().encode(str));
  }
  function toBytes3(data) {
    if (typeof data === "string")
      data = utf8ToBytes2(data);
    abytes2(data);
    return data;
  }
  function kdfInputToBytes(data) {
    if (typeof data === "string")
      data = utf8ToBytes2(data);
    abytes2(data);
    return data;
  }
  function checkOpts(defaults, opts) {
    if (opts !== void 0 && {}.toString.call(opts) !== "[object Object]")
      throw new Error("options should be object or undefined");
    const merged = Object.assign(defaults, opts);
    return merged;
  }
  var Hash2 = class {
  };
  function createHasher(hashCons) {
    const hashC = (msg) => hashCons().update(toBytes3(msg)).digest();
    const tmp = hashCons();
    hashC.outputLen = tmp.outputLen;
    hashC.blockLen = tmp.blockLen;
    hashC.create = () => hashCons();
    return hashC;
  }

  // ../../../../../../pier/app/node_modules/.pnpm/@noble+hashes@1.8.0/node_modules/@noble/hashes/esm/hmac.js
  var HMAC = class extends Hash2 {
    constructor(hash, _key) {
      super();
      this.finished = false;
      this.destroyed = false;
      ahash(hash);
      const key = toBytes3(_key);
      this.iHash = hash.create();
      if (typeof this.iHash.update !== "function")
        throw new Error("Expected instance of class which extends utils.Hash");
      this.blockLen = this.iHash.blockLen;
      this.outputLen = this.iHash.outputLen;
      const blockLen = this.blockLen;
      const pad = new Uint8Array(blockLen);
      pad.set(key.length > blockLen ? hash.create().update(key).digest() : key);
      for (let i = 0; i < pad.length; i++)
        pad[i] ^= 54;
      this.iHash.update(pad);
      this.oHash = hash.create();
      for (let i = 0; i < pad.length; i++)
        pad[i] ^= 54 ^ 92;
      this.oHash.update(pad);
      clean2(pad);
    }
    update(buf) {
      aexists2(this);
      this.iHash.update(buf);
      return this;
    }
    digestInto(out) {
      aexists2(this);
      abytes2(out, this.outputLen);
      this.finished = true;
      this.iHash.digestInto(out);
      this.oHash.update(out);
      this.oHash.digestInto(out);
      this.destroy();
    }
    digest() {
      const out = new Uint8Array(this.oHash.outputLen);
      this.digestInto(out);
      return out;
    }
    _cloneInto(to) {
      to || (to = Object.create(Object.getPrototypeOf(this), {}));
      const { oHash, iHash, finished, destroyed, blockLen, outputLen } = this;
      to = to;
      to.finished = finished;
      to.destroyed = destroyed;
      to.blockLen = blockLen;
      to.outputLen = outputLen;
      to.oHash = oHash._cloneInto(to.oHash);
      to.iHash = iHash._cloneInto(to.iHash);
      return to;
    }
    clone() {
      return this._cloneInto();
    }
    destroy() {
      this.destroyed = true;
      this.oHash.destroy();
      this.iHash.destroy();
    }
  };
  var hmac = (hash, key, message) => new HMAC(hash, key).update(message).digest();
  hmac.create = (hash, key) => new HMAC(hash, key);

  // ../../../../../../pier/app/node_modules/.pnpm/@noble+hashes@1.8.0/node_modules/@noble/hashes/esm/pbkdf2.js
  function pbkdf2Init(hash, _password, _salt, _opts) {
    ahash(hash);
    const opts = checkOpts({ dkLen: 32, asyncTick: 10 }, _opts);
    const { c, dkLen, asyncTick } = opts;
    anumber(c);
    anumber(dkLen);
    anumber(asyncTick);
    if (c < 1)
      throw new Error("iterations (c) should be >= 1");
    const password = kdfInputToBytes(_password);
    const salt = kdfInputToBytes(_salt);
    const DK = new Uint8Array(dkLen);
    const PRF = hmac.create(hash, password);
    const PRFSalt = PRF._cloneInto().update(salt);
    return { c, dkLen, asyncTick, DK, PRF, PRFSalt };
  }
  function pbkdf2Output(PRF, PRFSalt, DK, prfW, u) {
    PRF.destroy();
    PRFSalt.destroy();
    if (prfW)
      prfW.destroy();
    clean2(u);
    return DK;
  }
  async function pbkdf2Async(hash, password, salt, opts) {
    const { c, dkLen, asyncTick, DK, PRF, PRFSalt } = pbkdf2Init(hash, password, salt, opts);
    let prfW;
    const arr = new Uint8Array(4);
    const view = createView2(arr);
    const u = new Uint8Array(PRF.outputLen);
    for (let ti = 1, pos = 0; pos < dkLen; ti++, pos += PRF.outputLen) {
      const Ti = DK.subarray(pos, pos + PRF.outputLen);
      view.setInt32(0, ti, false);
      (prfW = PRFSalt._cloneInto(prfW)).update(arr).digestInto(u);
      Ti.set(u.subarray(0, Ti.length));
      await asyncLoop(c - 1, asyncTick, () => {
        PRF._cloneInto(prfW).update(u).digestInto(u);
        for (let i = 0; i < Ti.length; i++)
          Ti[i] ^= u[i];
      });
    }
    return pbkdf2Output(PRF, PRFSalt, DK, prfW, u);
  }

  // ../../../../../../pier/app/node_modules/.pnpm/@noble+hashes@1.8.0/node_modules/@noble/hashes/esm/_md.js
  function setBigUint642(view, byteOffset, value, isLE2) {
    if (typeof view.setBigUint64 === "function")
      return view.setBigUint64(byteOffset, value, isLE2);
    const _32n = BigInt(32);
    const _u32_max = BigInt(4294967295);
    const wh = Number(value >> _32n & _u32_max);
    const wl = Number(value & _u32_max);
    const h = isLE2 ? 4 : 0;
    const l = isLE2 ? 0 : 4;
    view.setUint32(byteOffset + h, wh, isLE2);
    view.setUint32(byteOffset + l, wl, isLE2);
  }
  function Chi(a, b, c) {
    return a & b ^ ~a & c;
  }
  function Maj(a, b, c) {
    return a & b ^ a & c ^ b & c;
  }
  var HashMD = class extends Hash2 {
    constructor(blockLen, outputLen, padOffset, isLE2) {
      super();
      this.finished = false;
      this.length = 0;
      this.pos = 0;
      this.destroyed = false;
      this.blockLen = blockLen;
      this.outputLen = outputLen;
      this.padOffset = padOffset;
      this.isLE = isLE2;
      this.buffer = new Uint8Array(blockLen);
      this.view = createView2(this.buffer);
    }
    update(data) {
      aexists2(this);
      data = toBytes3(data);
      abytes2(data);
      const { view, buffer, blockLen } = this;
      const len = data.length;
      for (let pos = 0; pos < len; ) {
        const take = Math.min(blockLen - this.pos, len - pos);
        if (take === blockLen) {
          const dataView = createView2(data);
          for (; blockLen <= len - pos; pos += blockLen)
            this.process(dataView, pos);
          continue;
        }
        buffer.set(data.subarray(pos, pos + take), this.pos);
        this.pos += take;
        pos += take;
        if (this.pos === blockLen) {
          this.process(view, 0);
          this.pos = 0;
        }
      }
      this.length += data.length;
      this.roundClean();
      return this;
    }
    digestInto(out) {
      aexists2(this);
      aoutput2(out, this);
      this.finished = true;
      const { buffer, view, blockLen, isLE: isLE2 } = this;
      let { pos } = this;
      buffer[pos++] = 128;
      clean2(this.buffer.subarray(pos));
      if (this.padOffset > blockLen - pos) {
        this.process(view, 0);
        pos = 0;
      }
      for (let i = pos; i < blockLen; i++)
        buffer[i] = 0;
      setBigUint642(view, blockLen - 8, BigInt(this.length * 8), isLE2);
      this.process(view, 0);
      const oview = createView2(out);
      const len = this.outputLen;
      if (len % 4)
        throw new Error("_sha2: outputLen should be aligned to 32bit");
      const outLen = len / 4;
      const state = this.get();
      if (outLen > state.length)
        throw new Error("_sha2: outputLen bigger than state");
      for (let i = 0; i < outLen; i++)
        oview.setUint32(4 * i, state[i], isLE2);
    }
    digest() {
      const { buffer, outputLen } = this;
      this.digestInto(buffer);
      const res = buffer.slice(0, outputLen);
      this.destroy();
      return res;
    }
    _cloneInto(to) {
      to || (to = new this.constructor());
      to.set(...this.get());
      const { blockLen, buffer, length, finished, destroyed, pos } = this;
      to.destroyed = destroyed;
      to.finished = finished;
      to.length = length;
      to.pos = pos;
      if (length % blockLen)
        to.buffer.set(buffer);
      return to;
    }
    clone() {
      return this._cloneInto();
    }
  };
  var SHA256_IV = /* @__PURE__ */ Uint32Array.from([
    1779033703,
    3144134277,
    1013904242,
    2773480762,
    1359893119,
    2600822924,
    528734635,
    1541459225
  ]);

  // ../../../../../../pier/app/node_modules/.pnpm/@noble+hashes@1.8.0/node_modules/@noble/hashes/esm/sha2.js
  var SHA256_K = /* @__PURE__ */ Uint32Array.from([
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298
  ]);
  var SHA256_W = /* @__PURE__ */ new Uint32Array(64);
  var SHA256 = class extends HashMD {
    constructor(outputLen = 32) {
      super(64, outputLen, 8, false);
      this.A = SHA256_IV[0] | 0;
      this.B = SHA256_IV[1] | 0;
      this.C = SHA256_IV[2] | 0;
      this.D = SHA256_IV[3] | 0;
      this.E = SHA256_IV[4] | 0;
      this.F = SHA256_IV[5] | 0;
      this.G = SHA256_IV[6] | 0;
      this.H = SHA256_IV[7] | 0;
    }
    get() {
      const { A, B, C, D, E, F, G, H } = this;
      return [A, B, C, D, E, F, G, H];
    }
    // prettier-ignore
    set(A, B, C, D, E, F, G, H) {
      this.A = A | 0;
      this.B = B | 0;
      this.C = C | 0;
      this.D = D | 0;
      this.E = E | 0;
      this.F = F | 0;
      this.G = G | 0;
      this.H = H | 0;
    }
    process(view, offset) {
      for (let i = 0; i < 16; i++, offset += 4)
        SHA256_W[i] = view.getUint32(offset, false);
      for (let i = 16; i < 64; i++) {
        const W15 = SHA256_W[i - 15];
        const W2 = SHA256_W[i - 2];
        const s0 = rotr(W15, 7) ^ rotr(W15, 18) ^ W15 >>> 3;
        const s1 = rotr(W2, 17) ^ rotr(W2, 19) ^ W2 >>> 10;
        SHA256_W[i] = s1 + SHA256_W[i - 7] + s0 + SHA256_W[i - 16] | 0;
      }
      let { A, B, C, D, E, F, G, H } = this;
      for (let i = 0; i < 64; i++) {
        const sigma1 = rotr(E, 6) ^ rotr(E, 11) ^ rotr(E, 25);
        const T1 = H + sigma1 + Chi(E, F, G) + SHA256_K[i] + SHA256_W[i] | 0;
        const sigma0 = rotr(A, 2) ^ rotr(A, 13) ^ rotr(A, 22);
        const T2 = sigma0 + Maj(A, B, C) | 0;
        H = G;
        G = F;
        F = E;
        E = D + T1 | 0;
        D = C;
        C = B;
        B = A;
        A = T1 + T2 | 0;
      }
      A = A + this.A | 0;
      B = B + this.B | 0;
      C = C + this.C | 0;
      D = D + this.D | 0;
      E = E + this.E | 0;
      F = F + this.F | 0;
      G = G + this.G | 0;
      H = H + this.H | 0;
      this.set(A, B, C, D, E, F, G, H);
    }
    roundClean() {
      clean2(SHA256_W);
    }
    destroy() {
      this.set(0, 0, 0, 0, 0, 0, 0, 0);
      clean2(this.buffer);
    }
  };
  var sha256 = /* @__PURE__ */ createHasher(() => new SHA256());

  // ../../../../app/src/lib/together/protocol.ts
  var ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  // ../../../../app/src/lib/together/simple/code.ts
  var SIMPLE_CODE_LENGTH = 8;
  var LABEL = "harbor-together|1";
  var ROUNDS = 6e5;
  var VERSION = 1;
  var encoder = new TextEncoder();
  var decoder = new TextDecoder();
  function isSimpleCode(code) {
    return typeof code === "string" && code.length === SIMPLE_CODE_LENGTH && !code.startsWith("LT") && [...code].every((c) => ROOM_CODE_ALPHABET.includes(c));
  }
  var made = /* @__PURE__ */ new Map();
  function roomKeys(code) {
    const known = made.get(code);
    if (known) return known;
    const keys = stretch(code).then((raw) => ({
      key: raw.slice(0, 32),
      topic: [...raw.slice(32)].map((b) => b.toString(16).padStart(2, "0")).join("")
    }));
    made.set(code, keys);
    keys.catch(() => made.delete(code));
    if (made.size > 4) made.delete(made.keys().next().value);
    return keys;
  }
  async function stretch(code) {
    const words = encoder.encode(code);
    const salt = encoder.encode(LABEL);
    if (typeof crypto.subtle?.deriveBits !== "function")
      return pbkdf2Async(sha256, words, salt, {
        c: ROUNDS,
        dkLen: 48,
        asyncTick: 20
      });
    const base = await crypto.subtle.importKey("raw", words, "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS },
        base,
        48 * 8
      )
    );
  }
  var about = (lane) => encoder.encode(`${LABEL}|${lane}`);
  function seal(keys, lane, value) {
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const box = gcm(keys.key, nonce, about(lane)).encrypt(encoder.encode(JSON.stringify(value)));
    const out = new Uint8Array(13 + box.length);
    out[0] = VERSION;
    out.set(nonce, 1);
    out.set(box, 13);
    return out;
  }
  function unseal(keys, lane, bytes) {
    if (bytes.length < 29 || bytes[0] !== VERSION) return null;
    try {
      const plain = gcm(keys.key, bytes.slice(1, 13), about(lane)).decrypt(bytes.slice(13));
      return JSON.parse(decoder.decode(plain));
    } catch {
      return null;
    }
  }
  function nickname(text2) {
    return [...sha256(encoder.encode(text2))].slice(0, 10).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ../../../../app/src/lib/together/simple/mqtt.ts
  var KEEP_ALIVE_S = 45;
  var PING_MS = 15e3;
  var SILENCE_MS = 35e3;
  var CONNECT_MS = 8e3;
  var RETRY_MS = [800, 2e3, 5e3, 1e4, 2e4];
  var encoder2 = new TextEncoder();
  var decoder2 = new TextDecoder();
  function text(value) {
    const body = encoder2.encode(value);
    const out = new Uint8Array(2 + body.length);
    out[0] = body.length >> 8;
    out[1] = body.length & 255;
    out.set(body, 2);
    return out;
  }
  function packet(head, ...parts) {
    const size = parts.reduce((n, p) => n + p.length, 0);
    const lead = [head];
    let left = size;
    do {
      const digit = left % 128;
      left = Math.floor(left / 128);
      lead.push(left > 0 ? digit | 128 : digit);
    } while (left > 0);
    const out = new Uint8Array(lead.length + size);
    out.set(lead);
    let at = lead.length;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
  var MessageServer = class {
    up = false;
    ws = null;
    topics = /* @__PURE__ */ new Set();
    buffer = new Uint8Array(0);
    closed = false;
    tries = 0;
    heard = 0;
    packetId = 0;
    retry = null;
    giveUp = null;
    timer = null;
    url;
    open;
    onMessage;
    onChange;
    constructor(url, open, onMessage, onChange) {
      this.url = url;
      this.open = open;
      this.onMessage = onMessage;
      this.onChange = onChange;
      this.connect();
    }
    subscribe(topic) {
      this.topics.add(topic);
      if (this.up) this.ask([topic]);
    }
    publish(topic, body) {
      if (!this.up) return false;
      return this.write(packet(48, text(topic), body));
    }
    close() {
      this.closed = true;
      if (this.retry) clearTimeout(this.retry);
      if (this.up) this.write(packet(224));
      this.drop();
    }
    ask(topics) {
      this.packetId = this.packetId % 65535 + 1;
      const id = new Uint8Array([this.packetId >> 8, this.packetId & 255]);
      this.write(packet(130, id, ...topics.flatMap((t) => [text(t), new Uint8Array([0])])));
    }
    write(bytes) {
      if (this.ws?.readyState !== 1) return false;
      try {
        this.ws.send(bytes);
        return true;
      } catch {
        return false;
      }
    }
    connect() {
      this.retry = null;
      if (this.closed) return;
      let ws;
      try {
        ws = this.open(this.url, "mqtt");
      } catch {
        this.again();
        return;
      }
      this.ws = ws;
      this.buffer = new Uint8Array(0);
      ws.binaryType = "arraybuffer";
      this.giveUp = setTimeout(() => this.lost(ws), CONNECT_MS);
      ws.onopen = () => {
        if (this.ws !== ws) return;
        const id = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => (b % 36).toString(36)).join("");
        const flags = new Uint8Array([4, 2, 0, KEEP_ALIVE_S]);
        this.write(packet(16, text("MQTT"), flags, text(id)));
      };
      ws.onmessage = (event) => {
        if (this.ws !== ws || !(event.data instanceof ArrayBuffer)) return;
        this.heard = Date.now();
        this.read(new Uint8Array(event.data));
      };
      ws.onclose = () => this.lost(ws);
      ws.onerror = () => this.lost(ws);
    }
    read(chunk) {
      let data = chunk;
      if (this.buffer.length > 0) {
        data = new Uint8Array(this.buffer.length + chunk.length);
        data.set(this.buffer);
        data.set(chunk, this.buffer.length);
      }
      for (; ; ) {
        let size = 0;
        let at = 1;
        let more = true;
        while (more && at <= 4 && at < data.length) {
          size += (data[at] & 127) * 128 ** (at - 1);
          more = (data[at] & 128) !== 0;
          at += 1;
        }
        if (more || data.length < at + size) break;
        this.handle(data[0], data.subarray(at, at + size));
        data = data.subarray(at + size);
      }
      this.buffer = data.slice();
    }
    handle(head, body) {
      const kind = head >> 4;
      if (kind === 2) {
        if (body[1] !== 0) {
          if (this.ws) this.lost(this.ws);
          return;
        }
        this.ask([...this.topics]);
      } else if (kind === 9) {
        if (this.up) return;
        this.up = true;
        this.tries = 0;
        if (this.giveUp) clearTimeout(this.giveUp);
        this.timer = setInterval(() => this.beat(), PING_MS);
        this.onChange();
      } else if (kind === 3) {
        const length = body[0] << 8 | body[1];
        const skip = (head & 6) === 0 ? 0 : 2;
        const start2 = 2 + length + skip;
        if (body.length < start2) return;
        this.onMessage(decoder2.decode(body.subarray(2, 2 + length)), body.slice(start2));
      }
    }
    beat() {
      if (Date.now() - this.heard > SILENCE_MS && this.ws) this.lost(this.ws);
      else this.write(packet(192));
    }
    lost(ws) {
      if (this.ws !== ws) return;
      this.drop();
      this.again();
    }
    drop() {
      const ws = this.ws;
      const was = this.up;
      this.ws = null;
      this.up = false;
      if (this.giveUp) clearTimeout(this.giveUp);
      if (this.timer) clearInterval(this.timer);
      if (ws) {
        ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
        try {
          ws.close();
        } catch {
        }
      }
      if (was && !this.closed) this.onChange();
    }
    again() {
      if (this.closed || this.retry) return;
      const wait = RETRY_MS[Math.min(this.tries, RETRY_MS.length - 1)];
      this.tries += 1;
      this.retry = setTimeout(() => this.connect(), wait);
    }
  };

  // ../../../../app/src/lib/together/simple/bus.ts
  var MESSAGE_SERVERS = [
    "wss://broker.hivemq.com:8884/mqtt",
    "wss://broker.emqx.io:8084/mqtt"
  ];
  var GAP_MS = 500;
  var FORGET_MS = 10 * 6e4;
  function randomId() {
    return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  var RoomBus = class {
    id = randomId();
    servers;
    sent = { u: 0, d: 0 };
    senders = /* @__PURE__ */ new Map();
    wasUp = false;
    closed = false;
    keys;
    onMessage;
    onChange;
    constructor(keys, options, onMessage, onChange) {
      this.keys = keys;
      this.onMessage = onMessage;
      this.onChange = onChange;
      const open = options.openWebSocket ?? ((url, protocol) => new WebSocket(url, protocol));
      this.servers = (options.servers ?? MESSAGE_SERVERS).map(
        (url) => new MessageServer(
          url,
          open,
          (topic, body) => this.receive(topic, body),
          () => this.changed()
        )
      );
      this.listen("d");
    }
    get up() {
      return this.servers.some((s) => s.up);
    }
    listen(lane) {
      for (const s of this.servers) s.subscribe(`${this.keys.topic}/${lane}`);
    }
    send(lane, body) {
      const frame = { f: this.id, n: this.sent[lane], b: body };
      this.sent[lane] += 1;
      const sealed = seal(this.keys, lane, frame);
      for (const s of this.servers) s.publish(`${this.keys.topic}/${lane}`, sealed);
    }
    close() {
      this.closed = true;
      for (const s of this.senders.values()) if (s.timer) clearTimeout(s.timer);
      this.senders.clear();
      for (const s of this.servers) s.close();
    }
    changed() {
      if (this.closed || this.up === this.wasUp) return;
      this.wasUp = this.up;
      this.onChange(this.wasUp);
    }
    receive(topic, bytes) {
      if (this.closed) return;
      const lane = topic.endsWith("/u") ? "u" : "d";
      const frame = unseal(this.keys, lane, bytes);
      if (!frame || typeof frame.f !== "string" || !Number.isInteger(frame.n)) return;
      if (frame.f === this.id) return;
      const key = `${lane}${frame.f}`;
      let sender = this.senders.get(key);
      if (!sender) {
        this.forget();
        sender = { next: frame.n, early: /* @__PURE__ */ new Map(), timer: null, at: 0 };
        this.senders.set(key, sender);
      }
      sender.at = Date.now();
      if (frame.n < sender.next || sender.early.has(frame.n)) return;
      sender.early.set(frame.n, frame.b);
      this.deliver(lane, frame.f, sender);
    }
    deliver(lane, from, sender) {
      while (sender.early.has(sender.next)) {
        const body = sender.early.get(sender.next);
        sender.early.delete(sender.next);
        sender.next += 1;
        this.onMessage(lane, from, body);
        if (this.closed) return;
      }
      if (sender.timer) clearTimeout(sender.timer);
      sender.timer = null;
      if (sender.early.size === 0) return;
      sender.timer = setTimeout(() => {
        sender.timer = null;
        sender.next = Math.min(...sender.early.keys());
        this.deliver(lane, from, sender);
      }, GAP_MS);
    }
    forget() {
      const old = Date.now() - FORGET_MS;
      for (const [key, s] of this.senders) if (s.at < old && !s.timer) this.senders.delete(key);
    }
  };

  // ../../../../app/src-tauri/relay/worker.js
  var WORKER_VERSION = 13;
  var MAX_AVATAR_LENGTH = 6e5;
  function sanitizeAvatar(v) {
    if (typeof v !== "string") return null;
    if (v.length === 0 || v.length > MAX_AVATAR_LENGTH) return null;
    if (!/^data:image\/(png|webp|jpeg|gif);base64,/i.test(v) && !/^https?:\/\//i.test(v)) return null;
    return v;
  }
  function sanitizeSource(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return void 0;
    const out = {};
    if (typeof v.title === "string" && v.title.length > 0) out.title = v.title.slice(0, 200);
    if (typeof v.resolution === "string" && v.resolution.length > 0)
      out.resolution = v.resolution.slice(0, 16);
    if (typeof v.infoHash === "string" && /^[0-9a-fA-F]{16,64}$/.test(v.infoHash))
      out.infoHash = v.infoHash.toLowerCase();
    if (typeof v.sizeBytes === "number" && isFinite(v.sizeBytes) && v.sizeBytes >= 0)
      out.sizeBytes = v.sizeBytes;
    if (typeof v.durationSec === "number" && isFinite(v.durationSec) && v.durationSec >= 0)
      out.durationSec = v.durationSec;
    if (typeof v.fileIdx === "number" && isFinite(v.fileIdx) && v.fileIdx >= 0)
      out.fileIdx = v.fileIdx;
    return Object.keys(out).length > 0 ? out : void 0;
  }
  function sanitizeColor(v) {
    if (typeof v !== "string") return null;
    if (!/^#[0-9a-f]{6}$/i.test(v)) return null;
    return v.toLowerCase();
  }
  var ROOM_IDLE_MS = 1e3 * 60 * 60 * 6;
  var HOST_GRACE_MS = 1e4;
  var AWAY_GRACE_MS = 12e4;
  var SYNC_SAVE_MS = 1e4;
  var SYNC_PHASES = /* @__PURE__ */ new Set(["ready", "buffering"]);
  var REACTIONS = /* @__PURE__ */ new Set(["😂", "😮", "😍", "😢", "🔥", "👏", "💀", "👍"]);
  var REACTION_BURST = 5;
  var REACTION_WINDOW_MS = 2e3;
  var MAX_SYNC_OFFSET_S = 3600;
  var PLAYBACK_ACTIONS = /* @__PURE__ */ new Set(["play", "pause", "seek"]);
  function sanitizeOffset(v) {
    if (typeof v !== "number" || !isFinite(v)) return void 0;
    return Math.round(Math.max(-MAX_SYNC_OFFSET_S, Math.min(MAX_SYNC_OFFSET_S, v)) * 10) / 10;
  }
  function sanitizeCause(v) {
    if (!v || typeof v !== "object") return void 0;
    if (typeof v.by !== "string" || v.by.length === 0 || v.by.length > 64) return void 0;
    if (!PLAYBACK_ACTIONS.has(v.action)) return void 0;
    if (typeof v.id !== "number" || !isFinite(v.id)) return void 0;
    return { by: v.by, action: v.action, id: v.id };
  }
  function peerAttachment(p) {
    return {
      clientId: p.clientId,
      name: p.name,
      joinedAt: p.joinedAt,
      ready: p.ready,
      color: p.color,
      status: p.status,
      offset: p.offset
    };
  }
  var Room = class {
    constructor(state) {
      this.state = state;
      this.peers = /* @__PURE__ */ new Map();
      this.syncState = null;
      this.hostClientId = null;
      this.started = false;
      this.syncStateAt = null;
      this.lastSyncSaveAt = 0;
      this.hostAwayUntil = null;
      this.away = /* @__PURE__ */ new Map();
      this.lastActivity = Date.now();
      for (const ws of state.getWebSockets()) {
        const att = ws.deserializeAttachment();
        if (att && att.clientId) this.peers.set(ws, { ...att, avatar: null, lastStateAt: 0 });
      }
      state.blockConcurrencyWhile(async () => {
        const stored = await state.storage.get([
          "syncState",
          "hostClientId",
          "started",
          "hostAwayUntil",
          "syncStateAt",
          "away"
        ]);
        this.syncState = stored.get("syncState") ?? null;
        this.hostClientId = stored.get("hostClientId") ?? null;
        this.started = stored.get("started") ?? false;
        this.hostAwayUntil = stored.get("hostAwayUntil") ?? null;
        this.syncStateAt = stored.get("syncStateAt") ?? null;
        this.away = new Map(stored.get("away") ?? []);
      });
    }
    saveHost() {
      if (this.hostClientId == null) this.state.storage.delete("hostClientId");
      else this.state.storage.put("hostClientId", this.hostClientId);
    }
    saveStarted() {
      this.state.storage.put("started", this.started);
    }
    saveSync() {
      this.lastSyncSaveAt = Date.now();
      if (this.syncState == null) {
        this.state.storage.delete("syncState");
        this.state.storage.delete("syncStateAt");
      } else {
        this.state.storage.put("syncState", this.syncState);
        if (this.syncStateAt != null) this.state.storage.put("syncStateAt", this.syncStateAt);
      }
    }
    saveAway() {
      if (this.away.size === 0) this.state.storage.delete("away");
      else this.state.storage.put("away", [...this.away]);
    }
    scheduleAlarm() {
      const due = [...this.away.values()].map((a) => a.until);
      if (this.hostAwayUntil != null) due.push(this.hostAwayUntil);
      if (due.length > 0) this.state.storage.setAlarm(Math.min(...due));
      else this.state.storage.deleteAlarm();
    }
    isPresent(clientId) {
      return [...this.peers.values()].some((p) => p.clientId === clientId);
    }
    startHostGrace() {
      this.hostAwayUntil = Date.now() + HOST_GRACE_MS;
      this.state.storage.put("hostAwayUntil", this.hostAwayUntil);
      this.scheduleAlarm();
      this.broadcast({ t: "host-away", clientId: this.hostClientId });
    }
    endHostGrace() {
      if (this.hostAwayUntil == null) return;
      this.hostAwayUntil = null;
      this.state.storage.delete("hostAwayUntil");
      this.scheduleAlarm();
    }
    async alarm() {
      const now = Date.now();
      let hostGone = false;
      for (const [clientId, entry] of this.away) {
        if (entry.until > now) continue;
        this.away.delete(clientId);
        this.broadcast({ t: "participant-left", clientId, name: entry.name });
        if (clientId === this.hostClientId) hostGone = true;
      }
      this.saveAway();
      if (this.hostAwayUntil != null && now >= this.hostAwayUntil) {
        this.hostAwayUntil = null;
        this.state.storage.delete("hostAwayUntil");
        hostGone = true;
      }
      if (hostGone && !this.isPresent(this.hostClientId) && !this.away.has(this.hostClientId))
        this.reassignHost();
      this.scheduleAlarm();
    }
    attach(ws, peer) {
      try {
        ws.serializeAttachment(peerAttachment(peer));
      } catch {
      }
    }
    async fetch(_req) {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.state.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    webSocketMessage(ws, data) {
      let msg;
      try {
        const text2 = typeof data === "string" ? data : new TextDecoder().decode(data);
        msg = JSON.parse(text2);
      } catch {
        return;
      }
      this.onMessage(ws, msg);
    }
    webSocketClose(ws, code) {
      if (code === 1001) this.handleLeave(ws);
      else this.onClose(ws);
    }
    webSocketError(ws) {
      this.onClose(ws);
    }
    onMessage(socket, msg) {
      this.lastActivity = Date.now();
      switch (msg.t) {
        case "hello":
          return this.handleHello(socket, msg);
        case "profile":
          return this.handleProfile(socket, msg);
        case "leave":
          return this.handleLeave(socket);
        case "state":
          return this.handleState(socket, msg);
        case "cmd":
          return this.handleCommand(socket, msg);
        case "chat":
          return this.handleChat(socket, msg);
        case "invite":
          return this.handleInvite(socket, msg);
        case "ready":
          return this.handleReady(socket, msg);
        case "host-leaving":
          return this.handleHostLeaving(socket);
        case "claim-host":
          return this.handleClaimHost(socket, msg);
        case "start":
          return this.handleStart(socket);
        case "summon":
          return this.handleSummon(socket, msg);
        case "cursor":
          return this.handleCursor(socket, msg);
        case "draw":
          return this.handleDraw(socket, msg);
        case "presence":
          return this.handlePresence(socket, msg);
        case "status":
          return this.handleStatus(socket, msg);
        case "react":
          return this.handleReact(socket, msg);
        case "ping":
          return this.send(socket, { t: "pong", srvAt: Date.now() });
      }
    }
    handleReady(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      peer.ready = !!msg.ready;
      this.attach(socket, peer);
      this.broadcast({ t: "participant-ready", clientId: peer.clientId, ready: peer.ready });
    }
    handleStatus(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer || !SYNC_PHASES.has(msg.phase)) return;
      const offset = sanitizeOffset(msg.offset);
      if (peer.status === msg.phase && peer.offset === offset) return;
      peer.status = msg.phase;
      peer.offset = offset;
      this.attach(socket, peer);
      this.broadcast({
        t: "participant-status",
        clientId: peer.clientId,
        phase: peer.status,
        ...peer.offset != null && { offset: peer.offset }
      });
    }
    handleReact(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer || !REACTIONS.has(msg.emoji)) return;
      const now = Date.now();
      peer.reactedAt = (peer.reactedAt ?? []).filter((at) => now - at < REACTION_WINDOW_MS);
      if (peer.reactedAt.length >= REACTION_BURST) return;
      peer.reactedAt.push(now);
      this.broadcast(
        { t: "reaction", from: peer.clientId, name: peer.name, emoji: msg.emoji, at: now },
        socket
      );
    }
    handleClaimHost(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      if (this.hostClientId === peer.clientId && !msg.fresh) return;
      this.endHostGrace();
      this.hostClientId = peer.clientId;
      this.saveHost();
      this.broadcast({ t: "host", hostClientId: this.hostClientId });
      if (msg.fresh) {
        this.started = false;
        this.saveStarted();
        this.broadcast({ t: "started", started: false });
        for (const [s, p] of this.peers) {
          p.ready = false;
          this.attach(s, p);
          this.broadcast({ t: "participant-ready", clientId: p.clientId, ready: false });
        }
      }
    }
    handleStart(socket) {
      const peer = this.peers.get(socket);
      if (!peer || this.hostClientId !== peer.clientId) return;
      this.started = true;
      this.saveStarted();
      this.broadcast({ t: "started", started: true });
    }
    handleSummon(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer || !msg.target) return;
      const t = msg.target;
      const okMeta = typeof t.mediaId === "string" && t.mediaId.length > 0 && t.mediaId.length <= 256;
      const okView = typeof t.view === "string" && ["home", "discover", "anime", "queue", "addons"].includes(t.view);
      if (!okMeta && !okView) return;
      this.broadcast(
        {
          t: "summon",
          from: peer.clientId,
          name: peer.name,
          target: t,
          at: Date.now()
        },
        socket
      );
    }
    handleCursor(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      if (typeof msg.x !== "number" || typeof msg.y !== "number") return;
      this.broadcast(
        {
          t: "cursor",
          from: peer.clientId,
          name: peer.name,
          x: msg.x,
          y: msg.y,
          visible: !!msg.visible,
          path: typeof msg.path === "string" ? msg.path : ""
        },
        socket
      );
    }
    handleDraw(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      const phase = msg.phase === "start" || msg.phase === "point" || msg.phase === "end" || msg.phase === "clear" ? msg.phase : null;
      if (!phase) return;
      const strokeId = typeof msg.strokeId === "string" ? msg.strokeId : "";
      if (phase !== "clear" && (strokeId.length === 0 || strokeId.length > 64)) return;
      this.broadcast(
        {
          t: "draw",
          from: peer.clientId,
          name: peer.name,
          strokeId,
          phase,
          x: typeof msg.x === "number" ? msg.x : void 0,
          y: typeof msg.y === "number" ? msg.y : void 0,
          color: typeof msg.color === "string" ? msg.color.slice(0, 32) : void 0,
          path: typeof msg.path === "string" ? msg.path : ""
        },
        socket
      );
    }
    handlePresence(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      this.broadcast(
        {
          t: "presence",
          from: peer.clientId,
          activeAt: Date.now(),
          location: msg && typeof msg.location === "object" ? msg.location : void 0
        },
        socket
      );
    }
    handleHostLeaving(socket) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      if (this.hostClientId !== peer.clientId) return;
      this.broadcast(
        { t: "host-leaving", from: peer.clientId, name: peer.name, at: Date.now() },
        socket
      );
      this.reassignHost(peer.clientId);
    }
    reassignHost(excludeClientId) {
      this.endHostGrace();
      let next = null;
      for (const p of this.peers.values()) {
        if (excludeClientId && p.clientId === excludeClientId) continue;
        if (!next || p.joinedAt < next.joinedAt) next = p;
      }
      this.hostClientId = next ? next.clientId : null;
      this.saveHost();
      this.broadcast({ t: "host", hostClientId: this.hostClientId });
    }
    handleHello(socket, msg) {
      if (!msg.clientId) {
        this.send(socket, { t: "error", code: "missing_client_id", message: "clientId required" });
        try {
          socket.close(1008, "missing_client_id");
        } catch {
        }
        return;
      }
      const name = (msg.name || "Guest").toString().slice(0, 32);
      const avatar2 = sanitizeAvatar(msg.avatar);
      const color = sanitizeColor(msg.color);
      const peer = {
        clientId: msg.clientId,
        name,
        joinedAt: Date.now(),
        ready: false,
        avatar: avatar2,
        color,
        lastStateAt: 0
      };
      for (const [s, p] of this.peers) {
        if (p.clientId === msg.clientId && s !== socket) {
          try {
            s.close(1e3, "replaced");
          } catch {
          }
          this.peers.delete(s);
        }
      }
      this.peers.set(socket, peer);
      this.attach(socket, peer);
      const becameHost = !this.hostClientId;
      if (becameHost) {
        this.hostClientId = peer.clientId;
        this.saveHost();
      }
      const wasAway = this.away.delete(peer.clientId);
      if (wasAway) {
        this.saveAway();
        this.scheduleAlarm();
      }
      const hostReturned = peer.clientId === this.hostClientId && (wasAway || this.hostAwayUntil != null);
      if (hostReturned) this.endHostGrace();
      const statuses = {};
      const offsets = {};
      for (const p of this.peers.values()) {
        if (p.status) statuses[p.clientId] = p.status;
        if (p.offset != null) offsets[p.clientId] = p.offset;
      }
      const participants = Array.from(this.peers.values()).map((p) => ({
        id: p.clientId,
        name: p.name,
        joinedAt: p.joinedAt,
        ready: !!p.ready,
        avatar: p.avatar ?? null,
        color: p.color ?? null
      }));
      for (const [clientId, entry] of this.away)
        participants.push({
          id: clientId,
          name: entry.name,
          joinedAt: entry.joinedAt,
          ready: false,
          avatar: null,
          color: entry.color ?? null,
          away: true
        });
      this.send(socket, {
        t: "joined",
        room: "",
        participants,
        state: this.syncState,
        hostClientId: this.hostClientId,
        started: this.started,
        srvAt: Date.now(),
        ...this.syncStateAt != null && { observedAt: this.syncStateAt },
        statuses,
        offsets,
        hostAway: this.hostAwayUntil != null || this.away.has(this.hostClientId),
        relayVersion: WORKER_VERSION
      });
      this.broadcast(
        {
          t: "participant-joined",
          participant: {
            id: peer.clientId,
            name: peer.name,
            joinedAt: peer.joinedAt,
            ready: false,
            avatar: peer.avatar,
            color: peer.color
          }
        },
        socket
      );
      if (becameHost || hostReturned)
        this.broadcast({ t: "host", hostClientId: this.hostClientId }, socket);
    }
    handleProfile(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      if (typeof msg.name === "string") peer.name = msg.name.slice(0, 32);
      peer.avatar = sanitizeAvatar(msg.avatar);
      peer.color = sanitizeColor(msg.color);
      this.attach(socket, peer);
      this.broadcast({
        t: "participant-profile",
        participant: {
          id: peer.clientId,
          name: peer.name,
          avatar: peer.avatar,
          color: peer.color
        }
      });
    }
    handleLeave(socket) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      this.peers.delete(socket);
      if (this.syncState && this.lastSyncSaveAt < (this.syncStateAt ?? 0)) this.saveSync();
      this.broadcast({ t: "participant-left", clientId: peer.clientId, name: peer.name });
      if (this.hostClientId === peer.clientId) this.reassignHost();
      try {
        socket.close(1e3, "left");
      } catch {
      }
    }
    handleState(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer || !msg.state) return;
      const s = msg.state;
      if (typeof s.positionSeconds !== "number" || !isFinite(s.positionSeconds) || s.positionSeconds < 0)
        return;
      if (typeof s.updatedAt !== "number" || !isFinite(s.updatedAt)) return;
      if (typeof s.playing !== "boolean") return;
      if (s.mediaId != null && typeof s.mediaId !== "string") return;
      if (s.mediaTitle != null && typeof s.mediaTitle !== "string") return;
      if (s.posterUrl != null && typeof s.posterUrl !== "string") return;
      if (s.episode != null && !(typeof s.episode === "object" && typeof s.episode.season === "number" && typeof s.episode.episode === "number"))
        return;
      if (typeof s.updatedBy !== "string" || s.updatedBy !== peer.clientId) return;
      const cleanSource = sanitizeSource(s.source);
      if (cleanSource) s.source = cleanSource;
      else delete s.source;
      if (s.guestPick !== true) delete s.guestPick;
      if (s.waitOnDrop !== true) delete s.waitOnDrop;
      if (s.hostOnly !== true) delete s.hostOnly;
      const cause = sanitizeCause(s.cause);
      if (cause) s.cause = cause;
      else delete s.cause;
      const isHostWrite = this.hostClientId != null && peer.clientId === this.hostClientId;
      if (this.hostClientId != null && !isHostWrite) return;
      const now = Date.now();
      if (!isHostWrite) {
        if (now - peer.lastStateAt < 500) return;
        if (this.syncState && s.updatedAt < this.syncState.updatedAt - 2e3) return;
      }
      peer.lastStateAt = now;
      const stamped = { ...s, hostClientId: this.hostClientId };
      const prev = this.syncState;
      const changed = !prev || prev.mediaId !== stamped.mediaId || prev.playing !== stamped.playing || prev.buffering !== stamped.buffering || prev.waitOnDrop !== stamped.waitOnDrop || prev.episode?.season !== stamped.episode?.season || prev.episode?.episode !== stamped.episode?.episode || // A seek while paused changes nothing else and no heartbeat moves it on.
      !stamped.playing && prev.positionSeconds !== stamped.positionSeconds;
      this.syncState = stamped;
      this.syncStateAt = now;
      if (changed || now - this.lastSyncSaveAt >= SYNC_SAVE_MS) this.saveSync();
      this.broadcast({ t: "state", state: stamped, srvAt: now }, socket);
    }
    handleCommand(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer || !msg.command || typeof msg.command.action !== "string") return;
      const c = msg.command;
      if (c.action !== "play" && c.action !== "pause" && c.action !== "seek") return;
      if (c.action === "seek" && (typeof c.positionSeconds !== "number" || !isFinite(c.positionSeconds) || c.positionSeconds < 0))
        return;
      if (c.seq != null && (typeof c.seq !== "number" || !isFinite(c.seq))) delete c.seq;
      if (c.at != null && (typeof c.at !== "number" || !isFinite(c.at))) delete c.at;
      if (!this.hostClientId || peer.clientId === this.hostClientId) return;
      for (const [s, p] of this.peers) {
        if (p.clientId === this.hostClientId) {
          this.send(s, { t: "cmd", from: peer.clientId, command: c });
          return;
        }
      }
    }
    handleChat(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      const text2 = (msg.text || "").toString().trim().slice(0, 500);
      if (!text2) return;
      this.broadcast({ t: "chat", from: peer.clientId, name: peer.name, text: text2, at: Date.now() });
    }
    handleInvite(socket, msg) {
      const peer = this.peers.get(socket);
      if (!peer || !msg.invite || !msg.invite.mediaId) return;
      const inv = msg.invite;
      if (typeof inv.mediaId !== "string" || inv.mediaId.length > 256) return;
      if ((inv.posterUrl?.length ?? 0) > 2e3) return;
      if ((inv.backgroundUrl?.length ?? 0) > 2e3) return;
      if ((inv.logoUrl?.length ?? 0) > 2e3) return;
      if ((inv.mediaTitle?.length ?? 0) > 300) return;
      const cleanSource = sanitizeSource(inv.source);
      if (cleanSource) inv.source = cleanSource;
      else delete inv.source;
      if (inv.guestPick !== true) delete inv.guestPick;
      if (!Number.isInteger(inv.proto) || inv.proto < 0 || inv.proto > 99) delete inv.proto;
      this.broadcast(
        { t: "invite", from: peer.clientId, name: peer.name, invite: inv, at: Date.now() },
        socket
      );
    }
    onClose(socket) {
      const peer = this.peers.get(socket);
      if (!peer) return;
      this.peers.delete(socket);
      if (this.syncState && this.lastSyncSaveAt < (this.syncStateAt ?? 0)) this.saveSync();
      if (this.peers.size === 0 && this.away.size > 0) {
        const hostWasAway = this.away.has(this.hostClientId);
        this.away.clear();
        this.saveAway();
        this.scheduleAlarm();
        if (hostWasAway) this.reassignHost();
      }
      if (this.peers.size > 0 && this.syncState?.waitOnDrop === true) {
        const until = Date.now() + AWAY_GRACE_MS;
        this.away.set(peer.clientId, { ...peerAttachment(peer), until });
        this.saveAway();
        this.scheduleAlarm();
        this.broadcast({ t: "participant-away", clientId: peer.clientId });
        return;
      }
      this.broadcast({ t: "participant-left", clientId: peer.clientId, name: peer.name });
      if (this.hostClientId === peer.clientId) {
        if (this.peers.size > 0) this.startHostGrace();
        else this.reassignHost();
      }
      if (this.peers.size === 0 && Date.now() - this.lastActivity > ROOM_IDLE_MS) {
        this.syncState = null;
        this.hostClientId = null;
        this.saveSync();
        this.saveHost();
      }
    }
    send(socket, msg) {
      try {
        socket.send(JSON.stringify(msg));
      } catch {
      }
    }
    broadcast(msg, except) {
      const payload = JSON.stringify(msg);
      for (const [s] of this.peers) {
        if (s === except) continue;
        try {
          s.send(payload);
        } catch (e) {
          console.error("[relay] broadcast send failed", e);
        }
      }
    }
  };

  // ../../../../app/src/lib/together/simple/scrub.ts
  var PICTURE_KEYS = /* @__PURE__ */ new Set([
    "poster",
    "posterUrl",
    "background",
    "backgroundUrl",
    "logo",
    "logoUrl"
  ]);
  var TITLE_KEYS = /* @__PURE__ */ new Set(["mediaTitle", "title", "name"]);
  var ID_KEYS = /* @__PURE__ */ new Set(["id", "mediaId"]);
  var PUBLIC_PICTURES = /(^|\.)(tmdb\.org|metahub\.space|thetvdb\.com|anilist\.co|kitsu\.(app|io)|anili\.st|myanimelist\.net|media-amazon\.com|fanart\.tv|tvmaze\.com|ytimg\.com|strem\.io)$/;
  var AVATAR_CHARS = 3e4;
  function publicPicture(value) {
    if (typeof value !== "string" || value.length > 500) return null;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
      if (!PUBLIC_PICTURES.test(url.hostname)) return null;
      return `https://${url.hostname}${url.pathname}`;
    } catch {
      return null;
    }
  }
  var isPrivatePlace = (text2) => /^([a-z-]+:)?(local|url|file):|:\/\//i.test(text2);
  var isPrivateText = (text2) => isPrivatePlace(text2) || /[\\/]/.test(text2);
  function publicId(id) {
    return isPrivateText(id) ? `private:${nickname(id)}` : id;
  }
  function publicTitle(title) {
    return /:\/\//.test(title) ? "" : title;
  }
  function avatar(value) {
    if (typeof value !== "string") return null;
    if (/^data:image\/(png|webp|jpeg|gif);base64,/i.test(value))
      return value.length <= AVATAR_CHARS ? value : null;
    return publicPicture(value);
  }
  function scrub(value) {
    return clean3(value, 0);
  }
  function clean3(value, depth) {
    if (depth > 8) return void 0;
    if (Array.isArray(value)) return value.slice(0, 200).map((v) => clean3(v, depth + 1));
    if (!value || typeof value !== "object") return value;
    const out = {};
    const from = value;
    for (const [key, v] of Object.entries(from)) {
      if (PICTURE_KEYS.has(key)) {
        const id = typeof from.mediaId === "string" ? from.mediaId : from.id;
        const picture = publicPicture(v) ?? standIn(key, v, id);
        if (picture) out[key] = picture;
        else if (v === null) out[key] = null;
      } else if (key === "avatar") out[key] = avatar(v);
      else if (ID_KEYS.has(key) && typeof v === "string") out[key] = publicId(v);
      else if (key === "path" && typeof v === "string")
        out[key] = isPrivatePlace(v) ? publicId(v) : v;
      else if (key === "addonId") {
        if (typeof v === "string" && !isPrivateText(v)) out[key] = v;
      } else if (TITLE_KEYS.has(key) && typeof v === "string") out[key] = publicTitle(v);
      else out[key] = clean3(v, depth + 1);
    }
    return out;
  }
  function standIn(key, value, id) {
    if (typeof value !== "string" || typeof id !== "string") return null;
    const imdb = /^tt\d{5,12}/.exec(id)?.[0];
    if (!imdb) return null;
    if (key.startsWith("poster")) return `https://images.metahub.space/poster/medium/${imdb}/img`;
    if (key.startsWith("background"))
      return `https://images.metahub.space/background/medium/${imdb}/img`;
    return null;
  }

  // ../../../../app/src/lib/together/simple/hub.ts
  var CLOCK_FIELDS = ["srvAt", "observedAt", "at", "activeAt"];
  var PEER_SILENCE_MS = 24e3;
  var PeerSocket = class {
    heard = Date.now();
    attachment = null;
    peer;
    hub;
    constructor(peer, hub) {
      this.peer = peer;
      this.hub = hub;
    }
    send(payload) {
      this.hub.out(this.peer, payload);
    }
    close() {
      this.hub.forget(this.peer);
    }
    serializeAttachment(value) {
      this.attachment = value;
    }
    deserializeAttachment() {
      return this.attachment;
    }
  };
  var RoomHub = class {
    room;
    store = /* @__PURE__ */ new Map();
    sockets = /* @__PURE__ */ new Map();
    alarm = null;
    waiting = [];
    closed = false;
    self;
    deliver;
    onForget;
    /** How far room time is ahead of this computer's clock. */
    ahead;
    start;
    constructor(self, deliver, onForget, ahead = 0, backup = null) {
      this.self = self;
      this.deliver = deliver;
      this.onForget = onForget;
      this.ahead = ahead;
      this.start = backup;
      if (backup) {
        this.store.set("syncState", backup.y ?? null);
        this.store.set("hostClientId", backup.h);
        this.store.set("started", backup.s);
        if (backup.a != null) this.store.set("syncStateAt", backup.a - ahead);
        if (backup.w?.length)
          this.store.set(
            "away",
            backup.w.map(([id, e]) => [id, { ...e, until: e.until - ahead }])
          );
        for (const [peer, attachment] of backup.p) {
          const socket = new PeerSocket(peer, this);
          socket.attachment = {
            ...attachment,
            joinedAt: attachment.joinedAt - ahead
          };
          this.sockets.set(peer, socket);
        }
      }
      let ready = Promise.resolve();
      this.room = new Room({
        getWebSockets: () => [...this.sockets.values()],
        acceptWebSocket: () => {
        },
        blockConcurrencyWhile: (fn) => {
          ready = fn();
        },
        storage: {
          get: async (keys) => new Map(keys.filter((k) => this.store.has(k)).map((k) => [k, this.store.get(k)])),
          put: (key, value) => void this.store.set(key, value),
          delete: (key) => void this.store.delete(key),
          setAlarm: (at) => this.setAlarm(at),
          deleteAlarm: () => this.setAlarm(null)
        }
      });
      for (const [socket, peer] of this.room.peers) peer.avatar = backup?.v?.[socket.peer] ?? null;
      void ready.then(() => {
        const queue = this.waiting ?? [];
        this.waiting = null;
        for (const run of queue) run();
        if (backup?.w?.length && !this.closed) this.room.scheduleAlarm();
      });
    }
    get peers() {
      return [...this.sockets.keys()];
    }
    /** The room starts a moment after it is made; what comes before that waits its turn. */
    run(work) {
      if (this.closed) return;
      if (this.waiting) this.waiting.push(work);
      else work();
    }
    receive(peer, message) {
      this.run(() => {
        if (!message || typeof message !== "object") return;
        let socket = this.sockets.get(peer);
        if (!socket) {
          if (message.t !== "hello") return;
          socket = new PeerSocket(peer, this);
          this.sockets.set(peer, socket);
        }
        socket.heard = Date.now();
        this.room.onMessage(socket, message);
      });
    }
    heard(peer) {
      const socket = this.sockets.get(peer);
      if (socket) socket.heard = Date.now();
    }
    /** The connection broke: the room waits for this person a little before it moves on. */
    dropped(peer) {
      this.run(() => {
        const socket = this.sockets.get(peer);
        if (!socket) return;
        this.sockets.delete(peer);
        this.room.webSocketClose(socket, 1006);
      });
    }
    dropSilent() {
      const old = Date.now() - PEER_SILENCE_MS;
      for (const [peer, socket] of this.sockets)
        if (peer !== this.self && socket.heard < old) this.dropped(peer);
    }
    /** After this computer slept, nobody can be blamed for not having been heard. */
    forgiveAll() {
      for (const socket of this.sockets.values()) socket.heard = Date.now();
    }
    out(peer, payload) {
      const message = JSON.parse(payload);
      for (const field of CLOCK_FIELDS)
        if (typeof message[field] === "number") message[field] = message[field] + this.ahead;
      this.deliver(peer, message);
    }
    forget(peer) {
      if (this.sockets.delete(peer)) this.onForget(peer);
    }
    backup(withPictures = false) {
      const live = this.room;
      const people = [...this.sockets.values()].filter((s) => s.attachment).sort((a, b) => a.attachment.joinedAt - b.attachment.joinedAt);
      const pictures = {};
      if (withPictures)
        for (const s of people) {
          const avatar2 = this.room.peers.get(s)?.avatar;
          if (avatar2) pictures[s.peer] = avatar2;
        }
      const early = this.waiting && this.start;
      return {
        y: scrub(early ? early.y : live.syncState) ?? null,
        h: early ? early.h : live.hostClientId,
        s: early ? early.s : live.started,
        a: early ? early.a : live.syncStateAt == null ? null : live.syncStateAt + this.ahead,
        p: people.map((s) => [
          s.peer,
          { ...s.attachment, joinedAt: s.attachment.joinedAt + this.ahead }
        ]),
        w: early ? early.w ?? [] : [...live.away].map(([id, e]) => [id, { ...e, until: e.until + this.ahead }]),
        ...withPictures && { v: pictures }
      };
    }
    close() {
      this.closed = true;
      this.setAlarm(null);
    }
    setAlarm(at) {
      if (this.alarm) clearTimeout(this.alarm);
      this.alarm = null;
      if (at == null || this.closed) return;
      this.alarm = setTimeout(
        () => {
          this.alarm = null;
          void this.room.alarm();
        },
        Math.max(0, at - Date.now())
      );
    }
  };

  // ../../../../app/src/lib/together/simple/room-socket.ts
  var CLOSE_NO_ROOM = 4404;
  var CLOSE_OFFLINE = 4503;
  var CLOSE_MOVED = 4001;
  var BEACON_MS = 3e3;
  var KNOCK_MS = 1200;
  var OFFLINE_MS = 12e3;
  var LOOK_MS = 8e3;
  var LOOK_BACK_MS = 4e3;
  var ASK_MS = 5e3;
  var LOST_MS = 1e4;
  var TURN_MS = 3500;
  var TICK_MS = 1e3;
  var GUEST_SIGN_MS = 7e3;
  var LAZY_MS = 160;
  var PROMPT_MS = 12;
  var GAP_MS2 = 70;
  var kept = /* @__PURE__ */ new Map();
  var lazy = (message) => message.t === "cursor" || message.t === "draw" && message.phase === "point";
  var SimpleRoomSocket = class {
    readyState = 0;
    onopen = null;
    onmessage = null;
    onclose = null;
    onerror = null;
    bus = null;
    hub = null;
    hubId = null;
    epoch = 0;
    backup = null;
    heardHub = 0;
    saidAt = 0;
    helloAt = 0;
    hello = null;
    looking = true;
    lookUntil = 0;
    offlineSince = Date.now();
    lastTick = Date.now();
    lastKnock = 0;
    lastBeacon = 0;
    timer = null;
    leaving = false;
    /** Connections that left on purpose while someone else ran the room, who may have missed it. */
    left = /* @__PURE__ */ new Set();
    /** What this Harbor's own client said to the room it runs. */
    own = [];
    pendingUp = [];
    pendingDown = [];
    flushTimer = null;
    flushAt = 0;
    lastFlush = 0;
    /** How far room time is ahead of this clock, measured from the room's own pings. */
    ahead = null;
    pingAt = 0;
    bestTrip = Infinity;
    /** Who this Harbor's own client was told is in the room, by name, and who it was told is host. */
    shown = null;
    shownHost = null;
    /** Someone else runs the room, and their list has not been compared with that yet. */
    moved = false;
    code;
    mode;
    clientId;
    constructor(code, mode, clientId, options = {}) {
      this.code = code;
      this.mode = mode;
      this.clientId = clientId;
      if (mode !== "back") kept.delete(code);
      roomKeys(code).then((keys) => {
        if (this.readyState !== 0) return;
        this.offlineSince = this.lastTick = Date.now();
        this.bus = new RoomBus(
          keys,
          options,
          (lane, from, body) => {
            if (lane === "u") this.fromGuest(from, body);
            else this.fromHub(from, body);
          },
          (up) => this.online(up)
        );
        this.bus.listen("u");
        this.timer = setInterval(() => this.tick(), TICK_MS);
      }).catch(() => this.end(CLOSE_OFFLINE));
    }
    send(data) {
      if (this.readyState !== 1 || !this.bus) return;
      const message = scrub(JSON.parse(data));
      if (message.t === "hello") {
        this.helloAt = Date.now();
        this.hello = message;
      }
      if (message.t === "ping") this.pingAt = Date.now();
      if (message.t === "leave") this.leaving = true;
      if (this.hub) {
        this.own.push(message);
        if (this.leaving) this.drainOwn();
        else if (this.own.length === 1) queueMicrotask(() => this.drainOwn());
        return;
      }
      if (message.t === "cursor") this.pendingUp = this.pendingUp.filter((m) => m.t !== "cursor");
      this.pendingUp.push(message);
      this.schedule(lazy(message) ? LAZY_MS : PROMPT_MS);
    }
    drainOwn() {
      const messages = this.own;
      this.own = [];
      if (this.bus) for (const message of messages) this.hub?.receive(this.bus.id, message);
    }
    /** Closing on purpose. Whoever is left carries the room on. */
    close() {
      if (this.readyState >= 2) return;
      const bus = this.bus;
      if (bus && this.hub) {
        this.drainOwn();
        if (!this.leaving) this.hub.dropped(bus.id);
        this.flush();
        const backup = this.hub.backup(true);
        const next = backup.p[0];
        if (next) bus.send("d", { k: "hand", e: this.epoch + 1, to: next[0], s: backup });
      } else this.flush();
      this.end(1e3);
    }
    online(up) {
      const now = Date.now();
      if (!up) {
        this.offlineSince = now;
        return;
      }
      this.heardHub = now;
      if (this.hub) this.beacon();
      else if (this.mode === "start" && this.looking) this.runRoom(1, null);
      else {
        const turn = this.looking && this.mode === "back" ? this.turn() * TURN_MS : 0;
        this.lookUntil = now + (this.mode === "back" ? LOOK_BACK_MS : LOOK_MS) + turn;
        this.knock();
      }
    }
    tick() {
      const bus = this.bus;
      if (!bus || this.readyState >= 2) return;
      const now = Date.now();
      const slept = now - this.lastTick > 6 * TICK_MS;
      this.lastTick = now;
      if (!bus.up) {
        if (now - this.offlineSince > OFFLINE_MS) this.end(CLOSE_OFFLINE);
        return;
      }
      if (this.hub) {
        if (slept) this.hub.forgiveAll();
        else this.hub.dropSilent();
        if (now - this.lastBeacon >= BEACON_MS) this.beacon();
        return;
      }
      if (slept) {
        this.heardHub = now;
        if (this.looking) this.lookUntil = Math.max(this.lookUntil, now + LOOK_BACK_MS);
        this.knock();
        return;
      }
      if (this.looking) {
        if (now < this.lookUntil) {
          if (now - this.lastKnock >= KNOCK_MS) this.knock();
        } else if (this.mode === "join") this.end(CLOSE_NO_ROOM);
        else {
          const last = kept.get(this.code);
          if (last) this.ahead = last.ahead;
          this.runRoom((last?.epoch ?? 0) + 1, last?.backup ?? null);
        }
        return;
      }
      const quiet = now - this.heardHub;
      if (quiet > LOST_MS + this.turn() * TURN_MS) this.runRoom(this.epoch + 1, this.backup);
      else if (quiet > ASK_MS) this.knock();
      else this.sign();
    }
    /** Whose turn it is to carry the room on: the one who has been here longest goes first. */
    turn() {
      const backup = this.backup ?? kept.get(this.code)?.backup;
      const order = (backup?.p ?? []).filter(([peer]) => peer !== this.hubId);
      const me = order.findIndex(([, a]) => a.clientId === this.clientId);
      return me < 0 ? order.length : me;
    }
    knock() {
      this.lastKnock = this.saidAt = Date.now();
      this.bus?.send("u", { k: "knock" });
    }
    sign() {
      if (Date.now() - this.saidAt < GUEST_SIGN_MS) return;
      this.saidAt = Date.now();
      this.bus?.send("u", { k: "here" });
    }
    beacon() {
      if (!this.hub) return;
      this.lastBeacon = Date.now();
      this.bus?.send("d", {
        k: "hub",
        e: this.epoch,
        s: this.hub.backup()
      });
    }
    // ── Running the room ───────────────────────────────────────────────────────────────────────────
    runRoom(epoch, backup) {
      const bus = this.bus;
      if (!bus || this.hub) return;
      const before = this.hubId;
      this.epoch = epoch;
      this.hubId = bus.id;
      this.looking = false;
      const seed = backup && {
        ...backup,
        p: backup.p.filter(([peer, a]) => peer === bus.id || a.clientId !== this.clientId)
      };
      this.hub = new RoomHub(
        bus.id,
        (peer, message) => this.deliver(peer, message),
        (peer) => {
          if (peer === bus.id && !this.leaving) this.end(CLOSE_MOVED);
        },
        this.ahead ?? 0,
        seed
      );
      if (this.hello && !seed?.p.some(([peer]) => peer === bus.id))
        this.hub.receive(bus.id, this.hello);
      const waiting = this.pendingUp;
      this.pendingUp = [];
      for (const message of waiting) this.hub.receive(bus.id, message);
      for (const peer of this.left) this.hub.receive(peer, { t: "leave" });
      this.left.clear();
      if (before && before !== bus.id) this.hub.dropped(before);
      this.beacon();
      this.open();
    }
    fromGuest(from, body) {
      const hub = this.hub;
      if (!body || typeof body !== "object") return;
      if (!hub) {
        if (body.k === "up" && Array.isArray(body.m) && body.m.some((m) => m?.t === "leave"))
          this.left.add(from);
        return;
      }
      hub.heard(from);
      if (body.k === "knock") this.beacon();
      else if (body.k === "up" && Array.isArray(body.m))
        for (const message of body.m.slice(0, 200)) {
          hub.receive(from, scrub(message));
          if (message?.t === "hello" || message?.t === "leave") this.lastBeacon = 0;
        }
      if (Date.now() - this.lastBeacon >= BEACON_MS) this.beacon();
    }
    deliver(peer, message) {
      if (peer === this.bus?.id) {
        queueMicrotask(() => this.receive(message));
        return;
      }
      const raw = JSON.stringify(message);
      const last = this.pendingDown.at(-1);
      if (last?.raw === raw && !last.to.has(peer)) last.to.add(peer);
      else {
        if (message.t === "cursor")
          this.pendingDown = this.pendingDown.filter(
            (p) => p.message.t !== "cursor" || p.message.from !== message.from
          );
        this.pendingDown.push({ raw, to: /* @__PURE__ */ new Set([peer]), message });
      }
      this.schedule(lazy(message) ? LAZY_MS : PROMPT_MS);
    }
    // ── Being a guest ──────────────────────────────────────────────────────────────────────────────
    fromHub(from, body) {
      if (!body || typeof body !== "object" || typeof body.e !== "number") return;
      if (this.hub) {
        if (body.k === "hand") return;
        const bus = this.bus;
        if (body.e > this.epoch || body.e === this.epoch && from < bus.id) this.end(CLOSE_MOVED);
        else if (body.k === "hub") this.beacon();
        return;
      }
      if (body.e < this.epoch) return;
      if (from !== this.hubId) {
        const tie = body.e === this.epoch && this.hubId !== null && this.hubId < from;
        if (tie && Date.now() - this.heardHub < LOST_MS) return;
        if (body.k !== "hub") return;
        this.moved ||= this.hubId !== null;
        this.hubId = from;
      }
      this.epoch = body.e;
      this.heardHub = Date.now();
      if (body.k === "down") {
        const me = this.bus.id;
        if (this.readyState === 1 && Array.isArray(body.m)) {
          for (const [to, message] of body.m)
            if (to === null ? this.helloAt > 0 : to.includes(me)) this.receive(scrub(message));
        }
        this.sign();
        return;
      }
      if (!body.s || !Array.isArray(body.s.p)) return;
      this.backup = body.s;
      if ((this.moved || body.k === "hand") && body.s.h) {
        this.moved = body.k === "hand";
        this.settle(body.s);
      }
      if (body.k === "hand") {
        this.hubId = body.to;
        if (body.to === this.bus.id) this.runRoom(body.e, body.s);
        return;
      }
      if (this.looking) {
        this.looking = false;
        this.open();
        return;
      }
      const known = body.s.p.some(([peer]) => peer === this.bus.id);
      if (!known && this.helloAt > 0 && Date.now() - this.helloAt > ASK_MS) this.end(CLOSE_MOVED);
      else this.sign();
    }
    /**
     * Someone else runs the room now. Their first word can overtake the last words of the one before,
     * and those count for nothing after it: who left and who is host is then never heard, and the one
     * who left stays on the list. So compare the new one's list with what was heard, and say the rest.
     */
    settle(room) {
      if (!this.shown) return;
      const here = /* @__PURE__ */ new Map();
      for (const [, one] of room.p) here.set(one.clientId, one);
      for (const [id, one] of room.w ?? []) here.set(id, one);
      for (const [clientId, name] of [...this.shown])
        if (clientId !== this.clientId && !here.has(clientId))
          this.receive({ t: "participant-left", clientId, name });
      for (const [id, { name, joinedAt, ready, color }] of here)
        if (!this.shown.has(id)) {
          const participant = { id, name, joinedAt, ready: !!ready, avatar: null, color };
          this.receive(scrub({ t: "participant-joined", participant }));
        }
      if (room.h !== this.shownHost) this.receive({ t: "host", hostClientId: room.h });
    }
    /** Remembers what the client is told about who is here. */
    note(message) {
      if (message.t === "joined" && Array.isArray(message.participants))
        this.shown = new Map(message.participants.map((p) => [p.id, p.name]));
      const one = message.participant;
      if (message.t === "participant-joined" && one) this.shown?.set(one.id, one.name);
      if (message.t === "participant-left") this.shown?.delete(message.clientId);
      if (message.t === "joined" || message.t === "host")
        this.shownHost = message.hostClientId ?? null;
    }
    receive(message) {
      if (this.readyState !== 1) return;
      if (message.t === "participant-left" && this.shown?.has(message.clientId) === false)
        return;
      this.note(message);
      if (message.t === "pong" && typeof message.srvAt === "number" && this.pingAt > 0) {
        const now = Date.now();
        const trip = now - this.pingAt;
        if (trip <= this.bestTrip * 1.2) {
          this.bestTrip = Math.min(trip, this.bestTrip);
          this.ahead = Math.round(message.srvAt - (this.pingAt + trip / 2));
        }
        this.pingAt = 0;
      }
      this.onmessage?.({ data: JSON.stringify(message) });
    }
    // ── Sending in batches ─────────────────────────────────────────────────────────────────────────
    schedule(wait) {
      if (wait === PROMPT_MS && typeof document !== "undefined" && document.hidden) {
        queueMicrotask(() => this.flush());
        return;
      }
      const at = Math.max(Date.now() + wait, this.lastFlush + GAP_MS2);
      if (this.flushTimer) {
        if (at >= this.flushAt) return;
        clearTimeout(this.flushTimer);
      }
      this.flushAt = at;
      this.flushTimer = setTimeout(() => this.flush(), at - Date.now());
    }
    flush() {
      if (this.pendingUp.length === 0 && this.pendingDown.length === 0) return;
      if (this.flushTimer) clearTimeout(this.flushTimer);
      this.flushTimer = null;
      this.lastFlush = Date.now();
      const bus = this.bus;
      if (!bus) return;
      if (this.hub) {
        const everyone = this.hub.peers.length - (this.hub.peers.includes(bus.id) ? 1 : 0);
        const batch = this.pendingDown;
        this.pendingDown = [];
        if (batch.length === 0) return;
        const entries = batch.map(({ to, message }) => [
          to.size === everyone ? null : [...to],
          message
        ]);
        bus.send("d", { k: "down", e: this.epoch, m: entries });
      } else if (this.pendingUp.length > 0) {
        const batch = this.pendingUp;
        this.pendingUp = [];
        this.saidAt = Date.now();
        bus.send("u", { k: "up", m: batch });
      }
    }
    open() {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.({});
    }
    end(code) {
      if (this.readyState >= 2) return;
      this.readyState = 3;
      const backup = this.hub?.backup() ?? this.backup;
      if (!this.leaving && code !== CLOSE_NO_ROOM && backup)
        kept.set(this.code, {
          epoch: this.epoch,
          backup,
          ahead: this.ahead ?? 0
        });
      if (this.timer) clearInterval(this.timer);
      if (this.flushTimer) clearTimeout(this.flushTimer);
      this.hub?.close();
      this.bus?.close();
      this.onclose?.({ code });
    }
  };

  // entry.ts
  var rooms = /* @__PURE__ */ new Map();
  globalThis.PierRoom = {
    isSimpleCode,
    open(id, code, mode, clientId, servers) {
      const room = new SimpleRoomSocket(code, mode, clientId, servers ? { servers } : {});
      rooms.set(id, room);
      room.onopen = () => native.roomOpened(id);
      room.onmessage = (event) => native.roomText(id, event.data);
      room.onclose = (event) => {
        rooms.delete(id);
        native.roomClosed(id, event.code);
      };
    },
    send: (id, text2) => rooms.get(id)?.send(text2),
    close(id) {
      const room = rooms.get(id);
      if (!room) return;
      rooms.delete(id);
      room.onopen = room.onmessage = room.onclose = null;
      room.close();
    }
  };
})();
