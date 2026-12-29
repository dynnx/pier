// Every download address on the site lives here.
// A new release needs no change: the addresses always ask GitHub for the latest release, and app.js
// reads the file names, versions, dates, sizes and news from GitHub when someone opens the page.
// The versions, date, sizes and notes below only show when GitHub can't be reached.
// After changing this file, write the same values into the HTML.
// Then the links also work without JavaScript.
var SITE = {
  version: "1.7.0",
  date: "December 27, 2026",
  pill: "Pier 1.7.0 is out",

  notes: [
    "Anime: filler episodes are marked and can be skipped, watch order shows what comes next, and the manga is one press away.",
    "Catch me up tells the story of a show again, only up to where you stopped.",
    "Sports is built around what you follow. On a computer it has a new page with big scores in the teams' colors.",
    "Make your own TV channels from your films and shows, and see what is on now."
  ],

  ios: {
    version: "1.7.0", size: "54 MB",
    file: "https://github.com/dynnx/pier/releases/latest/download/Pier-iOS.ipa",
    altstore: "https://altstore.io/source/raw.githubusercontent.com/dynnx/pier/main/apple/altstore.json",
    source: "https://raw.githubusercontent.com/dynnx/pier/main/apple/altstore.json",
    command: "git clone --depth=1 https://github.com/dynnx/pier.git && cd pier/apple && ./install.sh",
    repo: "https://github.com/dynnx/pier/blob/main/apple/README.md",
    releases: "https://github.com/dynnx/pier/releases",
    issues: "https://github.com/dynnx/pier/issues"
  },
  mac: {
    version: "1.7.0", size: "386 MB",
    file: "https://github.com/dynnx/pier/releases/latest/download/Pier.dmg",
    command: "curl -fsSL https://raw.githubusercontent.com/dynnx/pier/main/app/install-mac.sh | bash",
    repo: "https://github.com/dynnx/pier/blob/main/app/README.md",
    releases: "https://github.com/dynnx/pier/releases",
    issues: "https://github.com/dynnx/pier/issues"
  },
  windows: {
    version: "1.7.0", size: "540 MB",
    file: "https://github.com/dynnx/pier/releases/latest/download/Pier-Setup.exe",
    command: "irm https://raw.githubusercontent.com/dynnx/pier/main/app/install-windows.ps1 | iex",
    repo: "https://github.com/dynnx/pier/blob/main/app/README.windows.md",
    releases: "https://github.com/dynnx/pier/releases",
    issues: "https://github.com/dynnx/pier/issues"
  },
  tv: {
    version: "1.7.0", size: "52 MB",
    file: "https://github.com/dynnx/pier/releases/latest/download/Pier-AppleTV.ipa",
    command: "git clone --depth=1 https://github.com/dynnx/pier.git && cd pier/apple && ./install-tv.sh",
    repo: "https://github.com/dynnx/pier/blob/main/apple/tvOS/README.md",
    releases: "https://github.com/dynnx/pier/releases",
    issues: "https://github.com/dynnx/pier/issues"
  },
  googletv: {
    version: "1.5.0", size: "114 MB",
    file: "https://github.com/dynnx/pier/releases/latest/download/Pier-GoogleTV.apk",
    file64: "https://github.com/dynnx/pier/releases/latest/download/Pier-GoogleTV-64bit.apk",
    typed: "github.com/dynnx/pier/releases/latest/download/Pier-GoogleTV.apk",
    name64: "Pier-GoogleTV-64bit.apk",
    command: "bash -c \"$(curl -fsSL https://raw.githubusercontent.com/dynnx/pier/main/app/install.sh)\"",
    repo: "https://github.com/dynnx/pier/blob/main/app/README.googletv.md",
    releases: "https://github.com/dynnx/pier/releases",
    issues: "https://github.com/dynnx/pier/issues"
  },
  server: {
    version: "1.7.0",
    file: "https://github.com/dynnx/pier/releases/latest/download/Pier-Server.zip",
    command: "curl -fLO https://github.com/dynnx/pier/releases/latest/download/Pier-Server.zip\nunzip -q Pier-Server.zip\ncd pier-server\ndocker compose up -d\ndocker compose logs harbor",
    docker: "docker compose up -d\ndocker compose logs harbor",
    unix: "curl -fLO https://github.com/dynnx/pier/releases/latest/download/Pier-Server.zip\nunzip -q Pier-Server.zip\ncd pier-server\n./start.sh",
    repo: "https://github.com/dynnx/pier/blob/main/server/README.md",
    releases: "https://github.com/dynnx/pier/releases",
    issues: "https://github.com/dynnx/pier/issues",
    update: "https://github.com/dynnx/pier/blob/main/server/README.md#update",
    guide: "https://github.com/dynnx/pier/blob/main/server/README.md"
  },

  // Other people's pages
  harbor: "https://github.com/HarborCommunity/Harbor",
  subling: "https://github.com/dynnx/Subling",
  github: "https://github.com/dynnx/pier",
  discord: "https://discord.gg/XyCFpTjRcE"
};
if (typeof module !== "undefined") module.exports = SITE;
