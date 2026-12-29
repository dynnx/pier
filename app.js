/* Fills in links.js, names the visitor's device and makes the copy buttons work. The only outside request asks GitHub for the newest release. */
(function () {
  var get = function (key) { return key.split(".").reduce(function (o, k) { return o && o[k]; }, window.SITE); };
  var all = function (sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); };

  var fill = function () {
    all("[data-href]", function (a) { var v = get(a.dataset.href); if (v) a.href = v; });
    all("[data-text]", function (e) { var v = get(e.dataset.text); if (v) e.textContent = v; });
    all("[data-list]", function (u) {
      var v = get(u.dataset.list); if (!v) return;
      u.textContent = "";
      v.forEach(function (t) { var li = document.createElement("li"); li.textContent = t; u.appendChild(li); });
    });
  };

  // Ask GitHub for the newest release, which holds every app, so a release never needs a change to this site.
  // If GitHub doesn't answer, the addresses from links.js stay, and they also point at the latest release.
  var FILES = {
    ios: { file: [/^Pier-iOS.*\.ipa$/i, /^(?!.*TV).*\.ipa$/i] },
    mac: { file: [/^Pier.*\.dmg$/i, /\.dmg$/i] },
    windows: { file: [/^Pier.*\.exe$/i, /\.exe$/i] },
    tv: { file: [/^Pier-AppleTV.*\.ipa$/i, /TV.*\.ipa$/i] },
    googletv: { file: [/^Pier(?!.*64).*\.apk$/i, /^(?!.*64).*\.apk$/i], file64: [/^Pier.*64.*\.apk$/i, /64.*\.apk$/i] },
    server: { file: [/^Pier-Server.*\.zip$/i] }
  };
  var KEEP = 10 * 60 * 1000; // GitHub allows 60 questions an hour, so remember each answer for ten minutes
  var newer = function (a, b) {
    var x = a.split("."), y = b.split(".");
    for (var i = 0; i < 3; i++) { var d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0); if (d) return d > 0; }
    return false;
  };
  var KEY = "pier-latest-release";
  var ask = function () {
    var old = null;
    try {
      // Answers from when each app had its own repo; they kept showing an old version
      Object.keys(FILES).forEach(function (app) { localStorage.removeItem("pier-release-" + app); });
      old = JSON.parse(localStorage.getItem(KEY));
    } catch (e) {}
    // A saved answer never wins over a newer version written in links.js
    if (!old || !old.version || !old.files || newer(SITE.version, old.version)) old = null;
    if (old && Date.now() - old.at < KEEP) return Promise.resolve(old);
    return fetch(SITE.github.replace("//github.com/", "//api.github.com/repos/") + "/releases/latest")
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (r) {
        var now = {
          at: Date.now(), version: r.tag_name.replace(/^v/, ""), date: r.published_at, body: r.body || "",
          files: r.assets.map(function (f) { return { name: f.name, size: f.size }; })
        };
        try { localStorage.setItem(KEY, JSON.stringify(now)); } catch (e) {}
        return now;
      })
      .catch(function () { return old; });
  };
  // An app can stay behind in a release. Its row in the release's download table then names its own version,
  // like "Newest so far, 1.5.0". A row without a version means the app has the release's version.
  var versionOf = function (release, name) {
    var row = release.body.split(/\r?\n/).filter(function (l) { return /^\s*\|/.test(l) && l.indexOf(name) > -1; })[0] || "";
    var said = row.replace(/\]\([^)]*\)/g, "]").match(/\b\d+\.\d+\.\d+\b/g);
    return said ? said[said.length - 1] : release.version;
  };
  var use = function (app, release) {
    var mine = SITE[app];
    mine.version = release.version;
    Object.keys(FILES[app]).forEach(function (slot) {
      var found = null;
      FILES[app][slot].forEach(function (rule) {
        found = found || release.files.filter(function (f) { return rule.test(f.name); })[0];
      });
      if (!found) { mine[slot] = mine.releases + "/latest"; return; } // no such file: show the release instead of an error page
      mine[slot] = mine.releases + "/latest/download/" + encodeURIComponent(found.name);
      if (slot === "file") mine.version = versionOf(release, found.name);
      if (slot === "file") mine.size = Math.round(found.size / 1e6) + " MB";
      if (slot === "file64") mine.name64 = found.name;
    });
    if (mine.typed) mine.typed = mine.file.replace("https://", "");
  };
  // The points of a release note, as plain text
  var points = function (body) {
    return body.split(/\r?\n/).filter(function (l) { return /^[-*] /.test(l); }).slice(0, 4).map(function (l) {
      return l.slice(2).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "");
    });
  };

  if (window.SITE) {
    fill();
    if (window.fetch && window.Promise) ask().then(function (release) {
      if (!release) return;
      Object.keys(FILES).forEach(function (app) { use(app, release); });
      if (release.version !== SITE.version) { var news = points(release.body); if (news.length) SITE.notes = news; }
      SITE.version = release.version;
      SITE.pill = "Pier " + release.version + " is out";
      SITE.date = new Date(release.date).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
      fill();
    });
  }

  // Which device is this?
  var ua = navigator.userAgent, device = null;
  if (/iPhone|iPod/.test(ua)) device = "iphone";
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) device = "ipad";
  else if (/Android/.test(ua)) device = /\bTV\b|BRAVIA|AFT[A-Z]|Chromecast|GoogleTV|Large Screen/i.test(ua) ? "googletv" : "android";
  else if (/Windows/.test(ua)) device = "windows";
  else if (/Macintosh/.test(ua)) device = "mac";
  else if (/Linux|CrOS/.test(ua)) device = "linux";

  var info = {
    iphone: ["Download for iPhone", "ios", "Needs iOS 26. It isn't in the App Store, so installing takes a few steps."],
    ipad: ["Download for iPad", "ios", "Needs iPadOS 26. It isn't in the App Store, so installing takes a few steps."],
    mac: ["Download for Mac", "mac", "Needs Apple silicon and macOS 15 or newer."],
    googletv: ["Download for Google TV", "googletv", "Works on Google TV and Android TV."],
    android: ["Download for Android", "android", "The app is for Android TVs. Phones open Pier Server in the browser."],
    windows: ["Download for Windows", "windows", "Needs 64-bit Windows 10 or 11."],
    linux: ["Download for Linux", "server", "On Linux you run Pier Server and open it in your browser."]
  }[device];
  if (info) {
    all("[data-device]", function (a) { a.setAttribute("href", "download.html#" + info[1]); a.querySelector("span").textContent = info[0]; });
    all("[data-device-note]", function (p) { p.textContent = info[2]; });
    var mine = document.getElementById(info[1]);
    if (mine && mine.classList.contains("panel")) {
      mine.classList.add("is-yours");
      // Yours comes first. Wait for the jump to a device in the address, so the page lands in the right place.
      var first = mine.parentNode.firstElementChild;
      if (first !== mine) { mine.parentNode.insertBefore(mine, first); if (location.hash.length > 1) { var to = document.getElementById(location.hash.slice(1)); if (to) to.scrollIntoView(); } }
    }
  }

  // Copy buttons
  all(".cmd", function (box) {
    var b = document.createElement("button"), said = document.createElement("span"), t;
    b.type = "button"; b.className = "copy"; b.textContent = "Copy";
    b.setAttribute("aria-label", "Copy this command");
    said.setAttribute("role", "status"); said.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)";
    b.onclick = function () {
      var pre = box.querySelector("pre"), done = function (ok) {
        b.textContent = ok ? "Copied" : "Selected"; said.textContent = b.textContent;
        clearTimeout(t); t = setTimeout(function () { b.textContent = "Copy"; said.textContent = ""; }, 1800);
      }, pick = function () { var r = document.createRange(); r.selectNodeContents(pre); var s = getSelection(); s.removeAllRanges(); s.addRange(r); done(false); };
      if (navigator.clipboard) navigator.clipboard.writeText(pre.textContent.trim()).then(function () { done(true); }, pick); else pick();
    };
    box.append(b, said);
  });

  // Mark the section you are reading in the guide's menu
  var links = document.querySelectorAll(".toc a");
  if (links.length && "IntersectionObserver" in window) {
    var seen = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        links.forEach(function (a) { var on = a.hash === "#" + e.target.id; a.classList.toggle("here", on); if (on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
      });
    }, { rootMargin: "-15% 0px -75% 0px" });
    all(".prose section", function (s) { seen.observe(s); });
  }
})();
