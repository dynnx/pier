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
    file: "https://github.com/dynnx/pier-ios/releases/latest/download/Pier-iOS.ipa",
    altstore: "https://altstore.io/source/raw.githubusercontent.com/dynnx/pier-ios/main/altstore.json",
    source: "https://raw.githubusercontent.com/dynnx/pier-ios/main/altstore.json",
    command: "git clone https://github.com/dynnx/pier-ios.git && cd pier-ios && ./install.sh",
    repo: "https://github.com/dynnx/pier-ios",
    releases: "https://github.com/dynnx/pier-ios/releases",
    issues: "https://github.com/dynnx/pier-ios/issues"
  },
  mac: {
    version: "1.7.0", size: "386 MB",
    file: "https://github.com/dynnx/pier-mac/releases/latest/download/Pier.dmg",
    command: "curl -fsSL https://github.com/dynnx/pier-mac/releases/latest/download/install.sh | bash",
    repo: "https://github.com/dynnx/pier-mac",
    releases: "https://github.com/dynnx/pier-mac/releases",
    issues: "https://github.com/dynnx/pier-mac/issues"
  },
  windows: {
    version: "1.7.0", size: "540 MB",
    file: "https://github.com/dynnx/pier-windows/releases/latest/download/Pier-Setup.exe",
    command: "irm https://github.com/dynnx/pier-windows/releases/latest/download/install.ps1 | iex",
    repo: "https://github.com/dynnx/pier-windows",
    releases: "https://github.com/dynnx/pier-windows/releases",
    issues: "https://github.com/dynnx/pier-windows/issues"
  },
  tv: {
    version: "1.7.0", size: "52 MB",
    file: "https://github.com/dynnx/pier-apple-tv/releases/latest/download/Pier-AppleTV.ipa",
    command: "git clone https://github.com/dynnx/pier-apple-tv.git && cd pier-apple-tv && ./install.sh",
    repo: "https://github.com/dynnx/pier-apple-tv",
    releases: "https://github.com/dynnx/pier-apple-tv/releases",
    issues: "https://github.com/dynnx/pier-apple-tv/issues"
  },
  googletv: {
    version: "1.5.0", size: "114 MB",
    file: "https://github.com/dynnx/pier-google-tv/releases/latest/download/Pier-GoogleTV.apk",
    file64: "https://github.com/dynnx/pier-google-tv/releases/latest/download/Pier-GoogleTV-64bit.apk",
    typed: "github.com/dynnx/pier-google-tv/releases/latest/download/Pier-GoogleTV.apk",
    name64: "Pier-GoogleTV-64bit.apk",
    command: "bash -c \"$(curl -fsSL https://raw.githubusercontent.com/dynnx/pier-google-tv/google-tv/install.sh)\"",
    repo: "https://github.com/dynnx/pier-google-tv",
    releases: "https://github.com/dynnx/pier-google-tv/releases",
    issues: "https://github.com/dynnx/pier-google-tv/issues"
  },
  server: {
    version: "1.7.0",
    file: "https://github.com/dynnx/pier-server/archive/refs/heads/main.zip",
    command: "git clone https://github.com/dynnx/pier-server\ncd pier-server\ndocker compose up -d\ndocker compose logs harbor",
    docker: "docker compose up -d\ndocker compose logs harbor",
    unix: "git clone https://github.com/dynnx/pier-server\ncd pier-server\n./start.sh",
    repo: "https://github.com/dynnx/pier-server",
    releases: "https://github.com/dynnx/pier-server/releases",
    issues: "https://github.com/dynnx/pier-server/issues",
    update: "https://github.com/dynnx/pier-server#update",
    guide: "https://github.com/dynnx/pier-server#readme"
  },

  // Other people's pages
  harbor: "https://github.com/HarborCommunity/Harbor",
  subling: "https://github.com/dynnx/Subling",
  github: "https://github.com/dynnx/pier",
  discord: "https://discord.gg/XyCFpTjRcE"
};
if (typeof module !== "undefined") module.exports = SITE;
