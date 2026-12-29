"""A Chromecast that isn't there: the messages of one, on this Mac only. `tv.py <certificate> <key>` prints its port.
A line on its input is what happens to it: `drop` breaks the connections and refuses new ones, `back` takes them again,
`deaf` takes the next film and breaks the connections before it says so, `refuse` says no to the next films, `stopped` ends the film with its own remote, `other` puts on another film."""
import json, socket, ssl, struct, sys, threading, time

film = {"on": False, "url": "", "from": 0.0, "at": 0.0}
is_away = is_deaf = refuses = False
links, loads = [], 0

def field(n, text):
    b = text.encode(); out = bytes([n << 3 | 2]); size = len(b)
    while size > 127: out += bytes([size & 127 | 128]); size >>= 7
    return out + bytes([size]) + b

def parse(body):
    i, out = 0, {}
    def number():
        nonlocal i
        shift = value = 0
        while True:
            b = body[i]; i += 1; value |= (b & 127) << shift; shift += 7
            if b < 128: return value
    while i < len(body):
        key = number()
        if key & 7 == 0: number()
        else: size = number(); out[key >> 3] = body[i:i + size].decode(); i += size
    return out

def apps():
    return [{"appId": "CC1AD845", "sessionId": "s1", "transportId": "t1"}] if film["on"] else []

def media():
    if not film["url"]: return []
    return [{"mediaSessionId": 1, "playerState": "PLAYING", "currentTime": film["from"] + time.time() - film["at"],
             "media": {"contentId": film["url"], "duration": 6000}}]

def drop():
    global is_away
    is_away = True
    for link in links:
        try: link.shutdown(socket.SHUT_RDWR)
        except OSError: pass
    links.clear()

def serve(link):
    global loads
    def send(space, source, payload):
        body = b"\x08\x00" + field(2, source) + field(3, "sender-0") + field(4, space) + b"\x28\x00" + field(6, json.dumps(payload))
        link.sendall(struct.pack(">I", len(body)) + body)
    def read(n):
        data = b""
        while len(data) < n:
            more = link.recv(n - len(data))
            if not more: raise OSError
            data += more
        return data
    try:
        while True:
            m = parse(read(struct.unpack(">I", read(4))[0]))
            ask = json.loads(m[6]); kind = ask["type"]; space = m[4]; number = ask.get("requestId", 0)
            if kind == "PING": send(space, m[3], {"type": "PONG"})
            if space.endswith("receiver"):
                if kind == "LAUNCH": film["on"] = True
                if kind == "STOP": film.update(on=False, url=""); print("stop", flush=True)
                send(space, "receiver-0", {"type": "RECEIVER_STATUS", "requestId": number, "status": {"applications": apps()}})
            if space.endswith("cast.media"):
                if kind == "LOAD":
                    loads += 1; print("load", loads, flush=True)
                    if refuses: send(space, "t1", {"type": "LOAD_FAILED", "requestId": number}); continue
                    film.update({"url": ask["media"]["contentId"], "from": ask.get("currentTime", 0), "at": time.time()})
                    if is_deaf: drop(); return
                send(space, "t1", {"type": "MEDIA_STATUS", "requestId": number, "status": media()})
    except (OSError, ValueError): pass

def listen(server, safe):
    while True:
        raw, _ = server.accept()
        if is_away: raw.close(); continue
        try: link = safe.wrap_socket(raw, server_side=True)
        except OSError: continue
        links.append(link)
        threading.Thread(target=serve, args=(link,), daemon=True).start()

safe = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); safe.load_cert_chain(sys.argv[1], sys.argv[2])
server = socket.create_server(("127.0.0.1", 0))
threading.Thread(target=listen, args=(server, safe), daemon=True).start()
print("port", server.getsockname()[1], flush=True)
for line in sys.stdin:
    word = line.strip()
    if word == "drop": drop()
    if word == "deaf": is_deaf = True
    if word == "refuse": refuses = True
    if word == "back": is_away = False
    if word == "stopped": film.update(on=False, url="")
    if word == "other": film["url"] = "http://film.invalid/other.mp4"
