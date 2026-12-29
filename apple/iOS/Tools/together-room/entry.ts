// Simple Watch Together rooms (a code and nothing else) for the iPhone, iPad and Apple TV apps.
// The room itself is the computer app's own code, so every Pier runs a room by the same rules.
// SimpleRoomSocket.swift runs this file in JavaScriptCore and gives it `native`.
import "./shims";
import { isSimpleCode } from "../../../../app/src/lib/together/simple/code";
import { type RoomMode, SimpleRoomSocket } from "../../../../app/src/lib/together/simple/room-socket";

const rooms = new Map<number, SimpleRoomSocket>();

(globalThis as any).PierRoom = {
  isSimpleCode,
  open(id: number, code: string, mode: RoomMode, clientId: string, servers: string[] | null) {
    const room = new SimpleRoomSocket(code, mode, clientId, servers ? { servers } : {});
    rooms.set(id, room);
    room.onopen = () => native.roomOpened(id);
    room.onmessage = (event) => native.roomText(id, event.data as string);
    room.onclose = (event) => {
      rooms.delete(id);
      native.roomClosed(id, event.code);
    };
  },
  send: (id: number, text: string) => rooms.get(id)?.send(text),
  close(id: number) {
    const room = rooms.get(id);
    if (!room) return;
    rooms.delete(id);
    room.onopen = room.onmessage = room.onclose = null;
    room.close();
  },
};
