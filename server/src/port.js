import { createHash } from "node:crypto";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Why the server can't use this port, in plain words, or null when it can. */
export async function portProblem(port, host) {
  const probe = createServer().listen(port, host);
  try {
    await once(probe, "listening");
  } catch (error) {
    if (error.code === "EADDRINUSE")
      return `Port ${port} is already used, so Pier Server may be running already. Stop that one first, or choose another port with HARBOR_PORT.`;
    if (error.code === "EACCES") return `Port ${port} is not allowed here. Choose one above 1023 with HARBOR_PORT.`;
    return `Port ${port} can't be used: ${error.code ?? error.message}`;
  }
  probe.close();
  await once(probe, "close");
  return null;
}

/**
 * Two servers on one data folder would overwrite each other's files. A socket named after the folder
 * says that one is running. It ends with the process, also after a crash, so it can't go stale.
 * Gives back why this one can't start, or null. Then the folder is taken until this process ends.
 */
export async function folderProblem(data) {
  const name = `pier-server-${createHash("sha256").update(data).digest("hex").slice(0, 16)}`;
  const path = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
  for (const last of [false, true]) {
    const mark = createServer((line) => line.destroy());
    mark.listen(path);
    try {
      await once(mark, "listening");
      mark.unref();
      return null;
    } catch (error) {
      // No place for the mark is no reason not to start.
      if (error.code !== "EADDRINUSE") return null;
    }
    const line = connect(path);
    const code = await once(line, "connect").then(() => "", (error) => error.code);
    line.destroy();
    if (!code) return `Pier Server is running already with the data in ${data}. Stop that one first, or choose another folder with HARBOR_DATA.`;
    if (code !== "ECONNREFUSED" || last) return null;
    await rm(path, { force: true }).catch(() => {});
  }
  return null;
}
