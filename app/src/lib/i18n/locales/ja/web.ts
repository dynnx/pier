// Pier in a browser (`vite build --mode web`): debrid only, and manga files kept in the browser.
const web: Record<string, string> = {
  "Kept in this browser": "このブラウザに保存",
  "Manga files": "マンガファイル",
  "In a browser, Pier plays through debrid only. Real-Debrid and TorBox work through your Torrentio add-on. Keys stay in this browser.":
    "ブラウザでは、Pier は debrid 経由でのみ再生します。Real-Debrid と TorBox は Torrentio アドオン経由で動作します。キーはこのブラウザ内に保存されます。",
  "Pier in a browser plays through debrid only, because a browser can't play torrents. Link a debrid service in Settings.":
    "ブラウザ版の Pier は debrid 経由でのみ再生します。ブラウザではトレントを再生できないためです。設定で debrid サービスを連携してください。",
  "The marked part holds your sign-ins, passwords or keys. Keep the file to yourself.":
    "印の付いた項目には、サインイン情報、パスワード、キーが含まれます。このファイルは他の人に渡さないでください。",
  "Keep a copy of your setup, or bring one over from another device.":
    "設定のコピーを保存したり、ほかのデバイスから取り込んだりできます。",
  "Sign-ins and keys": "サインインとキー",
  "Anyone with this file can use your accounts.":
    "このファイルを持つ人は誰でもあなたのアカウントを使えます。",
  "An addon's address can hold a login.":
    "アドオンのアドレスにはログイン情報が含まれることがあります。",
  "A playlist's address can hold a login.":
    "プレイリストのアドレスにはログイン情報が含まれることがあります。",
  "PINs aren't in this file. On a new device, set them again.":
    "PINはこのファイルに含まれません。新しいデバイスでは設定し直してください。",
  "Save your Pier setup to a file, then restore it on a new computer or keep it as a backup. Sign-ins and keys are only in it when you choose them. Your Stremio sign-in never is.":
    "Pier の設定をファイルに保存し、新しいパソコンで復元したり、バックアップとして保管したりできます。サインインとキーは選んだときだけ含まれます。Stremio のサインインは含まれません。",
  "There are no sign-ins or keys in this file. The ones on this device stay.":
    "このファイルにサインインやキーはありません。このデバイスのものはそのまま残ります。",
  "Before it installs, Pier saves a full backup on this computer. It holds your sign-ins and keys, so keep it to yourself.":
    "インストールの前に、Pier はこのパソコンに完全なバックアップを保存します。サインインとキーが含まれるので、他の人に渡さないでください。",
  "Your backup is restored. Sign in or enter the key again for these:":
    "バックアップを復元しました。次のサービスにもう一度サインインするか、キーを入力してください：",
};

export default web;
