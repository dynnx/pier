// Pier in a browser (`vite build --mode web`): debrid only, and manga files kept in the browser.
const web: Record<string, string> = {
  "Kept in this browser": "保存在此浏览器中",
  "Manga files": "漫画文件",
  "In a browser, Pier plays through debrid only. Real-Debrid and TorBox work through your Torrentio add-on. Keys stay in this browser.":
    "在浏览器中，Pier 只通过 debrid 播放。Real-Debrid 和 TorBox 通过你的 Torrentio 插件使用。密钥只保存在此浏览器中。",
  "Pier in a browser plays through debrid only, because a browser can't play torrents. Link a debrid service in Settings.":
    "浏览器版 Pier 只通过 debrid 播放，因为浏览器无法播放种子。请在设置中关联一个 debrid 服务。",
  "The marked part holds your sign-ins, passwords or keys. Keep the file to yourself.":
    "带标记的部分包含你的登录信息、密码或密钥。请勿将此文件交给他人。",
  "Keep a copy of your setup, or bring one over from another device.":
    "保留一份你的设置副本，或从其他设备导入一份。",
  "Sign-ins and keys": "登录信息和密钥",
  "Anyone with this file can use your accounts.": "任何拥有此文件的人都可以使用你的账户。",
  "An addon's address can hold a login.": "插件的地址可能包含登录信息。",
  "A playlist's address can hold a login.": "播放列表的地址可能包含登录信息。",
  "PINs aren't in this file. On a new device, set them again.":
    "此文件不包含 PIN。在新设备上请重新设置。",
  "Save your Pier setup to a file, then restore it on a new computer or keep it as a backup. Sign-ins and keys are only in it when you choose them. Your Stremio sign-in never is.":
    "将你的 Pier 设置保存到文件，然后在新电脑上恢复或留作备份。只有在你选择时才会包含登录信息和密钥。Stremio 登录信息从不包含。",
  "There are no sign-ins or keys in this file. The ones on this device stay.":
    "此文件中没有登录信息或密钥。本设备上的会保留。",
  "Before it installs, Pier saves a full backup on this computer. It holds your sign-ins and keys, so keep it to yourself.":
    "安装之前，Pier 会在这台电脑上保存一份完整备份。其中包含你的登录信息和密钥，请不要分享。",
  "Your backup is restored. Sign in or enter the key again for these:":
    "备份已恢复。请重新登录以下服务或重新输入密钥：",
};

export default web;
